#define _UNICODE
#include <windows.h>
#include <wchar.h>

int WINAPI wWinMain(HINSTANCE instance, HINSTANCE previous, PWSTR arguments, int show)
{
    WCHAR directory[32768];
    WCHAR command[32768] = L"runtime\\pythonw.exe Launch.py ";
    DWORD size = GetModuleFileNameW(NULL, directory, ARRAYSIZE(directory));

    if (size > 0 && size < ARRAYSIZE(directory) &&
        wcslen(command) + wcslen(arguments) < ARRAYSIZE(command)) {
        wcscat(command, arguments);
        WCHAR *separator = wcsrchr(directory, L'\\');
        if (separator) {
            *separator = L'\0';
            if (SetCurrentDirectoryW(directory)) {
                STARTUPINFOW startup = {0};
                PROCESS_INFORMATION process = {0};
                startup.cb = sizeof(startup);
                if (CreateProcessW(L"runtime\\pythonw.exe", command, NULL, NULL,
                                   FALSE, 0, NULL, NULL, &startup, &process)) {
                    CloseHandle(process.hThread);
                    CloseHandle(process.hProcess);
                    return 0;
                }
            }
        }
    }

    MessageBoxW(NULL,
                L"Could not start PDF Page Desk. Extract the entire ZIP and try again.",
                L"PDF Page Desk", MB_OK | MB_ICONERROR);
    return 1;
}
