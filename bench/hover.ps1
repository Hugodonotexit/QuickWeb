# Moves the window of a browser so that the tab with this name is under the mouse, because the mouse belongs to the user.
param([int]$BrowserPid, [string]$Tab, [double]$Seconds = 1.5)
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
Add-Type 'using System; using System.Runtime.InteropServices; public class U { [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l); [DllImport("user32.dll")] public static extern bool ScreenToClient(IntPtr h, ref P p); [DllImport("user32.dll")] public static extern bool GetCursorPos(out P p); [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr a, int x, int y, int w, int c, uint f); [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out R r); public struct R { public int l, t, r, b; } [DllImport("user32.dll")] public static extern bool SetProcessDPIAware(); public struct P { public int x, y; } }'
[void][U]::SetProcessDPIAware()
$A = [Windows.Automation.AutomationElement]; $T = [Windows.Automation.TreeScope]
function Cond($p, $v) { New-Object Windows.Automation.PropertyCondition($p, $v) }
foreach ($w in $A::RootElement.FindAll($T::Children, (Cond $A::ProcessIdProperty $BrowserPid))) {
  $e = $w.FindAll($T::Descendants, (Cond $A::ControlTypeProperty ([Windows.Automation.ControlType]::TabItem))) | ? { $_.Current.Name -match $Tab } | select -First 1
  if (-not $e) { continue }
  $h = [IntPtr]$w.Current.NativeWindowHandle; $end = (Get-Date).AddSeconds($Seconds); $i = 0
  while ((Get-Date) -lt $end) {
    $r = $e.Current.BoundingRectangle; $p = New-Object U+P; [void][U]::GetCursorPos([ref]$p); $q = New-Object U+R; [void][U]::GetWindowRect($h, [ref]$q)
    $dx = [int]($p.x - $r.X - $r.Width / 2); $dy = [int]($p.y - $r.Y - $r.Height / 2)
    if ([Math]::Abs($dx) -gt 20 -or [Math]::Abs($dy) -gt 8) { [void][U]::SetWindowPos($h, [IntPtr](-1), $q.l + $dx, $q.t + $dy, 0, 0, 0x11); Start-Sleep -Milliseconds 100; continue } # on top, same size, not activated
    $p.x += $i++ % 2; [void][U]::ScreenToClient($h, [ref]$p)
    [void][U]::PostMessage($h, 0x200, [IntPtr]0, [IntPtr](($p.y -shl 16) -bor ($p.x -band 0xffff))); Start-Sleep -Milliseconds 15
  }
  "HOVERED $($e.Current.Name)"; exit 0
}
'ERROR no such tab'; exit 1
