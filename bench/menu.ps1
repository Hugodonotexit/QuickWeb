# Right-clicks a tab in the given browser process and optionally clicks a menu item.
# Without a tab name it reads the menu that is already open.
# Uses window messages and UI Automation, so the real mouse and keyboard are not touched.
param([int]$BrowserPid, [string]$TabName = '', [string]$Click = '')
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
Add-Type @'
using System; using System.Runtime.InteropServices;
public static class W {
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] public static extern bool ScreenToClient(IntPtr h, ref P p);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  public struct P { public int X, Y; }
}
'@
[void][W]::SetProcessDPIAware()
$A = [Windows.Automation.AutomationElement]; $T = [Windows.Automation.TreeScope]; $CT = [Windows.Automation.ControlType]
function Cond($p, $v) { New-Object Windows.Automation.PropertyCondition($p, $v) }
$byPid = Cond $A::ProcessIdProperty $BrowserPid
function Items($type) {
  foreach ($w in $A::RootElement.FindAll($T::Children, $byPid)) { $w.FindAll($T::Descendants, (Cond $A::ControlTypeProperty $type)) }
}
if ($TabName) {
$tab = $null
for ($i = 0; $i -lt 25 -and -not $tab; $i++) { $tab = Items $CT::TabItem | ? { $_.Current.Name -like "$TabName*" } | select -First 1; if (-not $tab) { Start-Sleep -Milliseconds 200 } }
if (-not $tab) { 'ERROR tab not found'; exit 1 }
"TAB $($tab.Current.Name)"
$win = $tab; $walker = [Windows.Automation.TreeWalker]::RawViewWalker
while ($win.Current.NativeWindowHandle -eq 0 -or $win.Current.ClassName -notlike 'Chrome_WidgetWin*') { $win = $walker.GetParent($win) }
$h = [IntPtr]$win.Current.NativeWindowHandle; $r = $tab.Current.BoundingRectangle
$p = New-Object W+P; $p.X = [int]($r.X + 25); $p.Y = [int]($r.Y + $r.Height / 2); [void][W]::ScreenToClient($h, [ref]$p)
$l = [IntPtr](($p.Y -shl 16) -bor ($p.X -band 0xFFFF))
[void][W]::PostMessage($h, 0x0200, [IntPtr]0, $l); [void][W]::PostMessage($h, 0x0204, [IntPtr]2, $l); [void][W]::PostMessage($h, 0x0205, [IntPtr]0, $l)
}
$m = @()
for ($i = 0; $i -lt 25 -and $m.Count -lt 5; $i++) { Start-Sleep -Milliseconds 200; $m = @(Items $CT::MenuItem) }
$m | % { "ITEM $($_.Current.Name)|$($_.Current.IsEnabled)" }
if ($Click) {
  $it = $m | ? { $_.Current.Name -eq $Click } | select -First 1
  if (-not $it) { "ERROR no item '$Click'"; exit 1 }
  $it.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke(); "CLICKED $Click"
}
