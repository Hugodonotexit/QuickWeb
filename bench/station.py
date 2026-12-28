# Runs a program where it shows no windows and has a clipboard of its own, so that a test touches neither the screen nor the user's
# clipboard. Usage: python -X utf8 station.py <program> [arguments]
import ctypes as C, os, subprocess, sys
from ctypes import wintypes as W
u = C.WinDLL('user32', use_last_error=True); k = C.WinDLL('kernel32', use_last_error=True); ALL = 0x10000000
u.CreateWindowStationW.restype = u.GetProcessWindowStation.restype = u.CreateDesktopW.restype = k.GetStdHandle.restype = W.HANDLE
u.CreateWindowStationW.argtypes = [W.LPCWSTR, W.DWORD, W.DWORD, C.c_void_p]; u.SetProcessWindowStation.argtypes = [W.HANDLE]
u.CreateDesktopW.argtypes = [W.LPCWSTR, W.LPCWSTR, C.c_void_p, W.DWORD, W.DWORD, C.c_void_p]
class Startup(C.Structure): _fields_ = [('size', W.DWORD), ('r', W.LPWSTR), ('desktop', W.LPWSTR), ('title', W.LPWSTR)] + [(n, W.DWORD) for n in 'x y xs ys xc yc fill flags'.split()] + [('show', W.WORD), ('size2', W.WORD), ('r2', C.c_void_p), ('i', W.HANDLE), ('o', W.HANDLE), ('e', W.HANDLE)]
class Process(C.Structure): _fields_ = [('process', W.HANDLE), ('thread', W.HANDLE), ('pid', W.DWORD), ('tid', W.DWORD)]
before = u.GetProcessWindowStation()
# Only administrators may choose the name.
station = u.CreateWindowStationW(None, 0, ALL, None); assert station, C.get_last_error()
name = C.create_unicode_buffer(256); assert u.GetUserObjectInformationW(W.HANDLE(station), 2, name, 512, None), C.get_last_error()
assert u.SetProcessWindowStation(station), C.get_last_error()
desktop = u.CreateDesktopW(f'QuickWebTest{os.getpid()}', None, None, 0, ALL, None); assert desktop, C.get_last_error()
u.SetProcessWindowStation(before)
s = Startup(); s.size = C.sizeof(s); s.desktop = f'{name.value}\\QuickWebTest{os.getpid()}'; s.flags = 0x100
s.i, s.o, s.e = (k.GetStdHandle(n) for n in (-10, -11, -12))
for h in (s.i, s.o, s.e): k.SetHandleInformation(W.HANDLE(h), 1, 1)
p = Process(); command = C.create_unicode_buffer(subprocess.list2cmdline(sys.argv[1:]))
assert k.CreateProcessW(None, command, None, None, True, 0, None, None, C.byref(s), C.byref(p)), C.get_last_error()
k.WaitForSingleObject(W.HANDLE(p.process), 0xFFFFFFFF); code = W.DWORD(); k.GetExitCodeProcess(W.HANDLE(p.process), C.byref(code)); sys.exit(code.value)
