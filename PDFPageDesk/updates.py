import io
import json
import os
import re
import tempfile
import zipfile
from pathlib import Path

from install import install_home, install_version

VERSION = (1, 9, 1)


def unpack_update(data, root):
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        manifest = archive.getinfo('PDFPageDesk/version.json')
        if manifest.file_size > 2048:
            raise ValueError('버전 정보를 읽을 수 없습니다.')
        version = json.loads(archive.read(manifest))['version']
        if not re.fullmatch(r'[0-9]{1,4}(\.[0-9]{1,4}){2}', version):
            raise ValueError('버전 형식이 올바르지 않습니다.')
        if tuple(map(int, version.split('.'))) <= VERSION:
            raise ValueError('현재 버전과 같거나 이전 버전입니다.')
        for name in ('PDFPageDesk.exe', 'runtime/pythonw.exe', 'Launch.py', 'app.py', 'index.html', 'app.js', 'stable_launch.py', 'install.py', 'WindowsShell.py', 'style.css',
                     'PDFDocument.ico', 'runtime/python312.dll', 'runtime/python312.zip', 'runtime/_ctypes.pyd',
                     'runtime/python312._pth', 'runtime/fitz/__init__.py', 'runtime/pymupdf/__init__.py'):
            archive.getinfo('PDFPageDesk/' + name)
        entries = archive.infolist()
        if len(entries) > 10000 or sum(entry.file_size for entry in entries) > 512 * 1024**2:
            raise ValueError('업데이트 패키지 크기가 한도를 넘었습니다.')
        for entry in entries:
            parts = entry.filename.rstrip('/').split('/')
            if parts[0] != 'PDFPageDesk' or any(
                not part or part.endswith(('.', ' ')) or re.search(r'[\\:<>"|?*\x00-\x1f]', part)
                or re.fullmatch(r'(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(\..*)?', part, re.I)
                for part in parts
            ):
                raise ValueError('패키지에 잘못된 파일 경로가 있습니다.')
        home = install_home()
        with tempfile.TemporaryDirectory() as stage:
            archive.extractall(stage)
            install_version(Path(stage) / 'PDFPageDesk', home, require_new=True)
        return str(home)
