"""Windows file dialog and application window integration."""
import ctypes as c
from ctypes import wintypes as w
from pathlib import Path
from uuid import UUID

USER = c.WinDLL('user32', use_last_error=True)
APP_TITLE = 'PDF 페이지 데스크'
ENUM_PROC = c.WINFUNCTYPE(w.BOOL, w.HWND, w.LPARAM)


def window_for_app(pid=None):
    windows = []

    @ENUM_PROC
    def visit(hwnd, _):
        if USER.IsWindowVisible(hwnd):
            owner = w.DWORD()
            USER.GetWindowThreadProcessId(hwnd, c.byref(owner))
            length = USER.GetWindowTextLengthW(hwnd)
            title = c.create_unicode_buffer(length + 1)
            USER.GetWindowTextW(hwnd, title, len(title))
            name = c.create_unicode_buffer(64)
            USER.GetClassNameW(hwnd, name, len(name))
            if (not pid or pid == owner.value) and name.value == 'Chrome_WidgetWin_1' and APP_TITLE in title.value:
                windows.append(hwnd)
                return False
        return True

    USER.IsWindowVisible.argtypes = (w.HWND,)
    USER.GetWindowThreadProcessId.argtypes = (w.HWND, c.POINTER(w.DWORD))
    USER.GetWindowTextLengthW.argtypes = (w.HWND,)
    USER.GetWindowTextW.argtypes = USER.GetClassNameW.argtypes = (w.HWND, w.LPWSTR, c.c_int)
    USER.EnumWindows.argtypes = (ENUM_PROC, w.LPARAM)
    USER.EnumWindows(visit, 0)
    return windows[0] if windows else None


def show_existing_window():
    hwnd = window_for_app()
    if hwnd:
        USER.ShowWindowAsync.argtypes = (w.HWND, c.c_int)
        USER.SetForegroundWindow.argtypes = (w.HWND,)
        USER.ShowWindowAsync(hwnd, 9)
        USER.SetForegroundWindow(hwnd)


class Guid(c.Structure):
    _fields_ = [('data', c.c_ubyte * 16)]

    def __init__(self, value):
        super().__init__((c.c_ubyte * 16).from_buffer_copy(UUID(value).bytes_le))


class PropertyKey(c.Structure):
    _fields_ = [('format', Guid), ('id', w.DWORD)]


class StringVariant(c.Structure):
    _fields_ = [('type', w.WORD), ('reserved', w.WORD * 3),
                ('string', w.LPCWSTR), ('padding', c.c_void_p)]


def set_taskbar_identity(hwnd, icon):
    shell = c.WinDLL('shell32')
    property_store = c.c_void_p()
    interface = Guid('886d8eeb-8cf2-4446-8d02-cdba1dbdcf99')
    get_store = shell.SHGetPropertyStoreForWindow
    get_store.argtypes = (w.HWND, c.POINTER(Guid), c.POINTER(c.c_void_p))
    if get_store(hwnd, c.byref(interface), c.byref(property_store)) < 0:
        return
    methods = c.cast(property_store, c.POINTER(c.POINTER(c.c_void_p))).contents
    release = c.WINFUNCTYPE(w.ULONG, c.c_void_p)(methods[2])
    assign = c.WINFUNCTYPE(c.c_long, c.c_void_p, c.POINTER(PropertyKey),
                          c.POINTER(StringVariant))(methods[6])
    family = Guid('9f4c2855-9f79-4b39-a8d0-e1d42de1d5f3')
    from install import install_home
    executable = install_home() / 'PDFPageDesk.exe'
    try:
        for identifier, value in [
            (2, f'"{executable}"'), (3, f'"{icon}",0'),
            (4, APP_TITLE), (5, 'PDFPageDesk.Portable.Viewer'),
        ]:
            key = PropertyKey(family, identifier)
            variant = StringVariant(type=31, string=value)
            assign(property_store, c.byref(key), c.byref(variant))
    finally:
        release(property_store)


def maintain_window_icon(browser, stopped, icon):
    load = USER.LoadImageW
    load.argtypes = (w.HINSTANCE, w.LPCWSTR, w.UINT, c.c_int, c.c_int, w.UINT)
    load.restype = w.HANDLE
    set_icon = USER.SendMessageTimeoutW
    set_icon.argtypes = (w.HWND, w.UINT, w.WPARAM, w.LPARAM, w.UINT, w.UINT, c.POINTER(c.c_size_t))
    set_icon.restype = w.LPARAM
    destroy = USER.DestroyIcon
    destroy.argtypes = (w.HICON,)
    icons = [load(None, str(icon), 1, USER.GetSystemMetrics(metric), USER.GetSystemMetrics(metric + 1), 0x10)
             for metric in (49, 11)]  # Small and large icon dimensions.
    ole = c.WinDLL('ole32')
    initialized = ole.CoInitializeEx(None, 2) >= 0
    previous_window = None
    try:
        while browser.poll() is None and not stopped.is_set():
            hwnd = window_for_app(browser.pid)
            if hwnd:
                if hwnd != previous_window and initialized:
                    set_taskbar_identity(hwnd, icon)
                    previous_window = hwnd
                for size, handle in enumerate(icons):
                    if handle:
                        result = c.c_size_t()
                        set_icon(hwnd, 0x0080, size, handle, 0x0002, 200, c.byref(result))
            stopped.wait(1)
    finally:
        if initialized:
            ole.CoUninitialize()
        for handle in icons:
            if handle:
                destroy(handle)


class OpenFileName(c.Structure):
    _fields_ = [
        ('size', w.DWORD), ('owner', w.HWND), ('instance', w.HINSTANCE),
        ('filter', w.LPCWSTR), ('custom_filter', w.LPWSTR), ('max_filter', w.DWORD),
        ('filter_index', w.DWORD), ('file', w.LPWSTR), ('max_file', w.DWORD),
        ('file_title', w.LPWSTR), ('max_title', w.DWORD), ('initial_dir', w.LPCWSTR),
        ('title', w.LPCWSTR), ('flags', w.DWORD), ('offset', w.WORD),
        ('extension', w.WORD), ('default_ext', w.LPCWSTR), ('custom_data', w.LPARAM),
        ('hook', c.c_void_p), ('template', w.LPCWSTR), ('reserved', c.c_void_p),
        ('reserved_size', w.DWORD), ('extra_flags', w.DWORD),
    ]


def choose_pdf(owner):
    dialog = c.WinDLL('comdlg32', use_last_error=True)
    dialog.GetOpenFileNameW.argtypes = (c.POINTER(OpenFileName),)
    dialog.GetOpenFileNameW.restype = w.BOOL
    buffer = c.create_unicode_buffer(32768)
    options = OpenFileName()
    options.size = c.sizeof(options)
    options.owner = owner
    options.filter = 'PDF 파일\0*.pdf\0\0'
    options.filter_index = 1
    options.file = c.cast(buffer, w.LPWSTR)
    options.max_file = len(buffer)
    options.title = 'PDF 열기'
    # Explorer style, multiselect, existing path/file, preserve current directory.
    options.flags = 0x80000 | 0x200 | 0x800 | 0x1000 | 0x8
    if not dialog.GetOpenFileNameW(c.byref(options)):
        if error := dialog.CommDlgExtendedError():
            raise OSError(f'파일 선택 창 오류 ({error:#x})')
        return []
    paths = buffer[:].split('\0\0', 1)[0].split('\0')
    if len(paths) == 1:
        return paths
    return [str(Path(paths[0]) / name) for name in paths[1:]]
