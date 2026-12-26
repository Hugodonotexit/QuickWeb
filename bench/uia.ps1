# Prints the address bar of the given browser process, and optionally switches a toggle whose name matches.
# With -Click it instead prints what the window with a matching button says, and presses the button.
# Uses UI Automation, so the real mouse and keyboard are not touched.
param([int]$BrowserPid, [string]$Toggle = '', [string]$Click = '')
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
$A = [Windows.Automation.AutomationElement]; $T = [Windows.Automation.TreeScope]; $CT = [Windows.Automation.ControlType]
function Cond($p, $v) { New-Object Windows.Automation.PropertyCondition($p, $v) }
$byPid = Cond $A::ProcessIdProperty $BrowserPid
function Find($type, $name) {
  for ($i = 0; $i -lt 60; $i++) {
    foreach ($w in $A::RootElement.FindAll($T::Children, $byPid)) {
      $e = $w.FindAll($T::Descendants, (Cond $A::ControlTypeProperty $type)) | ? { $_.Current.Name -match $name } | select -First 1
      if ($e) { return $e }
    }
    Start-Sleep -Milliseconds 250
  }
}
if ($Click) {
  $b = Find $CT::Button $Click
  if (-not $b) { "ERROR no button '$Click'"; exit 1 }
  $walk = [Windows.Automation.TreeWalker]::ControlViewWalker; $w = $b
  while (($up = $walk.GetParent($w)) -and $up -ne $A::RootElement -and $w.Current.ControlType -ne $CT::Window) { $w = $up }
  foreach ($e in $w.FindAll($T::Subtree, [Windows.Automation.Condition]::TrueCondition)) {
    $v = $null; if ($e.TryGetCurrentPattern([Windows.Automation.ValuePattern]::Pattern, [ref]$v)) { $v = $v.Current.Value }
    "$($e.Current.ControlType.ProgrammaticName -replace '.*\.') [$($e.Current.Name)] $v"
  }
  Start-Sleep -Milliseconds 1200 # Chromium ignores clicks right after a window opens, in case they were meant for something else.
  $n = $b.Current.Name; $b.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke(); "CLICKED $n"; exit 0
}
$bar = Find $CT::Edit 'Address'
if ($bar) { "ADDRESS $($bar.GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern).Current.Value)" } else { 'ERROR no address bar' }
if ($Toggle) {
  $b = Find $CT::Button $Toggle
  if (-not $b) { "ERROR no toggle '$Toggle'"; exit 1 }
  $p = $b.GetCurrentPattern([Windows.Automation.TogglePattern]::Pattern)
  "BEFORE $($p.Current.ToggleState)"; $p.Toggle(); Start-Sleep -Milliseconds 500; "AFTER $($p.Current.ToggleState)"
}
