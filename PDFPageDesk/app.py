import hashlib
import json
import os
import re
import secrets
import sys
import tempfile
import threading
import webbrowser
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from urllib.parse import urlparse

import fitz

ROOT = Path(__file__).resolve().parent
DATA = Path(os.getenv('LOCALAPPDATA') or Path.home() / '.local/share') / 'PDFPageDesk'
DATA.mkdir(parents=True, exist_ok=True)
STATE = DATA / 'project.json'
TOKEN = secrets.token_urlsafe(24)
A4 = fitz.paper_rect('a4')


def load_window_state(window):
    state = json.loads(STATE.read_bytes()) if STATE.exists() else []
    if not isinstance(state, dict) or 'windows' not in state:
        return state if window == 'main' else {}
    return state['windows'].get(window, {})


def save_window_state(window, payload):
    state = json.loads(STATE.read_bytes()) if STATE.exists() else {}
    windows = state.get('windows') if isinstance(state, dict) else None
    if windows is None:
        windows = {'main': state}
    windows[window] = payload
    temp = STATE.with_suffix('.tmp')
    temp.write_text(json.dumps({'windows': windows}), encoding='utf-8')
    temp.replace(STATE)


def recover_windows():
    if not STATE.exists():
        return
    state = json.loads(STATE.read_bytes())
    if not isinstance(state, dict) or 'windows' not in state:
        return
    sessions = state['windows']
    main = sessions.get('main', {})
    tabs = {tab['id']: tab for session in sessions.values()
            if isinstance(session, dict) for tab in session.get('tabs', [])}
    restored = dict(main) if isinstance(main, dict) else {}
    restored['tabs'] = list(tabs.values())
    temp = STATE.with_suffix('.tmp')
    temp.write_text(json.dumps(restored), encoding='utf-8')
    temp.replace(STATE)


def source(key):
    if not re.fullmatch(r'[0-9a-f]{32}', key):
        raise ValueError('잘못된 파일 ID입니다.')
    return DATA / (key + '.pdf')


def open_pdf(path):
    doc = fitz.open(path, filetype='pdf')
    if not doc.is_pdf or doc.needs_pass or not doc.page_count:
        doc.close()
        raise ValueError('암호가 없고 페이지가 있는 PDF만 열 수 있습니다.')
    return doc


def cache_pdf(body):
    if b'%PDF-' not in body[:1024]:
        raise ValueError('PDF 형식의 파일만 열 수 있습니다.')
    key = secrets.token_hex(16)
    path = source(key)
    path.write_bytes(body)
    try:
        with open_pdf(path) as doc:
            return {'key': key, 'count': doc.page_count}
    except Exception:
        path.unlink(missing_ok=True)
        raise


def queue_files(paths):
    folder = DATA / 'open-requests'
    folder.mkdir(exist_ok=True)
    request = folder / (secrets.token_hex(16) + '.json')
    pending = request.with_suffix('.tmp')
    pending.write_text(json.dumps(paths), encoding='utf-8')
    pending.replace(request)


def next_file_request():
    folder = DATA / 'open-requests'
    request = next(iter(sorted(folder.glob('*.json'), key=lambda path: path.stat().st_mtime_ns)), None)
    if request is None:
        return None
    result = import_local_paths(json.loads(request.read_text(encoding='utf-8')))
    request.unlink(missing_ok=True)
    return result


def import_local_paths(paths):
    files, errors = [], []
    for value in paths:
        path = Path(value)
        try:
            if path.suffix.casefold() != '.pdf' or not path.is_file():
                raise ValueError('PDF 파일을 찾을 수 없습니다.')
            with path.open('rb') as stream:
                limit = 256 * 1024 * 1024
                if os.fstat(stream.fileno()).st_size > limit:
                    raise ValueError('PDF 파일이 256 MiB를 넘습니다.')
                body = stream.read(limit + 1)
                if len(body) > limit:
                    raise ValueError('PDF 파일이 256 MiB를 넘습니다.')
            cached = cache_pdf(body)
            binding = source(cached['key']).with_suffix('.origin.json')
            binding.write_text(json.dumps({
                'path': str(path.resolve()),
                'digest': hashlib.sha256(body).hexdigest(),
            }), encoding='utf-8')
            files.append({**cached, 'name': path.name, 'sourcePath': str(path.resolve())})
        except (ValueError, OSError, RuntimeError) as error:
            errors.append(f'{path.name} · {error}')
    return {'files': files, 'errors': errors}


def save_original(original_key, rows):
    immutable = source(original_key)
    link = immutable.with_suffix('.origin.json')
    original = json.loads(link.read_text(encoding='utf-8'))
    path = Path(original['path'])
    if not rows:
        raise ValueError('저장할 페이지가 없습니다.')

    # A page-tree edit can retain the document-level data from the original snapshot.
    if all(row['key'] == original_key and not row.get('a4') for row in rows):
        with open_pdf(immutable) as doc:
            doc.select([row['page'] for row in rows])
            for page, row in zip(doc, rows):
                if row['rotation']:
                    page.set_rotation((page.rotation + row['rotation']) % 360)
            data = doc.tobytes(garbage=1)
    else:
        with open_pdf(immutable) as doc:
            data = export(rows, False, doc.metadata)

    temporary = append_file = None
    try:
        with tempfile.NamedTemporaryFile(dir=path.parent, prefix='.pdfpagedesk-', suffix='.tmp', delete=False) as stream:
            temporary = Path(stream.name)
            stream.write(data)
            stream.flush()
            os.fsync(stream.fileno())
        with path.open('rb') as stream:
            if hashlib.file_digest(stream, 'sha256').hexdigest() != original['digest']:
                raise ValueError('다른 곳에서 원본 PDF가 변경되었습니다. 편집 내용은 다른 이름으로 저장할 수 있습니다.')
        original['digest'] = hashlib.sha256(data).hexdigest()
        append_file = link.with_suffix('.tmp')
        append_file.write_text(json.dumps(original), encoding='utf-8')
        temporary.replace(path)
        append_file.replace(link)
        return {'saved': True}
    finally:
        if temporary:
            temporary.unlink(missing_ok=True)
        if append_file:
            append_file.unlink(missing_ok=True)


def export(rows, compact, metadata=None):
    documents = {}
    try:
        with fitz.open() as result:
            for row in rows:
                key = row['key']
                if key not in documents:
                    documents[key] = open_pdf(source(key))
                doc = documents[key]
                i = row['page']
                if not 0 <= i < doc.page_count:
                    raise ValueError('페이지 번호가 범위를 벗어났습니다.')
                if row.get('a4'):
                    page = result.new_page(width=A4.width, height=A4.height)
                    if doc[i].get_contents():
                        page.show_pdf_page(A4 + (18, 18, -18, -18), doc, i,
                                           rotate=-row['rotation'])
                else:
                    result.insert_pdf(doc, from_page=i, to_page=i, final=0)
                    page = result[-1]
                    page.set_rotation((page.rotation + row['rotation']) % 360)
            if metadata:
                result.set_metadata(metadata)
            return result.tobytes(garbage=4 if compact else 1, deflate=compact,
                                  use_objstms=int(compact))
    finally:
        for doc in documents.values():
            doc.close()


def preview(row, size):
    with open_pdf(source(row['key'])) as doc:
        page = doc[row['page']]
        if row.get('a4'):
            with fitz.open(stream=export([row], False), filetype='pdf') as fitted:
                page = fitted[0]
                scale = size / max(page.rect.width, page.rect.height)
                return page.get_pixmap(matrix=fitz.Matrix(scale, scale)).tobytes('png'), page.rect
        scale = size / max(page.rect.width, page.rect.height)
        matrix = fitz.Matrix(scale, scale).prerotate(row['rotation'])
        return page.get_pixmap(matrix=matrix).tobytes('png'), page.rect * fitz.Matrix(1, 1).prerotate(row['rotation'])


class Handler(BaseHTTPRequestHandler):
    def reply(self, data, kind, code=200, headers=()):
        self.send_response(code)
        self.send_header('Content-Type', kind)
        self.send_header('Content-Length', str(len(data)))
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.send_header('Cache-Control', 'no-store')
        for name, value in headers:
            self.send_header(name, str(value))
        self.end_headers()
        self.wfile.write(data)

    def json(self, payload, code=200):
        self.reply(json.dumps(payload, ensure_ascii=False).encode(), 'application/json', code)

    def do_GET(self):
        path = urlparse(self.path).path
        if self.headers.get('Host') != f'127.0.0.1:{self.server.server_port}':
            return self.json({'error': '접근할 수 없습니다.'}, 403)
        if path == '/' + TOKEN:
            html = (ROOT / 'index.html').read_bytes().replace(b'APP_TOKEN', TOKEN.encode())
            self.reply(html, 'text/html; charset=utf-8')
        elif path == '/' + TOKEN + '/PDFDocument.ico':
            self.reply((ROOT / 'PDFDocument.ico').read_bytes(), 'image/vnd.microsoft.icon')
        elif path == '/' + TOKEN + '/state':
            self.json(load_window_state(self.headers.get('X-Desk-Window', 'main')))
        elif path == '/' + TOKEN + '/app.js':
            self.reply((ROOT / 'app.js').read_bytes(), 'text/javascript; charset=utf-8')
        elif path == '/' + TOKEN + '/style.css':
            self.reply((ROOT / 'style.css').read_bytes(), 'text/css; charset=utf-8')
        else:
            self.json({'error': '페이지를 찾을 수 없습니다.'}, 404)

    def do_POST(self):
        expected_host = f'127.0.0.1:{self.server.server_port}'
        if (self.headers.get('Host') != expected_host
                or not self.path.startswith('/' + TOKEN + '/')
                or self.headers.get('Origin', f'http://{expected_host}') != f'http://{expected_host}'):
            return self.json({'error': '접근할 수 없습니다.'}, 403)
        command = self.path.split('/')[-1]
        try:
            length = int(self.headers.get('Content-Length', 0))
            limit = 256 * 1024 * 1024 if command in ('import', 'update') else 16 * 1024 * 1024
            if not 0 <= length <= limit:
                return self.json({'error': '파일 또는 요청 크기가 한도를 넘었습니다.'}, 413)
            body = self.rfile.read(length)
            if command == 'update':
                from updates import unpack_update
                return self.json({'folder': unpack_update(body, ROOT)})
            if command == 'import':
                return self.json(cache_pdf(body))
            if command == 'open-requests':
                return self.json(next_file_request())
            payload = json.loads(body)
            if command == 'state':
                save_window_state(self.headers.get('X-Desk-Window', 'main'), payload)
                return self.json({'saved': True})
            if command == 'choose-pdf':
                picker = getattr(self.server, 'choose_pdf', None)
                return self.json(import_local_paths(picker()) if picker else {'unavailable': True})
            if command == 'save-original':
                return self.json(save_original(payload['originalKey'], payload['rows']))
            if command == 'search':
                query = ' '.join(payload['query'].casefold().split())
                groups = {}
                for idx, row in enumerate(payload['rows']):
                    groups.setdefault(row['key'], {}).setdefault(row['page'], []).append(idx)
                matches = []
                for key, pages in groups.items():
                    with open_pdf(source(key)) as doc:
                        for number, indices in pages.items():
                            content = ' '.join(doc[number].get_text(sort=True).casefold().split())
                            if query and query in content:
                                matches.extend(indices)
                return self.json(sorted(matches))
            if command == 'preview':
                png, rect = preview(payload['row'], 180 if payload['thumb'] else 1600)
                return self.reply(png, 'image/png', headers=(('X-Page-Width', rect.width), ('X-Page-Height', rect.height)))
            if command == 'export':
                return self.reply(export(payload['rows'], payload['compact']), 'application/pdf')
            return self.json({'error': '요청을 찾을 수 없습니다.'}, 404)
        except (BrokenPipeError, ConnectionResetError):
            return
        except Exception as error:
            return self.json({'error': str(error)}, 400)

    def log_message(self, *_):
        pass


if __name__ == '__main__':
    recover_windows()
    with HTTPServer(('127.0.0.1', 0), Handler) as server:
        url = f'http://127.0.0.1:{server.server_port}/{TOKEN}'
        print('PDF Page Desk:', url, flush=True)
        if '--no-browser' not in sys.argv:
            threading.Timer(0.3, webbrowser.open, args=(url,)).start()
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
