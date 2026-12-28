# Drives the windows of a browser for desk.mjs: reads a command per line, and answers with lines and "OK" or "ERROR ...".
# Finds windows by their handles, because UI Automation can't list those of a hidden window station (see station.py).
param([int]$BrowserPid)
$ErrorActionPreference = 'Stop'; [Console]::OutputEncoding = [Text.Encoding]::UTF8
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, System.Windows.Forms, System.Drawing
Add-Type @'
using System; using System.Text; using System.Collections.Generic; using System.Runtime.InteropServices;
public static class D {
  delegate bool Each(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(Each e, IntPtr l);
  [DllImport("user32.dll")] static extern int GetWindowThreadProcessId(IntPtr h, out int p);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder b, int n);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder b, int n);
  public struct R { public int l, t, r, b; }
  [DllImport("user32.dll")] static extern bool ScreenToClient(IntPtr h, ref R p);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  // Tells the window that the mouse was clicked there. The real one stays where it is.
  public static void Click(IntPtr h, int x, int y) { var p = new R { l = x, t = y }; ScreenToClient(h, ref p); var l = (IntPtr)((p.t << 16) | (p.l & 0xFFFF)); PostMessage(h, 0x200, IntPtr.Zero, l); PostMessage(h, 0x201, (IntPtr)1, l); PostMessage(h, 0x202, IntPtr.Zero, l); }
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
  public static string[] Windows(int pid, string type) { var o = new List<string>(); EnumWindows((h, l) => { int p; GetWindowThreadProcessId(h, out p); var c = new StringBuilder(99); GetClassName(h, c, 99); var t = new StringBuilder(999); GetWindowText(h, t, 999); if (c.ToString().StartsWith(type) && (pid == 0 || p == pid)) o.Add(h + "|" + t); return true; }, IntPtr.Zero); return o.ToArray(); }
}
'@
[void][D]::SetProcessDPIAware()
$A = [Windows.Automation.AutomationElement]; $all = [Windows.Automation.Condition]::TrueCondition
$walker = [Windows.Automation.TreeWalker]::RawViewWalker; $invoke = [Windows.Automation.InvokePattern]::Pattern; $toggle = [Windows.Automation.TogglePattern]::Pattern; $expand = [Windows.Automation.ExpandCollapsePattern]::Pattern
# The windows of the browser with their names, which bubbles only tell to screen readers.
function Windows { [D]::Windows($BrowserPid, 'Chrome_WidgetWin') | % { $h = ($_ -split '\|')[0]; try { $e = $A::FromHandle([IntPtr][long]$h); $n = $e.Current.Name; if (-not $n) { $n = $e.FindFirst('Descendants', (New-Object Windows.Automation.PropertyCondition($A::ControlTypeProperty, [Windows.Automation.ControlType]::Window))).Current.Name }; "$h|$n" } catch {} } }
function Elements { foreach ($w in [D]::Windows($BrowserPid, 'Chrome_WidgetWin')) { try { $r = $A::FromHandle([IntPtr][long]($w -split '\|')[0]); $r.FindAll('Descendants', $all) } catch {} } }
function Kind($e) { $e.Current.ControlType.ProgrammaticName -replace '.*\.' }
while ($null -ne ($line = [Console]::In.ReadLine())) {
  try {
    $do, $arg, $more = $line -split "`t"
    switch ($do) {
      'windows' { Windows | % { ($_ -split '\|', 2)[1] } }
      'left' { (Elements | ? { $_.Current.Name -match $arg -and (Kind $_) -ne 'ToolTip' } | select -First 1).Current.BoundingRectangle.X }
      'list' { Elements | % { $p = $null; $s = ''; if ($_.TryGetCurrentPattern($toggle, [ref]$p)) { $s = $p.Current.ToggleState }; "$(Kind $_)|$($_.Current.Name)|$s" } }
      'press' {
        $e = Elements | ? { $_.Current.Name -match $more -and (Kind $_) -match $arg } | select -First 1; if (-not $e) { throw "no $arg '$more'" }
        $p = $null
        if ($e.TryGetCurrentPattern($toggle, [ref]$p)) { $p.Toggle() } elseif ($e.TryGetCurrentPattern($invoke, [ref]$p)) { $p.Invoke() } elseif ($e.TryGetCurrentPattern($expand, [ref]$p) -and (Kind $e) -eq 'MenuItem') { $p.Expand() } elseif ($p) { $q = $e; while ($q.Current.ClassName -notlike 'Chrome_WidgetWin*') { $q = $walker.GetParent($q) }; $r = $e.Current.BoundingRectangle; [D]::Click([IntPtr]$q.Current.NativeWindowHandle, $r.X + $r.Width / 2, $r.Y + $r.Height / 2) } else { throw 'it can''t be pressed' }
      }
      # Brings something into view, tells where it is, and clicks there with the mouse.
      'reach' {
        $e = Elements | ? { $_.Current.Name -match $more -and (Kind $_) -match $arg } | select -First 1; $e.GetCurrentPattern([Windows.Automation.ScrollItemPattern]::Pattern).ScrollIntoView(); Start-Sleep -Milliseconds 300
        $q = $e; while ($q.Current.ClassName -notlike 'Chrome_WidgetWin*') { $q = $walker.GetParent($q) }; $r = $e.Current.BoundingRectangle; $o = $q.Current.BoundingRectangle; "$r in $o"
        [D]::Click([IntPtr]$q.Current.NativeWindowHandle, $r.X + $r.Width / 2, $r.Y + $r.Height / 2)
      }
      'key' { foreach ($w in Windows) { $h, $t = $w -split '\|', 2; if ($t -match $arg) { foreach ($m in 0x100, 0x101) { [void][D]::PostMessage([IntPtr][long]$h, $m, [IntPtr][int]$more, [IntPtr]1) } } } }
      # Turns the mouse wheel over something, down if it's negative. Chromium ignores it in a window station of its own, where no window is under the mouse.
      'wheel' { $e = Elements | ? { $_.Current.Name -match $arg -and (Kind $_) -ne 'ToolTip' } | select -First 1; $q = $e; while ($q.Current.ClassName -notlike 'Chrome_WidgetWin*') { $q = $walker.GetParent($q) }; $r = $e.Current.BoundingRectangle; $at = ([int]($r.Y + $r.Height / 2) -shl 16) -bor [int]($r.X + $r.Width / 2); [void][D]::PostMessage([IntPtr]$q.Current.NativeWindowHandle, 0x20A, [IntPtr]([int]$more -shl 16), [IntPtr]$at) }
      'dialogs' { [D]::Windows(0, '#32770') | % { ($_ -split '\|', 2)[1] } }
      'closedialogs' { [D]::Windows(0, '#32770') | % { [void][D]::PostMessage([IntPtr][long]($_ -split '\|')[0], 0x10, [IntPtr]0, [IntPtr]0) } }
      # Only in a window station of its own: these replace what is on the clipboard.
      'copypicture' { $b = New-Object Drawing.Bitmap 60, 40; [Drawing.Graphics]::FromImage($b).Clear([Drawing.Color]::Orange); $d = New-Object Windows.Forms.DataObject; $d.SetImage($b); if ($arg) { $d.SetData($arg, $false, (New-Object IO.MemoryStream (, [byte[]](0, 0, 0, 0)))) }; [Windows.Forms.Clipboard]::SetDataObject($d, $true) }
      'copyfile' { $f = New-Object Collections.Specialized.StringCollection; [void]$f.Add($arg); [Windows.Forms.Clipboard]::SetFileDropList($f) }
      'copytext' { [Windows.Forms.Clipboard]::SetText($arg) }
      'pasted' { for ($i = 0; ; $i++) { try { [Windows.Forms.Clipboard]::GetText(); break } catch { if ($i -ge 20) { throw }; Start-Sleep -Milliseconds 100 } } }
    }
    'OK'
  } catch { "ERROR $($_.Exception.Message -replace '\s+', ' ')" }
}
