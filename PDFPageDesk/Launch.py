"""Start the PDF editor in a dedicated Windows application window."""
import ctypes
from ctypes import wintypes
import os
import sys
from pathlib import Path
import subprocess
import threading
import traceback
import winreg


def message(text):
    ctypes.windll.user32.MessageBoxW(None, text, 'PDF 페이지 데스크', 0x40)


def find_browser():
    for executable, location in [
        ('msedge.exe', 'Microsoft/Edge/Application/msedge.exe'),
        ('chrome.exe', 'Google/Chrome/Application/chrome.exe'),
    ]:
        registry_path = (
            r'SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths' + '\\' + executable
        )
        for hive in (winreg.HKEY_CURRENT_USER, winreg.HKEY_LOCAL_MACHINE):
            for view in (0, winreg.KEY_WOW64_64KEY, winreg.KEY_WOW64_32KEY):
                try:
                    with winreg.OpenKey(hive, registry_path, 0, winreg.KEY_READ | view) as key:
                        path = Path(winreg.QueryValueEx(key, '')[0].strip('"'))
                    if path.is_file():
                        return path
                except OSError:
                    continue
        for name in ('ProgramFiles(x86)', 'ProgramFiles', 'LOCALAPPDATA'):
            if root := os.getenv(name):
                path = Path(root) / location
                if path.is_file():
                    return path
    raise RuntimeError('Microsoft Edge 또는 Google Chrome을 찾을 수 없습니다.')


def register_pdf(open_settings=False):
    from install import install_home
    app = install_home() / 'PDFPageDesk.exe'
    classes = r'Software\Classes'
    program = 'PDFPageDesk.PDF'
    applications = r'Software\RegisteredApplications'
    capabilities = r'Software\PDFPageDesk\Capabilities'
    command = f'"{app}" "%1"'

    icon = app.with_name('PDFDocument.ico')
    if not icon.is_file():
        raise FileNotFoundError('PDFDocument.ico 파일이 없습니다. ZIP 전체를 압축 해제하세요.')
    icon_location = f'"{icon}",0'

    def set_value(path, key, value, kind=winreg.REG_SZ):
        with winreg.CreateKey(winreg.HKEY_CURRENT_USER, path) as entry:
            winreg.SetValueEx(entry, key, 0, kind, value)

    set_value(fr'{classes}\{program}', '', 'PDF 페이지 데스크 문서')
    set_value(fr'{classes}\{program}\DefaultIcon', '', icon_location)
    set_value(fr'{classes}\{program}\shell\open\command', '', command)
    set_value(fr'{classes}\.pdf\OpenWithProgids', program, b'', winreg.REG_NONE)
    set_value(fr'{classes}\Applications\PDFPageDesk.exe', 'FriendlyAppName', 'PDF 페이지 데스크')
    set_value(fr'{classes}\Applications\PDFPageDesk.exe\DefaultIcon', '', icon_location)
    set_value(fr'{classes}\Applications\PDFPageDesk.exe\shell\open\command', '', command)
    set_value(fr'{classes}\Applications\PDFPageDesk.exe\SupportedTypes', '.pdf', '')
    set_value(capabilities, 'ApplicationName', 'PDF 페이지 데스크')
    set_value(capabilities, 'ApplicationDescription', 'PDF 보기 및 페이지 편집')
    set_value(fr'{capabilities}\FileAssociations', '.pdf', program)
    set_value(applications, 'PDFPageDesk', capabilities)
    ctypes.windll.shell32.SHChangeNotify(0x08000000, 0, None, None)
    if not open_settings:
        return
    message('기본 앱 설정에서 .pdf를 검색한 뒤 PDF 페이지 데스크를 선택하세요.')
    os.startfile('ms-settings:defaultapps')


def run():
    kernel = ctypes.WinDLL('kernel32', use_last_error=True)
    create_mutex = kernel.CreateMutexW
    create_mutex.argtypes = (wintypes.LPVOID, wintypes.BOOL, wintypes.LPCWSTR)
    create_mutex.restype = wintypes.HANDLE
    close_handle = kernel.CloseHandle
    close_handle.argtypes = (wintypes.HANDLE,)
    close_handle.restype = wintypes.BOOL
    mutex = create_mutex(None, False, 'Local\\PDFPageDeskPortable')
    status = ctypes.get_last_error()
    if not mutex:
        raise ctypes.WinError(status)
    try:
        from app import DATA, Handler, HTTPServer, TOKEN, queue_files
        from WindowsShell import choose_pdf, maintain_window_icon, show_existing_window, window_for_app

        if sys.argv[1:]:
            queue_files([str(Path(value).resolve()) for value in sys.argv[1:]])
        if status == 183:
            show_existing_window()
            return
        from app import recover_windows
        recover_windows()
        browser = find_browser()

        with HTTPServer(('127.0.0.1', 0), Handler) as server:
            url = f'http://127.0.0.1:{server.server_port}/{TOKEN}'
            with subprocess.Popen([
                str(browser),
                f'--user-data-dir={DATA / (browser.stem + "-profile")}',
                '--no-first-run', '--no-default-browser-check',
                '--disable-background-mode', f'--app={url}',
            ]) as window:
                server.choose_pdf = lambda: choose_pdf(window_for_app(window.pid))
                worker = threading.Thread(target=server.serve_forever)
                worker.start()
                stopped = threading.Event()
                icon = threading.Thread(target=maintain_window_icon, args=(
                    window, stopped, Path(__file__).with_name('PDFDocument.ico')))
                icon.start()
                try:
                    if code := window.wait():
                        raise subprocess.CalledProcessError(code, window.args)
                finally:
                    stopped.set()
                    icon.join()
                    server.shutdown()
                    worker.join()
    finally:
        close_handle(mutex)


if __name__ == '__main__':
    try:
        from install import install_home, install_version
        from stable_launch import active_executable
        home = install_home()
        source = Path(__file__).resolve().parent
        if source.parent != home / 'versions':
            install_version(source, home)
            subprocess.Popen([str(active_executable(home)), *sys.argv[1:]])
        elif active_executable(home).parent != source:
            subprocess.Popen([str(active_executable(home)), *sys.argv[1:]])
        elif sys.argv[1:] == ['--register-pdf']:
            register_pdf(open_settings=True)
        else:
            register_pdf()
            run()
    except Exception as error:
        try:
            log = Path(os.getenv('LOCALAPPDATA') or Path.home()) / 'PDFPageDesk'
            log.mkdir(parents=True, exist_ok=True)
            (log / 'startup-error.log').write_text(traceback.format_exc(), encoding='utf-8')
        except OSError:
            pass
        message(f'프로그램을 열 수 없습니다.\n\n{error}')
