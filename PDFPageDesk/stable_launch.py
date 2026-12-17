"""Entry point for the fixed Windows launcher. Keep the current.txt format stable."""
import subprocess
from pathlib import Path
import re
import sys


def active_executable(home):
    version = (home / 'current.txt').read_text(encoding='ascii').strip()
    if not re.fullmatch(r'[0-9]{1,4}(\.[0-9]{1,4}){2}', version):
        raise ValueError('버전 정보가 올바르지 않습니다.')
    executable = home / 'versions' / version / 'PDFPageDesk.exe'
    if not executable.is_file():
        raise FileNotFoundError(executable)
    return executable


if __name__ == '__main__':
    try:
        executable = active_executable(Path(__file__).resolve().parent)
        subprocess.Popen([str(executable), *sys.argv[1:]])
    except Exception as error:
        import ctypes
        ctypes.windll.user32.MessageBoxW(None, str(error), 'PDF 페이지 데스크', 16)
