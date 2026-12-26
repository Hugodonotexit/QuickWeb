"""Runs a program without Windows' shadow stacks, for that process only, as the browser does for its page processes:
python no_shadow_stacks.py out\\Baseline\\blink_unittests.exe --single-process-tests --gtest_filter=WorkerThreadTest.*
Tests that run a long JavaScript loop otherwise end with 0xc0000409 in the test program, on processors that have shadow stacks."""
import ctypes as C, sys
from ctypes import wintypes as W
k=C.WinDLL('kernel32',use_last_error=True)
class SI(C.Structure):
    _fields_=[('cb',W.DWORD),('r',W.LPWSTR),('d',W.LPWSTR),('t',W.LPWSTR)]+[(f'x{i}',W.DWORD) for i in range(8)]+[('sw',W.WORD),('c2',W.WORD),('r2',C.c_void_p),('i',W.HANDLE),('o',W.HANDLE),('e',W.HANDLE)]
class SIX(C.Structure): _fields_=[('s',SI),('a',C.c_void_p)]
class PI(C.Structure): _fields_=[('p',W.HANDLE),('t',W.HANDLE),('pid',W.DWORD),('tid',W.DWORD)]
def run(cmd,off):
    n=C.c_size_t(); k.InitializeProcThreadAttributeList(None,1,0,C.byref(n))
    buf=C.create_string_buffer(n.value); assert k.InitializeProcThreadAttributeList(buf,1,0,C.byref(n))
    pol=(C.c_uint64*2)(0,(2<<28) if off else 0)
    k.UpdateProcThreadAttribute.argtypes=[C.c_void_p,W.DWORD,C.c_size_t,C.c_void_p,C.c_size_t,C.c_void_p,C.c_void_p]
    assert k.UpdateProcThreadAttribute(buf,0,0x20007,pol,16,None,None),C.get_last_error()
    s=SIX(); s.s.cb=C.sizeof(SIX); s.a=C.cast(buf,C.c_void_p).value; pi=PI()
    assert k.CreateProcessW(None,C.create_unicode_buffer(cmd),None,None,True,0x80000,None,None,C.byref(s),C.byref(pi)),C.get_last_error()
    k.WaitForSingleObject(pi.p,120000); r=W.DWORD(); k.GetExitCodeProcess(pi.p,C.byref(r)); return r.value
if __name__=='__main__': r=run(' '.join(sys.argv[1:]),True); print('exit',hex(r)); sys.exit(r!=0)
