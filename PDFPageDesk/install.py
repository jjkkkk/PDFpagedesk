"""Install version directories and switch the fixed launcher under a per-user lock."""
from contextlib import contextmanager
from pathlib import Path
import json
import os
import re
import shutil
import tempfile


def install_home():
    return Path(os.environ['LOCALAPPDATA']) / 'Programs' / 'PDFPageDesk'


def version_number(value):
    if not re.fullmatch(r'[0-9]{1,4}(\.[0-9]{1,4}){2}', value):
        raise ValueError('버전 형식이 올바르지 않습니다.')
    return tuple(map(int, value.split('.')))


@contextmanager
def exclusive_install(home):
    home.mkdir(parents=True, exist_ok=True)
    with (home / 'install.lock').open('a+b') as lock:
        lock.seek(0)
        if os.name == 'nt':
            import msvcrt
            msvcrt.locking(lock.fileno(), msvcrt.LK_LOCK, 1)
        else:
            import fcntl
            fcntl.flock(lock, fcntl.LOCK_EX)
        yield


def install_version(source, home, require_new=False):
    version = json.loads((source / 'version.json').read_bytes())['version']
    number = version_number(version)
    if home.resolve().is_relative_to(source.resolve()):
        raise ValueError('ZIP을 다운로드 폴더 등 별도 위치에 풀고 실행하세요.')
    with exclusive_install(home):
        pointer = home / 'current.txt'
        if pointer.exists():
            active = pointer.read_text(encoding='ascii').strip()
            if version_number(active) >= number:
                if require_new:
                    raise ValueError('이미 설치한 버전과 같거나 이전 버전입니다.')
                return home / 'versions' / active
        versions = home / 'versions'
        versions.mkdir(exist_ok=True)
        target = versions / version
        with tempfile.TemporaryDirectory(dir=home) as scratch:
            stage = Path(scratch)
            if not target.exists():
                shutil.copytree(source, stage / 'package', ignore=shutil.ignore_patterns('__pycache__'))
                (stage / 'package').rename(target)
            if not pointer.exists():
                # Bootstrap once. Later updates replace only the version pointer.
                runtime = home / 'runtime'
                runtime.mkdir(exist_ok=True)
                for filename in ('pythonw.exe', 'python312.dll', 'python312.zip', 'python312._pth',
                                 'vcruntime140.dll', 'vcruntime140_1.dll', '_ctypes.pyd', 'libffi-8.dll'):
                    shutil.copy2(target / 'runtime' / filename, runtime / filename)
                for src, dst in [('stable_launch.py', 'Launch.py'), ('PDFDocument.ico', 'PDFDocument.ico'),
                                 ('PDFPageDesk.exe', 'PDFPageDesk.exe')]:
                    shutil.copy2(target / src, home / dst)
            pending = stage / 'current.txt'
            pending.write_text(version, encoding='ascii')
            pending.replace(pointer)
        return target
