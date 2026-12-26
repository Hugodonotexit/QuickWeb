"""Shows which functions of the browser use the time of a page's main thread, by sampling where that thread is.
Usage: python profile_main.py <outdir> <seconds> <url> [--flag...]     Prints self time and time including callees, as a share of the time the thread was busy. Needs chrome.dll.pdb in the outdir. It opens no window and uses a new profile.
RELOAD=6 loads the page again every 6 seconds; use it to look at loading."""
import collections, ctypes as C, json, mmap, os, re, struct, shutil, subprocess, sys, tempfile, time
from ctypes import wintypes as W
SRC = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', 'chromium', 'src'))
build, seconds, url, flags = sys.argv[1], float(sys.argv[2]), sys.argv[3], sys.argv[4:]
out = os.path.join(SRC, 'out', build); k = C.WinDLL('kernel32', use_last_error=True); psapi = C.WinDLL('psapi')
for f in ('OpenProcess', 'OpenThread', 'CreateToolhelp32Snapshot'): getattr(k, f).restype = W.HANDLE
k.GetThreadContext.argtypes = [W.HANDLE, C.c_void_p]; k.SuspendThread.argtypes = k.ResumeThread.argtypes = k.CloseHandle.argtypes = [W.HANDLE]
k.Thread32First.argtypes = k.Thread32Next.argtypes = [W.HANDLE, C.c_void_p]
k.GetThreadTimes.argtypes = [W.HANDLE] + [C.POINTER(C.c_ulonglong)] * 4
psapi.EnumProcessModulesEx.argtypes = [W.HANDLE, C.c_void_p, W.DWORD, C.POINTER(W.DWORD), W.DWORD]
psapi.GetModuleBaseNameW.argtypes = [W.HANDLE, C.c_void_p, W.LPWSTR, W.DWORD]
class MI(C.Structure): _fields_ = [('base', C.c_void_p), ('size', W.DWORD), ('entry', C.c_void_p)]
psapi.GetModuleInformation.argtypes = [W.HANDLE, C.c_void_p, C.POINTER(MI), W.DWORD]
class TE(C.Structure): _fields_ = [(n, W.DWORD) for n in ('size', 'usage', 'tid', 'pid', 'pri', 'delta', 'flags')]
def cpu(h):
    t = [C.c_ulonglong() for _ in range(4)]; k.GetThreadTimes(h, *map(C.byref, t)); return (t[2].value + t[3].value) / 1e7
def renderers(root):
    o = subprocess.run(['powershell', '-NoProfile', '-Command', f"Get-CimInstance Win32_Process -Filter 'ParentProcessId={root}' | ? CommandLine -match 'type=renderer' | select -expand ProcessId"], capture_output=True, text=True).stdout
    return [int(x) for x in o.split()]
def main_thread(pid):  # the thread with the lowest start time
    s = k.CreateToolhelp32Snapshot(4, 0); e = TE(size=C.sizeof(TE)); best = None; ok = k.Thread32First(s, C.byref(e))
    while ok:
        if e.pid == pid:
            h = k.OpenThread(0x4A, False, e.tid); t = [C.c_ulonglong() for _ in range(4)]; k.GetThreadTimes(h, *map(C.byref, t))
            if best is None or t[0].value < best[0]: best = (t[0].value, h)
        ok = k.Thread32Next(s, C.byref(e))
    k.CloseHandle(s); return best and best[1]
prof = tempfile.mkdtemp(prefix='qwprof-'); exe = next(p for p in (os.path.join(out, n) for n in ('quickweb.exe', 'chrome.exe')) if os.path.exists(p))
p = subprocess.Popen([exe, '--headless=new', f'--user-data-dir={prof}', '--no-first-run', *(['--remote-debugging-port=0'] if os.environ.get('RELOAD') else []), '--disable-component-update', '--window-size=1366,900', *flags, url], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
helper = None
if os.environ.get('RELOAD'):
    js = '''const {readFileSync} = require('fs'), sleep = ms => new Promise(r => setTimeout(r, ms)); (async () => { await sleep(3000); const port = readFileSync(process.argv[1] + '/DevToolsActivePort', 'utf8').split('\\n')[0].trim();
    const t = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(t => t.type === 'page'), ws = new WebSocket(t.webSocketDebuggerUrl); await new Promise(r => ws.onopen = r); for (let i = 1; ; i++) { ws.send(JSON.stringify({id: i, method: 'Page.reload'})); await sleep(process.argv[2] * 1000); } })();'''
    helper = subprocess.Popen(['node', '-e', js, prof, os.environ['RELOAD']])
try:
    time.sleep(float(os.environ.get('WAIT', 4))); ths = [(q, main_thread(q)) for q in renderers(p.pid)]; before = {q: cpu(h) for q, h in ths}; time.sleep(1)
    pid, th = max(ths, key=lambda x: cpu(x[1]) - (0 if helper else before[x[0]])); ph = k.OpenProcess(0x410, False, pid)
    arr = (C.c_void_p * 512)(); need = W.DWORD(); psapi.EnumProcessModulesEx(ph, arr, C.sizeof(arr), C.byref(need), 3); mods = []
    for h in arr[:need.value // 8]:
        n = C.create_unicode_buffer(260); m = MI(); psapi.GetModuleBaseNameW(ph, h, n, 260); psapi.GetModuleInformation(ph, h, C.byref(m), C.sizeof(m)); mods.append((m.base, m.size, n.value))
    raw = C.create_string_buffer(1232 + 16); ctx = (C.addressof(raw) + 15) & ~15; flagp = C.cast(ctx + 48, C.POINTER(W.DWORD)); rip = C.cast(ctx + 248, C.POINTER(C.c_ulonglong))
    k.ReadProcessMemory.argtypes = [W.HANDLE, C.c_void_p, C.c_void_p, C.c_size_t, C.POINTER(C.c_size_t)]; gp = C.cast(ctx + 120, C.POINTER(C.c_ulonglong)); stk = C.create_string_buffer(65536); got = C.c_size_t()
    tb = C.c_ulonglong(); samples = []; n = 0; idle_mods = [m for m in mods if m[2].lower() in ('ntdll.dll', 'win32u.dll')]; end = time.perf_counter() + seconds; last = cpu(th); C.WinDLL('winmm').timeBeginPeriod(1)
    while time.perf_counter() < end:
        time.sleep(0.0005); flagp[0] = 0x100003
        if k.SuspendThread(th) == 0xFFFFFFFF: break
        ok = k.GetThreadContext(th, ctx); n += 1; ip = rip[0]
        if ok and not any(m[0] <= ip < m[0] + m[1] for m in idle_mods):
            sz = 65536
            while sz >= 4096 and not k.ReadProcessMemory(ph, gp[4], stk, sz, C.byref(got)): sz //= 2
            samples.append((ip, gp[:16], stk.raw[:got.value]))
        k.ResumeThread(th)
    used = cpu(th) - last
finally:
    if helper: helper.kill()
    subprocess.run(['taskkill', '/PID', str(p.pid), '/T', '/F'], capture_output=True); time.sleep(1); shutil.rmtree(prof, ignore_errors=True)
# Walk the stacks with the unwind tables of chrome.dll; compiled JavaScript keeps a frame pointer in rbp.
base, size = next((m[0], m[1]) for m in mods if m[2].lower() == 'chrome.dll'); f = open(os.path.join(out, 'chrome.dll'), 'rb'); b = mmap.mmap(f.fileno(), 0, access=mmap.ACCESS_READ)
pe = struct.unpack_from('<I', b, 60)[0]; ns, ohs = struct.unpack_from('<H', b, pe + 6)[0], struct.unpack_from('<H', b, pe + 20)[0]; secs = [struct.unpack_from('<IIII', b, pe + 24 + ohs + 40 * i + 8) for i in range(ns)]
def off(rva):
    for vs, va, rs, ro in secs:
        if va <= rva < va + max(vs, rs): return rva - va + ro
prva, psz = struct.unpack_from('<II', b, pe + 24 + 112 + 24); po = off(prva); pn = psz // 12
def entry(rva):
    lo, hi = 0, pn
    while lo < hi:
        mid = (lo + hi) // 2; st, en, ui = struct.unpack_from('<III', b, po + 12 * mid)
        if rva < st: hi = mid
        elif rva >= en: lo = mid + 1
        else: return st, ui
def walk(ip, regs, mem):
    r = list(regs); sp0 = r[4]; fr = []
    def q(a):
        o = a - sp0
        if not 0 <= o <= len(mem) - 8: raise IndexError
        return struct.unpack_from('<Q', mem, o)[0]
    try:
        while len(fr) < 200:
            fr.append(ip)
            if not base <= ip < base + size:
                if len(fr) == 1 and any(m[0] <= ip < m[0] + m[1] for m in mods): break
                ip = q(r[5] + 8); r[4] = r[5] + 16; r[5] = q(r[5]); continue
            rva = ip - base; e = entry(rva - (len(fr) > 1))
            if e:
                st, ui = e; pos = rva - st
                while True:
                    o = off(ui); ver, pro, cnt, fpr = b[o], b[o + 1], b[o + 2], b[o + 3]; flg = ver >> 3; i = 0
                    while i < cnt:
                        co, op = b[o + 4 + 2 * i], b[o + 5 + 2 * i]; info = op >> 4; op &= 15; on = pos >= co; u = 1
                        if op == 0:
                            if on: r[info] = q(r[4]); r[4] += 8
                        elif op == 1: u = 2 if info == 0 else 3; a = struct.unpack_from('<H', b, o + 6 + 2 * i)[0] * 8 if info == 0 else struct.unpack_from('<I', b, o + 6 + 2 * i)[0]; r[4] += a if on else 0
                        elif op == 2: r[4] += info * 8 + 8 if on else 0
                        elif op == 3:
                            if on: r[4] = r[fpr & 15] - (fpr >> 4) * 16
                        elif op in (4, 5):
                            u = op - 2; a = struct.unpack_from('<H', b, o + 6 + 2 * i)[0] * 8 if op == 4 else struct.unpack_from('<I', b, o + 6 + 2 * i)[0]
                            if on: r[info] = q(r[4] + a)
                        elif op == 6: u = 1
                        elif op in (8, 9): u = op - 6
                        i += u
                    if not flg & 4: break
                    ui = struct.unpack_from('<III', b, o + 4 + 2 * ((cnt + 1) & ~1))[2]; pos = 1 << 30
            ip = q(r[4]); r[4] += 8
            if not ip: break
    except (IndexError, TypeError): pass
    return fr
stacks = [walk(*x) for x in samples]; keys = sorted({a - base - (i > 0) for s in stacks for i, a in enumerate(s) if base <= a < base + size})
sym = os.path.join(SRC, 'third_party', 'llvm-build', 'Release+Asserts', 'bin', 'llvm-symbolizer.exe')
o = subprocess.run([sym, '--relative-address', '--obj=' + os.path.join(out, 'chrome.dll'), '--no-inlines', '--functions=linkage', '--demangle', '--output-style=JSON'], input='\n'.join(map(hex, keys)), capture_output=True, text=True, encoding='utf8').stdout
names = {}
for key, line in zip(keys, o.splitlines()):
    s = (json.loads(line).get('Symbol') or [{}])[0].get('FunctionName') or '?'; names[key] = re.sub(r'\((?:[^()]|\([^()]*\))*\)( const)?$', '', s)
def name(a, i):
    if base <= a < base + size: return names.get(a - base - (i > 0), '?')
    m = next((m for m in mods if m[0] <= a < m[0] + m[1]), None); return m[2] if m else '[compiled JavaScript]'
stacks = [[name(a, i) for i, a in enumerate(s)] for s in stacks]
json.dump({'n': n, 'used': used, 'seconds': seconds, 'stacks': stacks}, open(os.environ.get('OUT', os.path.join(tempfile.gettempdir(), 'qwprof.json')), 'w'))
own, incl = collections.Counter(s[0] for s in stacks), collections.Counter(f for s in stacks for f in set(s)); t = len(stacks) or 1
print(f'{url}: main thread busy in {t} of {n} samples, {used:.1f} s of CPU in {seconds:.0f} s, mean depth {sum(map(len, stacks)) / t:.0f}')
for title, c in (('own time', own), ('with callees', incl)):
    print(title); [print(f'  {v / t:6.2%}  {f[:140]}') for f, v in c.most_common(int(os.environ.get('TOP', 40)))]
