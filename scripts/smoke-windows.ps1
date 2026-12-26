# Installs the built setup on a real Windows and checks the path a user takes from
# Explorer: launch -> argument -> page -> editor -> saving, then a second launch,
# unsaved changes, recovery and quitting. Uses the current user's settings; meant for CI.
$ErrorActionPreference = "Stop"
Set-Location (Join-Path $PSScriptRoot "..")
if (Test-Path smoke) { Remove-Item -Recurse -Force smoke }
New-Item -ItemType Directory smoke | Out-Null
foreach ($kind in "docx", "doc", "odt") { Copy-Item "tests/fixtures/rapor.$kind" "smoke/first.$kind" }
$second = "ikinci $([char]0x11F).docx"
Copy-Item tests/fixtures/rapor.docx "smoke/$second"
Copy-Item tests/fixtures/yenilikler.docx smoke/
$drafts = Join-Path $env:APPDATA "com.alorak.alwrite\drafts"

function Save-Screen($name) {
  try {
    Add-Type -AssemblyName System.Windows.Forms, System.Drawing
    $area = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
    $image = New-Object System.Drawing.Bitmap $area.Width, $area.Height
    [System.Drawing.Graphics]::FromImage($image).CopyFromScreen($area.Location, [System.Drawing.Point]::Empty, $area.Size)
    $image.Save((Join-Path $PWD "smoke/$name.png"))
  } catch { Write-Host "no screenshot: $_" }
}
function Wait-For($what, $test) {
  foreach ($try in 1..60) {
    if (& $test) { Write-Host "ok: $what"; return }
    Start-Sleep 1
  }
  Save-Screen failure
  throw "FAILED: $what"
}
# Tauri and its plugins own invisible helper windows that Windows reports as
# visible, so Process.MainWindowHandle is no help: look for the title instead.
Add-Type @"
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class Win {
  delegate bool Each(IntPtr window, IntPtr data);
  [DllImport("user32.dll")] static extern bool EnumWindows(Each each, IntPtr data);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out uint process);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr window, StringBuilder text, int size);
  [DllImport("user32.dll")] static extern bool PostMessage(IntPtr window, uint message, IntPtr w, IntPtr l);
  public static IntPtr Shown(int process) {
    IntPtr found = IntPtr.Zero;
    EnumWindows((window, data) => {
      uint owner; GetWindowThreadProcessId(window, out owner);
      var title = new StringBuilder(256); GetWindowText(window, title, 256);
      if (owner != process || !title.ToString().EndsWith("alwrite") || !IsWindowVisible(window)) return true;
      found = window; return false;
    }, IntPtr.Zero);
    return found;
  }
  public static void Close(IntPtr window) { PostMessage(window, 0x0010, IntPtr.Zero, IntPtr.Zero); }
}
"@
function Get-App { @(Get-Process alwrite -ErrorAction SilentlyContinue) }
function Test-Window {
  $app = Get-App
  $app.Count -eq 1 -and [Win]::Shown($app[0].Id) -ne [IntPtr]::Zero
}
function Test-Text($file, $words) { [bool](node scripts/docx-text.mjs $file | Select-String -SimpleMatch $words -CaseSensitive) }
function Test-Untouched { (Get-FileHash smoke/first.docx).Hash -eq (Get-FileHash tests/fixtures/rapor.docx).Hash }
$shell = New-Object -ComObject WScript.Shell
function Send-ToApp($keys) {
  $app = Get-App
  if ($app.Count -ne 1 -or -not $shell.AppActivate($app[0].Id)) { return }
  Start-Sleep 1; $shell.SendKeys($keys); Start-Sleep 1
}

$setup = Get-ChildItem src-tauri/target/release/bundle/nsis/*-setup.exe | Select-Object -First 1
Start-Process $setup.FullName -ArgumentList "/S" -Wait
$exe = Join-Path $env:LOCALAPPDATA "alwrite\alwrite.exe"
Wait-For "installed" { Test-Path $exe }
foreach ($ending in ".docx", ".doc", ".odt") {
  if (-not (Get-ChildItem "HKCU:\Software\Classes\$ending" -ErrorAction SilentlyContinue) -and -not (Test-Path "HKCU:\Software\Classes\$ending")) { throw "FAILED: association with $ending" }
}

Start-Process $exe -ArgumentList "smoke\first.docx"
Wait-For "window" { Test-Window }
Start-Sleep 10; Save-Screen docx
Start-Process $exe -ArgumentList "smoke\first.doc"; Start-Sleep 6; Save-Screen doc
Start-Process $exe -ArgumentList "smoke\first.odt"; Start-Sleep 6; Save-Screen odt
# A relative name from another folder reaches the running app.
Start-Process $exe -ArgumentList "`"$second`"" -WorkingDirectory (Resolve-Path smoke).Path
Start-Sleep 8
Wait-For "one process with a window" { Test-Window }

# The caret stands at the start of the document.
Send-ToApp "SMOKE "
Send-ToApp "^s"
Wait-For "typed text is in the file" { Test-Text "smoke/$second" "SMOKE" }
Save-Screen saved
if (-not (Test-Untouched)) { throw "FAILED: another file was changed" }

# The dialog suggests the name and the folder of the document.
$pdf = "smoke/ikinci $([char]0x11F).pdf"
Send-ToApp "^+p"; Start-Sleep 4; Save-Screen pdf-dialog; $shell.SendKeys("{ENTER}")
Wait-For "a PDF is written" { (Test-Path $pdf) -and (Get-Item $pdf).Length -gt 0 }
$pages = [regex]::Matches([Text.Encoding]::GetEncoding("iso-8859-1").GetString([IO.File]::ReadAllBytes((Resolve-Path $pdf).Path)), "/Type\s*/Page\b").Count
if ($pages -ne 2) { throw "FAILED: the PDF has $pages pages instead of 2" }
Start-Sleep 1; Save-Screen pdf-saved

# Only for looking at.
Send-ToApp "^p"; Start-Sleep 6; Save-Screen print; $shell.SendKeys("{ESC}"); Start-Sleep 2
Send-ToApp "^,"; Start-Sleep 1; Save-Screen settings; $shell.SendKeys("{ESC}"); Start-Sleep 1
$shell.SendKeys("{F10}"); Start-Sleep 1; $shell.SendKeys("{DOWN}"); Start-Sleep 1; Save-Screen file-menu; $shell.SendKeys("{ESC}{ESC}"); Start-Sleep 1

# Unsaved work is asked about, and survives an app that is killed.
Start-Process $exe -ArgumentList "smoke\first.docx"; Start-Sleep 5
Send-ToApp "DRAFT "
[Win]::Close([Win]::Shown((Get-App)[0].Id)); Start-Sleep 5; Save-Screen unsaved
if (-not (Test-Window)) { throw "FAILED: closed without asking about unsaved changes" }
$shell.SendKeys("{ESC}")
Wait-For "a draft is kept" { Test-Path "$drafts\*.docx" }
Get-App | Stop-Process -Force; Start-Sleep 2
Start-Process $exe
Wait-For "window after a crash" { Test-Window }
Start-Sleep 6; Save-Screen recovery
if (-not (Test-Untouched)) { throw "FAILED: unsaved text reached the file" }

# With nothing unsaved the app just ends.
Get-App | Stop-Process -Force; Start-Sleep 2
Remove-Item -Recurse -Force $drafts
Set-ItemProperty "HKCU:\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize" AppsUseLightTheme 0
Start-Process $exe -ArgumentList "smoke\first.odt"
Wait-For "window" { Test-Window }
Start-Sleep 8; Save-Screen dark
[Win]::Close([Win]::Shown((Get-App)[0].Id))
Wait-For "closing ends the app" { (Get-App).Count -eq 0 }

# Charts, comments, tracked changes, line numbers and text effects, on the screen and on paper.
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
function Find-Button($name) {
  $automation = [System.Windows.Automation.AutomationElement]
  $window = $automation::FromHandle([Win]::Shown((Get-App)[0].Id))
  $window.FindFirst([System.Windows.Automation.TreeScope]::Descendants, (New-Object System.Windows.Automation.PropertyCondition $automation::NameProperty, $name))
}
Start-Process $exe -ArgumentList "smoke\yenilikler.docx"
Wait-For "window" { Test-Window }
Start-Sleep 8; Save-Screen features
Wait-For "the notice about tracked changes" { $script:button = Find-Button "Enter name"; $null -ne $script:button }
$script:button.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
Start-Sleep 2; Save-Screen name
Send-ToApp "Smoke{ENTER}"; Start-Sleep 1
Send-ToApp "TRACKED "
Send-ToApp "^s"
Wait-For "what is typed is a tracked change" { [bool](node scripts/docx-text.mjs smoke/yenilikler.docx --added | Select-String -SimpleMatch "Smoke: TRACKED" -CaseSensitive) }
Save-Screen tracked
Send-ToApp "^{END}"; Start-Sleep 3; Save-Screen charts
Send-ToApp "^+p"; Start-Sleep 4; $shell.SendKeys("{ENTER}")
Wait-For "a PDF is written" { (Test-Path smoke/yenilikler.pdf) -and (Get-Item smoke/yenilikler.pdf).Length -gt 0 }
$pages = [regex]::Matches([Text.Encoding]::GetEncoding("iso-8859-1").GetString([IO.File]::ReadAllBytes((Resolve-Path smoke/yenilikler.pdf).Path)), "/Type\s*/Page\b").Count
if ($pages -ne 2) { throw "FAILED: the PDF has $pages pages instead of 2" }
