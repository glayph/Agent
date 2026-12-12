import { execFile, spawn } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { fileURLToPath } from "node:url";
import { getErrorMessage } from "../../errors.js";
import { readMikiEnv } from "@miki/config";

interface ExecFileResult {
  stdout: string;
  stderr: string;
}

interface ComputerPowerShellResult<T = unknown> {
  ok?: boolean;
  action?: string;
  data?: T;
  message?: string;
  error?: string;
}

interface ComputerElementLocator {
  id?: string;
  name?: string;
  automationId?: string;
  controlType?: string;
  className?: string;
  runtimeId?: string;
  path?: string;
  windowHandle?: number;
  windowTitle?: string;
  processName?: string;
}

interface ComputerWindowTarget {
  windowHandle?: number;
  windowTitle?: string;
  processName?: string;
}

interface ComputerObserveOptions extends ComputerWindowTarget {
  activeOnly?: boolean;
  maxElements?: number;
  query?: string;
}

interface ComputerObserveData {
  activeWindow?: Record<string, unknown>;
  targetWindow?: Record<string, unknown>;
  topWindows?: Record<string, unknown>[];
  elements?: Array<Record<string, unknown>>;
  elementCount?: number;
}

const COMPUTER_POWERSHELL_SCRIPT = String.raw`
param([string]$PayloadBase64)

function New-MikiResult {
  param(
    [bool]$Ok,
    [string]$Action,
    [object]$Data,
    [string]$Message,
    [string]$ErrorMessage
  )

  $result = [ordered]@{
    ok = $Ok
    action = $Action
  }
  if ($null -ne $Data) { $result.data = $Data }
  if ($Message) { $result.message = $Message }
  if ($ErrorMessage) { $result.error = $ErrorMessage }
  return $result
}

function Initialize-MikiComputer {
  Add-Type -AssemblyName UIAutomationClient | Out-Null
  Add-Type -AssemblyName UIAutomationTypes | Out-Null

  if (-not ([System.Management.Automation.PSTypeName]'MikiNativeWin32').Type) {
    Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;

public static class MikiNativeWin32 {
  [DllImport("user32.dll")]
  public static extern IntPtr GetForegroundWindow();

  [DllImport("user32.dll")]
  public static extern bool SetForegroundWindow(IntPtr hWnd);

  [DllImport("user32.dll")]
  public static extern bool ShowWindowAsync(IntPtr hWnd, int nCmdShow);

  [DllImport("user32.dll")]
  public static extern bool IsWindowVisible(IntPtr hWnd);

  [DllImport("user32.dll")]
  public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint processId);

  [DllImport("user32.dll")]
  public static extern bool SetCursorPos(int X, int Y);

  [DllImport("user32.dll")]
  public static extern bool SetProcessDPIAware();

  [DllImport("user32.dll")]
  public static extern void mouse_event(uint dwFlags, uint dx, uint dy, uint dwData, UIntPtr dwExtraInfo);
}
"@ | Out-Null
  }

  # Without DPI awareness Windows virtualizes coordinates under display scaling (125%/150%):
  # CopyFromScreen then captures only the top-left part of the real screen and click
  # coordinates no longer match what the model sees. Must run before any GUI call.
  try { [MikiNativeWin32]::SetProcessDPIAware() | Out-Null } catch { }
}

function Get-MikiProperty {
  param([object]$Object, [string]$Name)
  if ($null -eq $Object) { return $null }
  $property = $Object.PSObject.Properties[$Name]
  if ($null -eq $property) { return $null }
  return $property.Value
}

function Get-MikiControlTypeName {
  param([object]$Element)
  try {
    return $Element.Current.ControlType.ProgrammaticName.Replace("ControlType.", "")
  } catch {
    return ""
  }
}

function Get-MikiRuntimeId {
  param([object]$Element)
  try {
    return (($Element.GetRuntimeId() | ForEach-Object { $_.ToString() }) -join ".")
  } catch {
    return ""
  }
}

function Get-MikiProcessName {
  param([int]$ProcessId)
  try {
    $process = Get-Process -Id $ProcessId -ErrorAction SilentlyContinue
    if ($null -eq $process) { return "" }
    return $process.ProcessName
  } catch {
    return ""
  }
}

function Get-MikiProcessIdFromHandle {
  param([int64]$Handle)
  try {
    [uint32]$processId = 0
    [MikiNativeWin32]::GetWindowThreadProcessId([IntPtr]::new($Handle), [ref]$processId) | Out-Null
    return [int]$processId
  } catch {
    return 0
  }
}

function Get-MikiElementValue {
  param([object]$Element)
  try {
    $pattern = $null
    if ($Element.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$pattern)) {
      return $pattern.Current.Value
    }
  } catch {
  }
  return ""
}

function Get-MikiElementInfo {
  param(
    [object]$Element,
    [int]$Depth,
    [string]$Path,
    [int64]$WindowHandle,
    [string]$WindowTitle
  )

  $current = $Element.Current
  $rect = $current.BoundingRectangle
  $nativeHandle = [int64]$current.NativeWindowHandle
  $processId = [int]$current.ProcessId
  if ($WindowHandle -le 0 -and $nativeHandle -gt 0) {
    $WindowHandle = $nativeHandle
  }
  if (-not $WindowTitle) {
    $WindowTitle = $current.Name
  }

  return [ordered]@{
    name = [string]$current.Name
    automationId = [string]$current.AutomationId
    controlType = Get-MikiControlTypeName $Element
    className = [string]$current.ClassName
    runtimeId = Get-MikiRuntimeId $Element
    path = $Path
    processId = $processId
    processName = Get-MikiProcessName $processId
    windowHandle = $WindowHandle
    windowTitle = [string]$WindowTitle
    enabled = [bool]$current.IsEnabled
    offscreen = [bool]$current.IsOffscreen
    focusable = [bool]$current.IsKeyboardFocusable
    value = Get-MikiElementValue $Element
    rect = [ordered]@{
      x = [double]$rect.X
      y = [double]$rect.Y
      width = [double]$rect.Width
      height = [double]$rect.Height
    }
    depth = $Depth
  }
}

function Test-MikiElementMatches {
  param([object]$Info, [string]$Query)
  if (-not $Query) { return $true }
  $needle = $Query.ToLowerInvariant()
  $haystack = @(
    $Info.name,
    $Info.automationId,
    $Info.controlType,
    $Info.className,
    $Info.value,
    $Info.windowTitle,
    $Info.processName
  ) -join " "
  return $haystack.ToLowerInvariant().Contains($needle)
}

function Get-MikiTopWindows {
  param([int]$MaxWindows)
  $items = New-Object 'System.Collections.Generic.List[object]'
  $condition = New-Object System.Windows.Automation.PropertyCondition(
    [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
    [System.Windows.Automation.ControlType]::Window
  )
  $windows = [System.Windows.Automation.AutomationElement]::RootElement.FindAll(
    [System.Windows.Automation.TreeScope]::Children,
    $condition
  )

  for ($i = 0; $i -lt $windows.Count -and $items.Count -lt $MaxWindows; $i++) {
    $window = $windows.Item($i)
    try {
      $handle = [int64]$window.Current.NativeWindowHandle
      if ($handle -le 0) { continue }
      if (-not [MikiNativeWin32]::IsWindowVisible([IntPtr]::new($handle))) { continue }
      $info = Get-MikiElementInfo $window 0 "window.$i" $handle $window.Current.Name
      if ($info.name -or $info.processName) {
        $items.Add($info) | Out-Null
      }
    } catch {
    }
  }
  return $items
}

function Get-MikiActiveWindow {
  $handle = [int64][MikiNativeWin32]::GetForegroundWindow()
  if ($handle -le 0) { return $null }
  try {
    $element = [System.Windows.Automation.AutomationElement]::FromHandle([IntPtr]::new($handle))
    return Get-MikiElementInfo $element 0 "active" $handle $element.Current.Name
  } catch {
    return [ordered]@{
      windowHandle = $handle
      processId = Get-MikiProcessIdFromHandle $handle
      processName = Get-MikiProcessName (Get-MikiProcessIdFromHandle $handle)
    }
  }
}

function Find-MikiWindow {
  param([object]$Payload)
  $windowHandle = Get-MikiProperty $Payload "windowHandle"
  if ($windowHandle) {
    return [System.Windows.Automation.AutomationElement]::FromHandle([IntPtr]::new([int64]$windowHandle))
  }

  $windowTitle = [string](Get-MikiProperty $Payload "windowTitle")
  $processName = [string](Get-MikiProperty $Payload "processName")
  if ($windowTitle -or $processName) {
    $windows = Get-MikiTopWindows 100
    foreach ($info in $windows) {
      $titleMatches = (-not $windowTitle) -or ([string]$info.name).ToLowerInvariant().Contains($windowTitle.ToLowerInvariant())
      $processMatches = (-not $processName) -or ([string]$info.processName).ToLowerInvariant().Contains($processName.ToLowerInvariant())
      if ($titleMatches -and $processMatches -and $info.windowHandle) {
        return [System.Windows.Automation.AutomationElement]::FromHandle([IntPtr]::new([int64]$info.windowHandle))
      }
    }
  }

  $activeHandle = [int64][MikiNativeWin32]::GetForegroundWindow()
  if ($activeHandle -gt 0) {
    return [System.Windows.Automation.AutomationElement]::FromHandle([IntPtr]::new($activeHandle))
  }
  return [System.Windows.Automation.AutomationElement]::RootElement
}

function Get-MikiElementTree {
  param(
    [object]$Root,
    [int]$MaxElements,
    [string]$Query,
    [int]$MaxDepth
  )

  $items = New-Object 'System.Collections.Generic.List[object]'
  $queue = New-Object 'System.Collections.Generic.Queue[object]'
  $rootHandle = [int64]$Root.Current.NativeWindowHandle
  $rootTitle = [string]$Root.Current.Name
  $queue.Enqueue([pscustomobject]@{ Element = $Root; Depth = 0; Path = "0" })
  $walker = [System.Windows.Automation.TreeWalker]::ControlViewWalker

  while ($queue.Count -gt 0 -and $items.Count -lt $MaxElements) {
    $node = $queue.Dequeue()
    try {
      $info = Get-MikiElementInfo $node.Element $node.Depth $node.Path $rootHandle $rootTitle
      if (Test-MikiElementMatches $info $Query) {
        $items.Add($info) | Out-Null
      }

      if ($node.Depth -ge $MaxDepth) { continue }
      $child = $walker.GetFirstChild($node.Element)
      $index = 0
      while ($null -ne $child -and ($queue.Count + $items.Count) -lt ($MaxElements * 4)) {
        $queue.Enqueue([pscustomobject]@{
          Element = $child
          Depth = ($node.Depth + 1)
          Path = "$($node.Path).$index"
        })
        $child = $walker.GetNextSibling($child)
        $index += 1
      }
    } catch {
    }
  }

  return $items
}

function Find-MikiElement {
  param([object]$Root, [object]$Locator)
  if ($null -eq $Locator) { return $null }

  $targetRuntimeId = [string](Get-MikiProperty $Locator "runtimeId")
  $targetPath = [string](Get-MikiProperty $Locator "path")
  $targetAutomationId = [string](Get-MikiProperty $Locator "automationId")
  $targetName = [string](Get-MikiProperty $Locator "name")
  $targetControlType = [string](Get-MikiProperty $Locator "controlType")
  $targetClassName = [string](Get-MikiProperty $Locator "className")

  $queue = New-Object 'System.Collections.Generic.Queue[object]'
  $queue.Enqueue([pscustomobject]@{ Element = $Root; Depth = 0; Path = "0" })
  $walker = [System.Windows.Automation.TreeWalker]::ControlViewWalker
  $bestElement = $null
  $bestScore = 0
  $visited = 0

  while ($queue.Count -gt 0 -and $visited -lt 1500) {
    $visited += 1
    $node = $queue.Dequeue()
    try {
      $info = Get-MikiElementInfo $node.Element $node.Depth $node.Path ([int64]$Root.Current.NativeWindowHandle) ([string]$Root.Current.Name)
      if ($targetRuntimeId -and $info.runtimeId -eq $targetRuntimeId) { return $node.Element }
      if ($targetPath -and $info.path -eq $targetPath) {
        $bestElement = $node.Element
        $bestScore = [Math]::Max($bestScore, 60)
      }

      $score = 0
      if ($targetAutomationId -and $info.automationId -eq $targetAutomationId) { $score += 100 }
      if ($targetName) {
        if ($info.name -eq $targetName) { $score += 80 }
        elseif ([string]$info.name -and ([string]$info.name).ToLowerInvariant().Contains($targetName.ToLowerInvariant())) { $score += 40 }
      }
      if ($targetControlType -and $info.controlType -eq $targetControlType) { $score += 25 }
      if ($targetClassName -and $info.className -eq $targetClassName) { $score += 10 }

      if ($score -gt $bestScore) {
        $bestScore = $score
        $bestElement = $node.Element
      }

      $child = $walker.GetFirstChild($node.Element)
      $index = 0
      while ($null -ne $child -and $visited -lt 1500) {
        $queue.Enqueue([pscustomobject]@{
          Element = $child
          Depth = ($node.Depth + 1)
          Path = "$($node.Path).$index"
        })
        $child = $walker.GetNextSibling($child)
        $index += 1
      }
    } catch {
    }
  }

  if ($bestScore -gt 0) { return $bestElement }
  return $null
}

function Invoke-MikiElement {
  param([object]$Element)

  $pattern = $null
  if ($Element.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern, [ref]$pattern)) {
    $pattern.Invoke()
    Start-Sleep -Milliseconds 150
    return "InvokePattern"
  }
  if ($Element.TryGetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern, [ref]$pattern)) {
    $pattern.Select()
    Start-Sleep -Milliseconds 150
    return "SelectionItemPattern"
  }
  if ($Element.TryGetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern, [ref]$pattern)) {
    $pattern.Toggle()
    Start-Sleep -Milliseconds 150
    return "TogglePattern"
  }
  if ($Element.TryGetCurrentPattern([System.Windows.Automation.ExpandCollapsePattern]::Pattern, [ref]$pattern)) {
    if ($pattern.Current.ExpandCollapseState -eq [System.Windows.Automation.ExpandCollapseState]::Collapsed) {
      $pattern.Expand()
      Start-Sleep -Milliseconds 150
      return "ExpandCollapsePattern.Expand"
    }
    $pattern.Collapse()
    Start-Sleep -Milliseconds 150
    return "ExpandCollapsePattern.Collapse"
  }

  $Element.SetFocus()
  Start-Sleep -Milliseconds 100
  return "SetFocus"
}

function Send-MikiKeys {
  param([string]$SendKeys)
  if (-not $SendKeys) { throw "SendKeys payload is required." }
  try {
    Add-Type -AssemblyName System.Windows.Forms | Out-Null
    [System.Windows.Forms.SendKeys]::SendWait($SendKeys)
    Start-Sleep -Milliseconds 100
    return
  } catch {
    $shell = New-Object -ComObject WScript.Shell
    $shell.SendKeys($SendKeys)
    Start-Sleep -Milliseconds 100
  }
}

function Set-MikiText {
  param([object]$Element, [string]$Text)
  $pattern = $null
  if ($Element.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$pattern)) {
    if (-not $pattern.Current.IsReadOnly) {
      $pattern.SetValue($Text)
      Start-Sleep -Milliseconds 100
      return "ValuePattern"
    }
  }

  $Element.SetFocus()
  Start-Sleep -Milliseconds 80
  Set-Clipboard -Value $Text
  Send-MikiKeys "^a"
  Send-MikiKeys "^v"
  return "ClipboardPaste"
}

function Focus-MikiWindow {
  param([object]$Window)
  $handle = [int64]$Window.Current.NativeWindowHandle
  if ($handle -gt 0) {
    [MikiNativeWin32]::ShowWindowAsync([IntPtr]::new($handle), 9) | Out-Null
    [MikiNativeWin32]::SetForegroundWindow([IntPtr]::new($handle)) | Out-Null
  }
  try { $Window.SetFocus() } catch {}
  Start-Sleep -Milliseconds 150
  return Get-MikiElementInfo $Window 0 "focused" $handle $Window.Current.Name
}

function Click-MikiAt {
  param([int]$X, [int]$Y, [string]$Button = "left", [bool]$DoubleClick = $false)
  [MikiNativeWin32]::SetCursorPos($X, $Y) | Out-Null
  Start-Sleep -Milliseconds 50

  $down = 0x0002 # MOUSEEVENTF_LEFTDOWN
  $up   = 0x0004 # MOUSEEVENTF_LEFTUP
  if ($Button -eq "right") {
    $down = 0x0008
    $up   = 0x0010
  } elseif ($Button -eq "middle") {
    $down = 0x0020
    $up   = 0x0040
  }

  [MikiNativeWin32]::mouse_event([uint32]$down, 0, 0, 0, [UIntPtr]::Zero)
  [MikiNativeWin32]::mouse_event([uint32]$up, 0, 0, 0, [UIntPtr]::Zero)

  if ($DoubleClick) {
    Start-Sleep -Milliseconds 80
    [MikiNativeWin32]::mouse_event([uint32]$down, 0, 0, 0, [UIntPtr]::Zero)
    [MikiNativeWin32]::mouse_event([uint32]$up, 0, 0, 0, [UIntPtr]::Zero)
  }
  Start-Sleep -Milliseconds 100
}

function Drag-MikiMouse {
  param([int]$FromX, [int]$FromY, [int]$ToX, [int]$ToY)
  [MikiNativeWin32]::SetCursorPos($FromX, $FromY) | Out-Null
  Start-Sleep -Milliseconds 50
  [MikiNativeWin32]::mouse_event(0x0002, 0, 0, 0, [UIntPtr]::Zero) # Left down
  Start-Sleep -Milliseconds 100

  $steps = 15
  for ($i = 1; $i -le $steps; $i++) {
    $currX = [int]($FromX + ($ToX - $FromX) * ($i / $steps))
    $currY = [int]($FromY + ($ToY - $FromY) * ($i / $steps))
    [MikiNativeWin32]::SetCursorPos($currX, $currY) | Out-Null
    Start-Sleep -Milliseconds 15
  }

  [MikiNativeWin32]::SetCursorPos($ToX, $ToY) | Out-Null
  Start-Sleep -Milliseconds 50
  [MikiNativeWin32]::mouse_event(0x0004, 0, 0, 0, [UIntPtr]::Zero) # Left up
  Start-Sleep -Milliseconds 100
}

function Scroll-MikiMouse {
  param([string]$Direction = "down", [int]$Amount = 3)
  $clicks = if ($Amount -gt 0) { $Amount } else { 3 }
  $delta = if ($Direction -eq "up" -or $Direction -eq "left") { 120 * $clicks } else { -120 * $clicks }
  [MikiNativeWin32]::mouse_event(0x0800, 0, 0, [uint32]$delta, [UIntPtr]::Zero) # MOUSEEVENTF_WHEEL
  Start-Sleep -Milliseconds 100
}

function Invoke-MikiComputer {
  param([string]$PayloadJson)

  try {
    Initialize-MikiComputer
    $payload = $PayloadJson | ConvertFrom-Json
    $action = [string]$payload.action

    if ($action -eq "observe") {
      $maxElements = [int](Get-MikiProperty $payload "maxElements")
      if ($maxElements -le 0) { $maxElements = 80 }
      if ($maxElements -gt 300) { $maxElements = 300 }
      $query = [string](Get-MikiProperty $payload "query")
      $root = Find-MikiWindow $payload
      if ($null -eq $root) { throw "No target window could be resolved." }
      $target = Get-MikiElementInfo $root 0 "target" ([int64]$root.Current.NativeWindowHandle) ([string]$root.Current.Name)
      $elements = Get-MikiElementTree $root $maxElements $query 6
      return New-MikiResult $true $action ([ordered]@{
        activeWindow = Get-MikiActiveWindow
        targetWindow = $target
        topWindows = Get-MikiTopWindows 25
        elements = $elements
        elementCount = $elements.Count
      }) "Observed accessible UI state without mouse input." $null
    }

    if ($action -eq "focus") {
      $window = Find-MikiWindow $payload
      if ($null -eq $window) { throw "No target window could be resolved." }
      return New-MikiResult $true $action (Focus-MikiWindow $window) "Focused window without mouse input." $null
    }

    if ($action -eq "invoke") {
      $root = Find-MikiWindow $payload.window
      $element = Find-MikiElement $root $payload.locator
      if ($null -eq $element) { throw "No matching UI element was found." }
      $method = Invoke-MikiElement $element
      return New-MikiResult $true $action ([ordered]@{
        method = $method
        element = Get-MikiElementInfo $element 0 "invoked" ([int64]$root.Current.NativeWindowHandle) ([string]$root.Current.Name)
      }) "Invoked UI element through accessibility patterns." $null
    }

    if ($action -eq "set_text") {
      $root = Find-MikiWindow $payload.window
      $element = Find-MikiElement $root $payload.locator
      if ($null -eq $element) { throw "No matching text-capable UI element was found." }
      $method = Set-MikiText $element ([string]$payload.text)
      return New-MikiResult $true $action ([ordered]@{
        method = $method
        element = Get-MikiElementInfo $element 0 "set_text" ([int64]$root.Current.NativeWindowHandle) ([string]$root.Current.Name)
      }) "Set UI text without mouse input." $null
    }

    if ($action -eq "hotkey") {
      if ($payload.window) {
        $window = Find-MikiWindow $payload.window
        if ($null -ne $window) { Focus-MikiWindow $window | Out-Null }
      }
      Send-MikiKeys ([string]$payload.sendKeys)
      return New-MikiResult $true $action ([ordered]@{ sendKeys = [string]$payload.sendKeys }) "Sent keyboard shortcut without mouse input." $null
    }

    if ($action -eq "clipboard_set") {
      Set-Clipboard -Value ([string]$payload.text)
      return New-MikiResult $true $action ([ordered]@{ length = ([string]$payload.text).Length }) "Clipboard updated." $null
    }

    if ($action -eq "clipboard_get") {
      $value = Get-Clipboard -Raw
      return New-MikiResult $true $action ([ordered]@{ text = [string]$value }) "Clipboard read." $null
    }

    if ($action -eq "clipboard_clear") {
      Set-Clipboard -Value ""
      return New-MikiResult $true $action ([ordered]@{ length = 0 }) "Clipboard cleared." $null
    }

    if ($action -eq "screenshot") {
      Add-Type -AssemblyName System.Windows.Forms | Out-Null
      $screen = [System.Windows.Forms.Screen]::PrimaryScreen
      $bounds = $screen.Bounds
      $bitmap = New-Object System.Drawing.Bitmap $bounds.Width, $bounds.Height
      $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
      $graphics.CopyFromScreen($bounds.X, $bounds.Y, 0, 0, $bounds.Size)
      $graphics.Dispose()
      $tempPath = [System.IO.Path]::GetTempFileName() + ".png"
      $bitmap.Save($tempPath, [System.Drawing.Imaging.ImageFormat]::Png)
      $bitmap.Dispose()
      $base64 = [System.Convert]::ToBase64String([System.IO.File]::ReadAllBytes($tempPath))
      Remove-Item -LiteralPath $tempPath -Force -ErrorAction SilentlyContinue
      return New-MikiResult $true $action ([ordered]@{
        screenshot = $base64
        width = $bounds.Width
        height = $bounds.Height
        format = "png"
      }) "Captured screenshot without mouse input." $null
    }

    if ($action -eq "list_applications") {
      $apps = Get-StartApps | Sort-Object Name | ForEach-Object {
        [ordered]@{ id = [string]$_.AppID; name = [string]$_.Name; source = "windows-start-apps" }
      }
      return New-MikiResult $true $action ([ordered]@{ applications = @($apps); count = $apps.Count }) "Listed installed Start Menu applications." $null
    }

    if ($action -eq "list_processes") {
      $processes = Get-Process | Sort-Object CPU -Descending | Select-Object -First 100 | ForEach-Object {
        [ordered]@{
          pid = $_.Id
          name = $_.ProcessName
          cpu = [math]::Round($_.CPU, 1)
          memoryMB = [math]::Round($_.WorkingSet64 / 1MB, 1)
          startTime = if ($_.StartTime) { $_.StartTime.ToString("yyyy-MM-dd HH:mm:ss") } else { "" }
        }
      }
      return New-MikiResult $true $action ([ordered]@{ processes = @($processes); count = $processes.Count }) "Listed top processes." $null
    }

    if ($action -eq "get_system_info") {
      $os = Get-CimInstance Win32_OperatingSystem
      $computer = Get-CimInstance Win32_ComputerSystem
      return New-MikiResult $true $action ([ordered]@{
        os = [string]$os.Caption
        version = [string]$os.Version
        architecture = [string]$os.OSArchitecture
        totalMemoryGB = [math]::Round($computer.TotalPhysicalMemory / 1GB, 1)
        manufacturer = [string]$computer.Manufacturer
        model = [string]$computer.Model
        processors = [int]$computer.NumberOfProcessors
        logicalProcessors = [int]$computer.NumberOfLogicalProcessors
      }) "Retrieved system information." $null
    }

    if ($action -eq "list_displays") {
      Add-Type -AssemblyName System.Windows.Forms | Out-Null
      $displays = [System.Windows.Forms.Screen]::AllScreens | ForEach-Object {
        [ordered]@{
          deviceName = $_.DeviceName
          primary = $_.Primary
          bounds = "{0}x{1}+{2}+{3}" -f $_.Bounds.Width, $_.Bounds.Height, $_.Bounds.X, $_.Bounds.Y
          workingArea = "{0}x{1}+{2}+{3}" -f $_.WorkingArea.Width, $_.WorkingArea.Height, $_.WorkingArea.X, $_.WorkingArea.Y
        }
      }
      return New-MikiResult $true $action ([ordered]@{ displays = @($displays); count = $displays.Count }) "Listed display information." $null
    }

    if ($action -eq "list_windows") {
      $windows = @()
      try {
        Get-Process | Where-Object { $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle -ne "" } | ForEach-Object {
          $rect = [ordered]@{ left=0; top=0; width=0; height=0 }
          try {
            $handle = $_.MainWindowHandle
            $element = [System.Windows.Automation.AutomationElement]::FromHandle($handle)
            if ($null -ne $element) {
              $r = $element.Current.BoundingRectangle
              $rect.left = [int]$r.Left
              $rect.top = [int]$r.Top
              $rect.width = [int]$r.Width
              $rect.height = [int]$r.Height
            }
          } catch { Write-Verbose ("Window bounds unavailable: " + $_.Exception.Message) }
          $windows += [ordered]@{
            title = $_.MainWindowTitle
            processName = $_.ProcessName
            pid = $_.Id
            handle = [int64]$_.MainWindowHandle
            bounds = $rect
          }
        }
      } catch { Write-Verbose ("Window enumeration failed: " + $_.Exception.Message) }
      return New-MikiResult $true "list_windows" $windows "Found $($windows.Count) windows" $null
    }

    if ($action -eq "click_at") {
      $x = [int](Get-MikiProperty $payload "x")
      $y = [int](Get-MikiProperty $payload "y")
      $button = [string](Get-MikiProperty $payload "button")
      if (-not $button) { $button = "left" }
      $doubleClick = [bool](Get-MikiProperty $payload "doubleClick")
      Click-MikiAt $x $y $button $doubleClick
      return New-MikiResult $true $action ([ordered]@{ x = $x; y = $y; button = $button; doubleClick = $doubleClick }) "Clicked coordinates ($x, $y)." $null
    }

    if ($action -eq "move") {
      $x = [int](Get-MikiProperty $payload "x")
      $y = [int](Get-MikiProperty $payload "y")
      [MikiNativeWin32]::SetCursorPos($x, $y) | Out-Null
      Start-Sleep -Milliseconds 50
      return New-MikiResult $true $action ([ordered]@{ x = $x; y = $y }) "Moved pointer to ($x, $y)." $null
    }

    if ($action -eq "drag") {
      $fromX = [int](Get-MikiProperty $payload "fromX")
      $fromY = [int](Get-MikiProperty $payload "fromY")
      $toX = [int](Get-MikiProperty $payload "toX")
      $toY = [int](Get-MikiProperty $payload "toY")
      Drag-MikiMouse $fromX $fromY $toX $toY
      return New-MikiResult $true $action ([ordered]@{ fromX = $fromX; fromY = $fromY; toX = $toX; toY = $toY }) "Dragged mouse from ($fromX, $fromY) to ($toX, $toY)." $null
    }

    if ($action -eq "scroll") {
      $direction = [string](Get-MikiProperty $payload "direction")
      if (-not $direction) { $direction = "down" }
      $amount = [int](Get-MikiProperty $payload "amount")
      if ($amount -le 0) { $amount = 3 }
      Scroll-MikiMouse $direction $amount
      return New-MikiResult $true $action ([ordered]@{ direction = $direction; amount = $amount }) "Scrolled $direction by $amount." $null
    }

    if ($action -eq "terminate_app") {
      $targetPid = Get-MikiProperty $payload "pid"
      $processName = [string](Get-MikiProperty $payload "processName")
      $terminated = 0
      if ($targetPid) {
        Stop-Process -Id [int]$targetPid -Force -ErrorAction Stop
        $terminated = 1
      } elseif ($processName) {
        $procs = Get-Process -Name $processName -ErrorAction SilentlyContinue
        if ($procs) {
          $procs | Stop-Process -Force -ErrorAction Stop
          $terminated = $procs.Count
        }
      } else {
        throw "pid or processName is required to terminate application."
      }
      return New-MikiResult $true $action ([ordered]@{ pid = $targetPid; processName = $processName; terminatedCount = $terminated }) "Application terminated." $null
    }

    throw "Unsupported computer action: $action"
  } catch {
    return New-MikiResult $false ([string]$action) $null $null $_.Exception.Message
  }
}

$PayloadJson = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String($PayloadBase64))
$result = Invoke-MikiComputer -PayloadJson $PayloadJson
$result | ConvertTo-Json -Depth 16 -Compress
`;

function execFileText(
  command: string,
  args: string[],
  options: { timeout: number; maxBuffer: number; signal?: AbortSignal },
): Promise<ExecFileResult> {
  return new Promise((resolve, reject) => {
    execFile(
      command,
      args,
      {
        encoding: "utf8",
        timeout: options.timeout,
        maxBuffer: options.maxBuffer,
        windowsHide: true,
        ...(options.signal ? { signal: options.signal } : {}),
      },
      (error, stdout, stderr) => {
        if (error) {
          reject(error);
          return;
        }
        resolve({
          stdout: String(stdout || ""),
          stderr: String(stderr || ""),
        });
      },
    );
  });
}

export function linuxX11UnavailableReason(
  env: NodeJS.ProcessEnv = process.env,
): string | null {
  if (!env.DISPLAY?.trim()) {
    return env.WAYLAND_DISPLAY?.trim()
      ? "No X11/XWayland display is available. Coordinate input and X11 screenshots are disabled; semantic application control can still work when the AT-SPI accessibility bus is available."
      : "No Linux desktop display is available. GUI actions require an active desktop session; process and system-information actions can still work headlessly.";
  }
  return null;
}

function execFileBuffer(
  command: string,
  args: string[],
  options: { timeout: number; maxBuffer: number },
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    execFile(
      command,
      args,
      {
        encoding: "buffer",
        timeout: options.timeout,
        maxBuffer: options.maxBuffer,
        windowsHide: true,
      },
      (error, stdout) => {
        if (error) reject(error);
        else resolve(Buffer.isBuffer(stdout) ? stdout : Buffer.from(stdout));
      },
    );
  });
}

function setClipboardWithXclip(text: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn("xclip", ["-selection", "clipboard", "-in"], {
      shell: false,
      stdio: ["pipe", "ignore", "ignore"],
      windowsHide: true,
    });
    let settled = false;
    let startupTimer: NodeJS.Timeout | undefined;
    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      if (startupTimer) clearTimeout(startupTimer);
      child.unref();
      if (error) reject(error);
      else resolve();
    };
    child.once("error", (error) => finish(error));
    child.once("close", (code) => {
      if (code === 0) finish();
      else finish(new Error(`xclip exited with status ${code}.`));
    });
    child.stdin.end(text, "utf8", () => {
      startupTimer = setTimeout(() => finish(), 150);
      startupTimer.unref();
    });
  });
}

function parseXdotoolGeometry(output: string): Record<string, number> {
  const values: Record<string, number> = {};
  for (const line of output.split(/\r?\n/)) {
    const match = /^(X|Y|WIDTH|HEIGHT)=(-?\d+)$/.exec(line.trim());
    if (match) values[match[1]!.toLowerCase()] = Number(match[2]);
  }
  return values;
}

export function normalizeHotkeyForXdotool(keys: unknown): string {
  const parts = (Array.isArray(keys) ? keys : String(keys ?? "").split("+"))
    .map((part) => String(part).trim())
    .filter(Boolean);
  if (!parts.length) throw new Error("A keyboard shortcut is required.");
  const aliases: Record<string, string> = {
    ctrl: "ctrl",
    control: "ctrl",
    shift: "shift",
    alt: "alt",
    meta: "super",
    cmd: "super",
    win: "super",
    enter: "Return",
    esc: "Escape",
    space: "space",
    del: "Delete",
    backspace: "BackSpace",
    tab: "Tab",
  };
  const normalized = parts.map((part) => {
    const value = aliases[part.toLowerCase()] || part;
    if (!/^[A-Za-z0-9_]+$/.test(value)) {
      throw new Error(`Unsupported X11 shortcut key '${part}'.`);
    }
    return value;
  });
  return normalized.join("+");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function asString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function asNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value)
    ? value
    : undefined;
}

function sanitizeMaxElements(value: unknown): number {
  const numeric = asNumber(value);
  if (numeric == null) return 80;
  return Math.max(1, Math.min(300, Math.floor(numeric)));
}

function normalizeLaunchArgs(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is string => typeof item === "string")
    .map((item) => item.trim())
    .filter(Boolean);
}

function getWindowTarget(args: Record<string, unknown>): ComputerWindowTarget {
  const target: ComputerWindowTarget = {};
  const windowHandle = asNumber(args["window_handle"] ?? args["windowHandle"]);
  if (windowHandle != null) target.windowHandle = Math.floor(windowHandle);
  const windowTitle = asString(args["window_title"] ?? args["windowTitle"]);
  if (windowTitle) target.windowTitle = windowTitle;
  const processName = asString(args["process_name"] ?? args["processName"]);
  if (processName) target.processName = processName;
  return target;
}

function normalizeControlType(value: unknown): string | undefined {
  const controlType = asString(value);
  if (!controlType) return undefined;
  return controlType.replace(/^ControlType\./i, "");
}

/** Escape literal text for Windows SendKeys ( + ^ % ~ ( ) { } [ ] are control characters). */
export function escapeTextForSendKeys(text: string): string {
  let out = "";
  for (const ch of text) {
    if (ch === "\r") continue;
    if (ch === "\n") out += "{ENTER}";
    else if (ch === "\t") out += "{TAB}";
    else if ("+^%~(){}[]".includes(ch)) out += `{${ch}}`;
    else out += ch;
  }
  return out;
}

/** Win32 pointer coordinates are signed 16-bit; reject anything that cannot be a real screen position. */
export function requireScreenCoordinate(value: unknown, label: string): number {
  const n = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : NaN;
  if (!Number.isFinite(n)) throw new Error(`${label} must be a finite number.`);
  const rounded = Math.round(n);
  if (rounded < -32768 || rounded > 32767) throw new Error(`${label}=${rounded} is outside any possible screen coordinate range.`);
  return rounded;
}

export const COMPUTER_WAIT_MAX_MS = 30_000;
export const COMPUTER_TYPE_MAX_CHARS = 4_000;

export function normalizeHotkeyForSendKeys(keys: unknown): string {
  const rawParts = Array.isArray(keys)
    ? keys
    : typeof keys === "string"
      ? keys.split("+")
      : [];
  const parts = rawParts
    .filter((part): part is string => typeof part === "string")
    .map((part) => part.trim())
    .filter(Boolean);

  if (parts.length === 0) {
    throw new Error("keys must be a string like 'Ctrl+S' or an array of keys.");
  }

  let modifiers = "";
  let primary = "";
  for (const part of parts) {
    const normalized = part.toLowerCase();
    if (normalized === "ctrl" || normalized === "control") {
      modifiers += "^";
      continue;
    }
    if (normalized === "alt" || normalized === "option") {
      modifiers += "%";
      continue;
    }
    if (normalized === "shift") {
      modifiers += "+";
      continue;
    }
    if (
      normalized === "win" ||
      normalized === "windows" ||
      normalized === "meta"
    ) {
      throw new Error(
        "Windows/meta key shortcuts are not supported by this mouse-free keyboard backend.",
      );
    }
    primary = part;
  }

  if (!primary) {
    throw new Error("A non-modifier key is required.");
  }

  const keyMap: Record<string, string> = {
    enter: "{ENTER}",
    return: "{ENTER}",
    tab: "{TAB}",
    escape: "{ESC}",
    esc: "{ESC}",
    backspace: "{BACKSPACE}",
    delete: "{DELETE}",
    del: "{DELETE}",
    insert: "{INSERT}",
    home: "{HOME}",
    end: "{END}",
    pageup: "{PGUP}",
    pagedown: "{PGDN}",
    pgup: "{PGUP}",
    pgdn: "{PGDN}",
    up: "{UP}",
    down: "{DOWN}",
    left: "{LEFT}",
    right: "{RIGHT}",
    space: " ",
  };

  const lowerPrimary = primary.toLowerCase();
  const functionMatch = /^f([1-9]|1[0-9]|2[0-4])$/i.exec(primary);
  const sendKey =
    keyMap[lowerPrimary] ||
    (functionMatch
      ? `{${primary.toUpperCase()}}`
      : primary.length === 1
        ? primary
        : `{${primary.toUpperCase()}}`);

  return `${modifiers}${sendKey}`;
}

export interface InstalledComputerApplication {
  id: string;
  name: string;
  source: string;
  command?: string;
  args?: string[];
  path?: string;
}

/** Parse the safe argv subset of a freedesktop .desktop Exec field; never invoke a shell. */
export function parseDesktopApplication(contents: string, desktopPath: string): InstalledComputerApplication | null {
  const lines = contents.split(/\r?\n/);
  let inEntry = false;
  let type = "Application";
  let name = "";
  let exec = "";
  let hidden = false;
  let noDisplay = false;
  for (const raw of lines) {
    const line = raw.trim();
    if (line.startsWith("[") && line.endsWith("]")) {
      inEntry = line === "[Desktop Entry]";
      continue;
    }
    if (!inEntry || !line || line.startsWith("#")) continue;
    const index = line.indexOf("=");
    if (index < 1) continue;
    const key = line.slice(0, index);
    const value = line.slice(index + 1);
    if (key === "Type") type = value;
    else if (key === "Name") name = value;
    else if (key === "Exec") exec = value;
    else if (key === "Hidden") hidden = value.toLowerCase() === "true";
    else if (key === "NoDisplay") noDisplay = value.toLowerCase() === "true";
  }
  if (type !== "Application" || !name || hidden || noDisplay || !exec) return null;
  const tokens = exec.match(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[^\s]+/g) || [];
  const argv = tokens.map((token) => {
    const unquoted = token.replace(/^(?:"([\s\S]*)"|'([\s\S]*)')$/, (_m, a, b) => a ?? b);
    return unquoted.replace(/%[fFuUdiDnNickvm]/g, "");
  }).filter((token) => token.length > 0);
  if (!argv.length) return null;
  return {
    id: path.basename(desktopPath, ".desktop"),
    name,
    source: "freedesktop-desktop-entry",
    command: argv[0],
    args: argv.slice(1),
    path: desktopPath,
  };
}

function findMacApplications(): InstalledComputerApplication[] {
  const home = os.homedir();
  const roots = ["/Applications", "/System/Applications", path.join(home, "Applications")];
  const found: InstalledComputerApplication[] = [];
  const visited = new Set<string>();
  const walk = (directory: string, depth: number) => {
    if (depth > 3 || !fs.existsSync(directory)) return;
    let entries: fs.Dirent[];
    try { entries = fs.readdirSync(directory, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const candidate = path.join(directory, entry.name);
      if (entry.name.endsWith(".app")) {
        if (visited.has(candidate)) continue;
        visited.add(candidate);
        found.push({ id: candidate, name: entry.name.slice(0, -4), source: "macos-app-bundle", path: candidate });
      } else if (!entry.name.startsWith(".")) walk(candidate, depth + 1);
    }
  };
  roots.forEach((directory) => walk(directory, 0));
  return found.sort((a, b) => a.name.localeCompare(b.name));
}

export class ComputerAgent {
  private readonly timeoutMs: number;
  private elementCache = new Map<string, ComputerElementLocator>();
  private elementSequence = 0;
  private static scriptPath: string | null = null;

  constructor(timeoutMs: number = 30_000) {
    this.timeoutMs = timeoutMs;
  }

  private formatResult(result: ComputerPowerShellResult): string {
    return JSON.stringify(result, null, 2);
  }

  private formatError(action: string, error: unknown): string {
    return this.formatResult({
      ok: false,
      action,
      error: getErrorMessage(error),
    });
  }

  private async ensureLinuxX11(signal?: AbortSignal): Promise<{ width: number; height: number }> {
    const unavailable = linuxX11UnavailableReason();
    if (unavailable) throw new Error(unavailable);
    try {
      const { stdout } = await execFileText("xdotool", ["getdisplaygeometry"], {
        timeout: 10_000,
        maxBuffer: 64 * 1024,
        signal,
      });
      const [width, height] = stdout.trim().split(/\s+/).map(Number);
      if (!Number.isFinite(width) || !Number.isFinite(height)) {
        throw new Error("xdotool returned invalid display dimensions.");
      }
      return { width, height };
    } catch (error) {
      if (signal?.aborted) throw error;
      throw new Error(
        `X11 display is unavailable to the Linux computer-use backend. Ensure xdotool is installed and DISPLAY names an accessible X11/XWayland server. ${getErrorMessage(error)}`,
      );
    }
  }

  private async runXdotool(args: string[], signal?: AbortSignal): Promise<string> {
    const { stdout } = await execFileText("xdotool", args, {
      timeout: this.timeoutMs,
      maxBuffer: 2 * 1024 * 1024,
      signal,
    });
    return stdout.trim();
  }

  private async linuxWindowInfo(id: string, signal?: AbortSignal): Promise<Record<string, unknown>> {
    let title = "";
    let pid: number | undefined;
    let geometry: Record<string, number> = {};
    try {
      title = await this.runXdotool(["getwindowname", id], signal);
    } catch (error) {
      if (signal?.aborted) throw error;
      /* stale window */
    }
    try {
      const rawPid = await this.runXdotool(["getwindowpid", id], signal);
      if (/^\d+$/.test(rawPid)) pid = Number(rawPid);
    } catch (error) {
      if (signal?.aborted) throw error;
      /* not all X11 clients expose a PID */
    }
    try {
      geometry = parseXdotoolGeometry(
        await this.runXdotool(["getwindowgeometry", "--shell", id], signal),
      );
    } catch (error) {
      if (signal?.aborted) throw error;
      /* window may close while enumerating */
    }
    let processName = "";
    if (pid) {
      try {
        processName = (
          await execFileText("ps", ["-p", String(pid), "-o", "comm="], {
            timeout: 5_000,
            maxBuffer: 64 * 1024,
            signal,
          })
        ).stdout.trim();
      } catch (error) {
        if (signal?.aborted) throw error;
        /* process exited during lookup */
      }
    }
    const handle = Number(id);
    return {
      name: title,
      title,
      processName,
      pid,
      windowHandle: Number.isFinite(handle) ? handle : undefined,
      bounds: {
        left: geometry.x || 0,
        top: geometry.y || 0,
        width: geometry.width || 0,
        height: geometry.height || 0,
      },
      rect: {
        x: geometry.x || 0,
        y: geometry.y || 0,
        width: geometry.width || 0,
        height: geometry.height || 0,
      },
    };
  }

  private async linuxWindows(signal?: AbortSignal): Promise<Record<string, unknown>[]> {
    let output: string;
    try {
      output = await this.runXdotool(["search", "--onlyvisible", "--name", ""], signal);
    } catch (error) {
      if (signal?.aborted) throw error;
      return [];
    }
    const ids = output
      .split(/\r?\n/)
      .map((id) => id.trim())
      .filter((id) => /^\d+$/.test(id));
    const windows = await Promise.all(
      ids.slice(0, 100).map((id) => this.linuxWindowInfo(id, signal)),
    );
    return windows.filter((window) => window.name || window.processName);
  }

  private async findLinuxWindow(
    target: ComputerWindowTarget,
    signal?: AbortSignal,
  ): Promise<Record<string, unknown> | null> {
    const windows = await this.linuxWindows(signal);
    if (target.windowHandle != null) {
      return (
        windows.find(
          (window) => window.windowHandle === target.windowHandle,
        ) || {
          windowHandle: target.windowHandle,
        }
      );
    }
    const title = target.windowTitle?.toLocaleLowerCase();
    const processName = target.processName?.toLocaleLowerCase();
    const match = windows.find(
      (window) =>
        (!title ||
          String(window.title || "")
            .toLocaleLowerCase()
            .includes(title)) &&
        (!processName ||
          String(window.processName || "")
            .toLocaleLowerCase()
            .includes(processName)),
    );
    if (title || processName) return match || null;
    try {
      const activeId = await this.runXdotool(["getactivewindow"], signal);
      return (
        windows.find((window) => String(window.windowHandle) === activeId) ||
        this.linuxWindowInfo(activeId, signal)
      );
    } catch (error) {
      if (signal?.aborted) throw error;
      return null;
    }
  }

  private async runAtSpi<T>(action: string, payload: Record<string, unknown>, signal?: AbortSignal): Promise<ComputerPowerShellResult<T>> {
    const sourcePath = fileURLToPath(new URL("./atspi_bridge.py", import.meta.url));
    const packagedPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../src/plugins/computer-use/atspi_bridge.py");
    const scriptPath = fs.existsSync(sourcePath) ? sourcePath : packagedPath;
    if (!fs.existsSync(scriptPath)) throw new Error("The Miki AT-SPI helper is missing from this installation.");
    const encoded = Buffer.from(JSON.stringify({ action, ...payload }), "utf8").toString("base64");
    const python = readMikiEnv("MIKI_PYTHON") || "python3";
    const { stdout, stderr } = await execFileText(python, [scriptPath, encoded], {
      timeout: this.timeoutMs, maxBuffer: 6 * 1024 * 1024, signal,
    });
    const output = stdout.trim();
    if (!output) throw new Error(stderr.trim() || "AT-SPI helper returned no output.");
    const parsed = JSON.parse(output) as ComputerPowerShellResult<T>;
    if (parsed.ok === false) throw new Error(parsed.error || "AT-SPI operation failed.");
    return parsed;
  }

  private async runLinux<T>(
    action: string,
    payload: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<ComputerPowerShellResult<T>> {
    const x11Actions = new Set([
      "hotkey", "clipboard_set", "clipboard_get", "clipboard_clear",
      "screenshot", "list_displays", "click_at", "drag", "scroll", "move", "type",
    ]);
    let screen: { width: number; height: number } | undefined;
    if (x11Actions.has(action)) screen = await this.ensureLinuxX11(signal);
    if (["observe", "focus", "invoke", "set_text", "list_windows"].includes(action)) {
      try {
        return await this.runAtSpi<T>(action, payload, signal);
      } catch (error) {
        if (signal?.aborted) throw error;
        if (action === "invoke" || action === "set_text") {
          throw new Error(`AT-SPI semantic control is unavailable for '${action}'. Install python3-pyatspi and at-spi2-core. ${getErrorMessage(error)}`);
        }
        // Preserve window metadata/focus on systems that have not installed AT-SPI.
      }
    }

    if (action === "list_processes") {
      const { stdout } = await execFileText(
        "ps",
        ["-eo", "pid=,comm=,%cpu=,rss=", "--sort=-%cpu"],
        {
          timeout: 10_000,
          maxBuffer: 1024 * 1024,
        },
      );
      const processes = stdout
        .split(/\r?\n/)
        .map((line) => {
          const match = /^\s*(\d+)\s+(\S+)\s+([\d.]+)\s+(\d+)/.exec(line);
          if (!match) return null;
          const pid = Number(match[1]);
          let startTime = "";
          try {
            startTime = fs
              .statSync(`/proc/${pid}`)
              .birthtime.toISOString()
              .replace("T", " ")
              .slice(0, 19);
          } catch {
            /* proc entry unavailable */
          }
          return {
            pid,
            name: match[2],
            cpu: Number(match[3]),
            memoryMB: Math.round(Number(match[4]) / 102.4) / 10,
            startTime,
          };
        })
        .filter((item): item is NonNullable<typeof item> => item !== null)
        .slice(0, 100);
      return {
        ok: true,
        action,
        data: { processes, count: processes.length },
      } as ComputerPowerShellResult<T>;
    }
    if (action === "get_system_info") {
      return {
        ok: true,
        action,
        data: {
          os: `${os.type()} ${os.release()}`,
          version: os.version(),
          architecture: os.arch(),
          totalMemoryGB: Math.round(os.totalmem() / 107374182.4) / 10,
          processors: os.cpus().length,
          logicalProcessors: os.cpus().length,
          processorModel: os.cpus()[0]?.model || "",
        },
      } as ComputerPowerShellResult<T>;
    }
    if (action === "terminate_app") {
      const pid = asNumber(payload["pid"]);
      const processName = asString(payload["processName"]);
      if (pid == null && !processName)
        throw new Error(
          "pid or processName is required to terminate an application.",
        );
      let pids: number[] = [];
      if (pid != null) pids = [Math.floor(pid)];
      else {
        const { stdout } = await execFileText("pgrep", ["-x", processName!], {
          timeout: 10_000,
          maxBuffer: 64 * 1024,
        });
        pids = stdout
          .split(/\s+/)
          .map(Number)
          .filter((value) => Number.isInteger(value) && value > 1);
      }
      for (const targetPid of pids) {
        if (targetPid <= 1 || targetPid === process.pid)
          throw new Error(
            "Refusing to terminate PID 1 or the current Miki process.",
          );
        process.kill(targetPid, "SIGTERM");
      }
      return {
        ok: true,
        action,
        data: { pid, processName, terminatedCount: pids.length },
      } as ComputerPowerShellResult<T>;
    }

    if (action === "list_windows") {
      return {
        ok: true,
        action,
        data: await this.linuxWindows(signal),
      } as ComputerPowerShellResult<T>;
    }
    if (action === "observe") {
      const options = payload as ComputerObserveOptions;
      const windows = await this.linuxWindows(signal);
      const activeWindow = await this.findLinuxWindow({}, signal);
      const matched = options.activeOnly && activeWindow ? [activeWindow] : windows;
      const selected = await this.findLinuxWindow(options, signal);
      const filtered = options.query ? matched.filter((window) => JSON.stringify(window).toLowerCase().includes(options.query!.toLowerCase())) : matched;
      const elements = filtered.slice(0, options.maxElements || 80).map((window, index) => ({
        name: window.title, controlType: "Window", processName: window.processName,
        processId: window.pid, windowHandle: window.windowHandle, windowTitle: window.title,
        rect: window.rect, depth: 0, path: `window.${index}`, accessible: false,
      }));
      return {
        ok: true, action,
        data: { activeWindow, targetWindow: selected, topWindows: filtered.slice(0, 25), elements, elementCount: elements.length },
        message: "AT-SPI is not available; returned window metadata only. Install python3-pyatspi and at-spi2-core for semantic desktop control.",
      } as ComputerPowerShellResult<T>;
    }
    if (action === "focus") {
      const window = await this.findLinuxWindow(
        payload as ComputerWindowTarget,
      );
      if (!window?.windowHandle)
        throw new Error(
          "No matching X11 window was found. Use computer_list_windows to inspect titles.",
        );
      await this.runXdotool([
        "windowactivate",
        "--sync",
        String(window.windowHandle),
      ]);
      return {
        ok: true,
        action,
        data: window,
        message: "Activated X11 window.",
      } as ComputerPowerShellResult<T>;
    }
    if (action === "hotkey") {
      const windowTarget = payload["window"];
      if (isRecord(windowTarget)) {
        const window = await this.findLinuxWindow(
          windowTarget as ComputerWindowTarget,
        );
        if (window?.windowHandle)
          await this.runXdotool([
            "windowactivate",
            "--sync",
            String(window.windowHandle),
          ]);
      }
      const keys = normalizeHotkeyForXdotool(
        payload["keys"] ?? payload["sendKeys"],
      );
      await this.runXdotool(["key", "--clearmodifiers", keys]);
      return {
        ok: true,
        action,
        data: { keys },
        message: "Sent X11 keyboard shortcut.",
      } as ComputerPowerShellResult<T>;
    }
    if (action === "clipboard_set") {
      try {
        await setClipboardWithXclip(String(payload["text"] ?? ""));
      } catch (error) {
        throw new Error(
          `Could not set the X11 clipboard. Ensure xclip is installed and the X server permits clipboard access. ${getErrorMessage(error)}`,
        );
      }
      return {
        ok: true,
        action,
        data: { length: String(payload["text"] ?? "").length },
        message: "Clipboard updated.",
      } as ComputerPowerShellResult<T>;
    }
    if (action === "clipboard_get") {
      try {
        const { stdout } = await execFileText(
          "xclip",
          ["-selection", "clipboard", "-out"],
          { timeout: 10_000, maxBuffer: 2 * 1024 * 1024 },
        );
        return {
          ok: true,
          action,
          data: { text: stdout },
          message: "Clipboard read.",
        } as ComputerPowerShellResult<T>;
      } catch (error) {
        throw new Error(
          `Could not read the X11 clipboard. Ensure xclip is installed and the X server permits clipboard access. ${getErrorMessage(error)}`,
        );
      }
    }
    if (action === "clipboard_clear") {
      try {
        await setClipboardWithXclip("");
      } catch (error) {
        throw new Error(
          `Could not clear the X11 clipboard. Ensure xclip is installed and the X server permits clipboard access. ${getErrorMessage(error)}`,
        );
      }
      return {
        ok: true,
        action,
        data: { length: 0 },
        message: "Clipboard cleared.",
      } as ComputerPowerShellResult<T>;
    }
    if (action === "screenshot") {
      try {
        let png: Buffer | undefined;
        try {
          png = await execFileBuffer("import", ["-window", "root", "png:-"], {
            timeout: this.timeoutMs,
            maxBuffer: 32 * 1024 * 1024,
          });
        } catch {
          // Fall back to ffmpeg, which is also commonly available in Linux runtimes.
        }
        if (
          !png ||
          png.length < 8 ||
          png.subarray(0, 4).toString("hex") !== "89504e47"
        ) {
          const display = process.env.DISPLAY?.trim();
          if (!display) throw new Error("DISPLAY is unset.");
          const x11Display = /:\d+(?:\.\d+)?$/.test(display)
            ? display
            : `${display}.0`;
          png = await execFileBuffer(
            "ffmpeg",
            [
              "-hide_banner",
              "-loglevel",
              "error",
              "-f",
              "x11grab",
              "-framerate",
              "1",
              "-video_size",
              `${screen!.width}x${screen!.height}`,
              "-i",
              x11Display,
              "-frames:v",
              "1",
              "-f",
              "image2pipe",
              "-vcodec",
              "png",
              "pipe:1",
            ],
            { timeout: this.timeoutMs, maxBuffer: 32 * 1024 * 1024 },
          );
        }
        if (
          png.length < 8 ||
          png[0] !== 137 ||
          png[1] !== 80 ||
          png[2] !== 78 ||
          png[3] !== 71
        )
          throw new Error("ImageMagick import did not return PNG data.");
        return {
          ok: true,
          action,
          data: {
            screenshot: png.toString("base64"),
            width: screen!.width,
            height: screen!.height,
            format: "png",
          },
          message: "Captured X11 screenshot.",
        } as ComputerPowerShellResult<T>;
      } catch (error) {
        throw new Error(
          `Linux screenshots require ImageMagick import or ffmpeg and an accessible X11 display. ${getErrorMessage(error)}`,
        );
      }
    }
    if (action === "list_displays") {
      try {
        const { stdout } = await execFileText("xrandr", ["--query"], {
          timeout: 10_000,
          maxBuffer: 1024 * 1024,
        });
        const displays = stdout
          .split(/\r?\n/)
          .filter((line) => / connected(?: primary)?(?: |$)/.test(line))
          .map((line) => {
            const match =
              /^(\S+) connected( primary)?(?: (\d+x\d+\+-?\d+\+-?\d+))?/.exec(
                line,
              );
            return match
              ? {
                  deviceName: match[1],
                  primary: Boolean(match[2]),
                  bounds: match[3] || "unknown",
                }
              : null;
          })
          .filter((item): item is NonNullable<typeof item> => item !== null);
        if (displays.length === 0) {
          displays.push({
            deviceName: "X11 screen",
            primary: true,
            bounds: `${screen!.width}x${screen!.height}+0+0`,
          });
        }
        return {
          ok: true,
          action,
          data: { displays, count: displays.length },
        } as ComputerPowerShellResult<T>;
      } catch {
        return {
          ok: true,
          action,
          data: {
            displays: [
              {
                deviceName: "X11 screen",
                primary: true,
                bounds: `${screen!.width}x${screen!.height}+0+0`,
              },
            ],
            count: 1,
          },
          message:
            "Reported the active X11 screen; xrandr was unavailable for per-monitor details.",
        } as ComputerPowerShellResult<T>;
      }
    }
    if (action === "click_at") {
      const x = asNumber(payload["x"]);
      const y = asNumber(payload["y"]);
      if (x == null || y == null)
        throw new Error("x and y coordinates are required.");
      const button = asString(payload["button"]) || "left";
      const buttonNumber = (
        { left: "1", middle: "2", right: "3" } as Record<string, string>
      )[button];
      if (!buttonNumber)
        throw new Error("button must be left, middle, or right.");
      const clickArgs = [
        "click",
        ...(payload["doubleClick"] ? ["--repeat", "2", "--delay", "80"] : []),
        buttonNumber,
      ];
      await this.runXdotool([
        "mousemove",
        "--sync",
        String(Math.round(x)),
        String(Math.round(y)),
        ...clickArgs,
      ]);
      return {
        ok: true,
        action,
        data: {
          x: Math.round(x),
          y: Math.round(y),
          button,
          doubleClick: Boolean(payload["doubleClick"]),
        },
        message: "Clicked X11 coordinates.",
      } as ComputerPowerShellResult<T>;
    }
    if (action === "move") {
      const x = asNumber(payload["x"]);
      const y = asNumber(payload["y"]);
      if (x == null || y == null) throw new Error("x and y coordinates are required.");
      await this.runXdotool(["mousemove", "--sync", String(Math.round(x)), String(Math.round(y))]);
      return {
        ok: true,
        action,
        data: { x: Math.round(x), y: Math.round(y) },
        message: "Moved the X11 pointer.",
      } as ComputerPowerShellResult<T>;
    }
    if (action === "type") {
      const windowTarget = payload["window"];
      if (isRecord(windowTarget)) {
        const window = await this.findLinuxWindow(windowTarget as ComputerWindowTarget);
        if (window?.windowHandle) await this.runXdotool(["windowactivate", "--sync", String(window.windowHandle)]);
      }
      const text = String(payload["text"] ?? "");
      await this.runXdotool(["type", "--clearmodifiers", "--delay", "12", "--", text]);
      return {
        ok: true,
        action,
        data: { length: text.length },
        message: "Typed text into the focused X11 window.",
      } as ComputerPowerShellResult<T>;
    }
    if (action === "drag") {
      const values = ["fromX", "fromY", "toX", "toY"].map((key) =>
        asNumber(payload[key]),
      );
      if (values.some((value) => value == null))
        throw new Error("fromX, fromY, toX, and toY are required for drag.");
      const [fromX, fromY, toX, toY] = values as number[];
      const dragArgs = [
        "mousemove",
        "--sync",
        String(Math.round(fromX)),
        String(Math.round(fromY)),
        "mousedown",
        "1",
        "sleep",
        "0.1",
      ];
      const steps = 15;
      for (let step = 1; step <= steps; step += 1) {
        dragArgs.push(
          "mousemove",
          "--sync",
          String(Math.round(fromX + ((toX - fromX) * step) / steps)),
          String(Math.round(fromY + ((toY - fromY) * step) / steps)),
          "sleep",
          "0.015",
        );
      }
      dragArgs.push("mouseup", "1");
      await this.runXdotool(dragArgs);
      return {
        ok: true,
        action,
        data: { fromX, fromY, toX, toY },
        message: "Dragged across X11 coordinates.",
      } as ComputerPowerShellResult<T>;
    }
    if (action === "scroll") {
      const direction = asString(payload["direction"]) || "down";
      const button = (
        { up: "4", down: "5", left: "6", right: "7" } as Record<string, string>
      )[direction];
      if (!button)
        throw new Error("direction must be up, down, left, or right.");
      const amount = Math.max(
        1,
        Math.min(100, Math.floor(asNumber(payload["amount"]) || 3)),
      );
      await this.runXdotool([
        "click",
        "--repeat",
        String(amount),
        "--delay",
        "25",
        button,
      ]);
      return {
        ok: true,
        action,
        data: { direction, amount },
        message: "Scrolled using X11 wheel events.",
      } as ComputerPowerShellResult<T>;
    }
    throw new Error(`Unsupported Linux computer action: ${action}`);
  }

  private async runMacAccessibility<T>(action: string, payload: Record<string, unknown>, signal?: AbortSignal): Promise<ComputerPowerShellResult<T>> {
    if (action === "screenshot") {
      const screenshotPath = path.join(os.tmpdir(), `miki-screen-${process.pid}-${crypto.randomUUID()}.png`);
      try {
        await execFileText("screencapture", ["-x", screenshotPath], { timeout: this.timeoutMs, maxBuffer: 64 * 1024, signal });
        const png = fs.readFileSync(screenshotPath);
        if (png.length < 24 || png.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a") throw new Error("macOS screencapture did not return a valid PNG image.");
        const width = png.readUInt32BE(16);
        const height = png.readUInt32BE(20);
        return { ok: true, action, data: { screenshot: png.toString("base64"), width, height, format: "png" }, message: "Captured the macOS desktop using screencapture." } as ComputerPowerShellResult<T>;
      } finally { try { fs.unlinkSync(screenshotPath); } catch { /* temporary file already removed */ } }
    }
    if (action === "clipboard_get") {
      const { stdout } = await execFileText("pbpaste", [], { timeout: this.timeoutMs, maxBuffer: 1024 * 1024, signal });
      return { ok: true, action, data: { text: stdout }, message: "Read the macOS clipboard." } as ComputerPowerShellResult<T>;
    }
    if (action === "clipboard_set" || action === "clipboard_clear") {
      const text = action === "clipboard_clear" ? "" : String(payload.text ?? "");
      await new Promise<void>((resolve, reject) => {
        const child = spawn("pbcopy", [], { stdio: ["pipe", "ignore", "pipe"] });
        let stderr = "";
        child.stderr?.on("data", (chunk: Buffer) => { stderr += chunk.toString("utf8"); });
        child.once("error", reject);
        child.once("close", (code) => code === 0 ? resolve() : reject(new Error(stderr.trim() || `pbcopy exited with code ${code}.`)));
        child.stdin?.end(text);
        signal?.addEventListener("abort", () => { child.kill(); reject(signal.reason instanceof Error ? signal.reason : new Error("Clipboard operation cancelled.")); }, { once: true });
      });
      return { ok: true, action, data: { length: text.length }, message: action === "clipboard_clear" ? "Cleared the macOS clipboard." : "Updated the macOS clipboard." } as ComputerPowerShellResult<T>;
    }
    if (action === "list_processes") {
      const { stdout } = await execFileText("ps", ["-axo", "pid=,comm=,%cpu=,rss="], { timeout: this.timeoutMs, maxBuffer: 2 * 1024 * 1024, signal });
      const processes = stdout.split(/\r?\n/).map((line) => {
        const match = /^\s*(\d+)\s+(\S+)\s+([\d.]+)\s+(\d+)/.exec(line);
        return match ? { pid: Number(match[1]), name: match[2], cpu: Number(match[3]), memoryMB: Math.round(Number(match[4]) / 102.4) / 10 } : null;
      }).filter((item): item is NonNullable<typeof item> => item !== null).slice(0, 100);
      return { ok: true, action, data: { processes, count: processes.length }, message: "Listed macOS processes." } as ComputerPowerShellResult<T>;
    }
    if (action === "get_system_info") {
      const [name, version, architecture, memory] = await Promise.all([
        execFileText("sw_vers", ["-productName"], { timeout: 5_000, maxBuffer: 4_096, signal }),
        execFileText("sw_vers", ["-productVersion"], { timeout: 5_000, maxBuffer: 4_096, signal }),
        execFileText("uname", ["-m"], { timeout: 5_000, maxBuffer: 4_096, signal }),
        execFileText("sysctl", ["-n", "hw.memsize"], { timeout: 5_000, maxBuffer: 4_096, signal }),
      ]);
      return { ok: true, action, data: { os: name.stdout.trim(), version: version.stdout.trim(), architecture: architecture.stdout.trim(), totalMemoryGB: Math.round(Number(memory.stdout.trim()) / 1024 ** 3 * 10) / 10 }, message: "Retrieved macOS system information." } as ComputerPowerShellResult<T>;
    }
    const script = String.raw`function run(argv) {
      ObjC.import('Foundation');
      function safe(fn, fallback) { try { return fn(); } catch (_) { return fallback; } }
      function val(obj, key, fallback) { return safe(function(){ var x=obj[key](); return x===undefined||x===null ? fallback : x; }, fallback); }
      function children(obj) { return safe(function(){ return obj.uiElements(); }, []); }
      function describe(el, p, depth, processName) {
        var pos=val(el,'position',null), size=val(el,'size',null);
        return { name:String(val(el,'name','')||''), controlType:String(val(el,'role','')||''),
          value:String(val(el,'value','')||'').slice(0,2000), path:p, processName:processName,
          enabled:Boolean(val(el,'enabled',true)), depth:depth,
          rect:{x:pos?Number(pos[0]):0,y:pos?Number(pos[1]):0,width:size?Number(size[0]):0,height:size?Number(size[1]):0} };
      }
      var input=JSON.parse(ObjC.unwrap($.NSString.alloc.initWithDataEncoding($.NSData.alloc.initWithBase64EncodedStringOptions(argv[0],0), $.NSUTF8StringEncoding)));
      var action=input.action, se=Application('System Events');
      var processes=safe(function(){return se.processes.whose({visible:true})();},[]);
      var windows=[];
      processes.forEach(function(proc, pi) {
        var pname=String(val(proc,'name','')||''), wins=safe(function(){return proc.windows();},[]);
        wins.forEach(function(win, wi) {
          var info=describe(win,String(pi)+'.'+String(wi),0,pname); info.title=info.name;
          info.active=Boolean(val(proc,'frontmost',false)); windows.push({proc:proc,win:win,info:info,pi:pi,wi:wi});
        });
      });
      if (action==='list_windows') return JSON.stringify({ok:true,action:action,data:{windows:windows.map(function(w){return w.info;}),count:windows.length}});
      var windowTarget=input.window||input;
      var wantedTitle=String(windowTarget.windowTitle||windowTarget.window_title||'').toLowerCase();
      var wantedProcess=String(windowTarget.processName||windowTarget.process_name||'').toLowerCase();
      var selected=windows.find(function(w){return (!wantedTitle||w.info.title.toLowerCase().includes(wantedTitle))&&(!wantedProcess||w.info.processName.toLowerCase().includes(wantedProcess));}) || windows.find(function(w){return w.info.active;}) || windows[0];
      if (action==='observe') {
        if (!selected) return JSON.stringify({ok:true,action:action,data:{activeWindow:null,targetWindow:null,topWindows:[],elements:[],elementCount:0}});
        var max=Math.max(1,Math.min(300,Number(input.maxElements||input.max_elements||100))), query=String(input.query||'').toLowerCase();
        var queue=[{el:selected.win,p:selected.info.path,d:0}], elements=[];
        while(queue.length&&elements.length<max){var item=queue.shift(), info=describe(item.el,item.p,item.d,selected.info.processName);
          if(!query||JSON.stringify(info).toLowerCase().includes(query))elements.push(info);
          if(item.d<10)children(item.el).slice(0,100).forEach(function(child,i){queue.push({el:child,p:item.p+'.'+i,d:item.d+1});});
        }
        return JSON.stringify({ok:true,action:action,data:{activeWindow:windows.find(function(w){return w.info.active;})?.info||null,targetWindow:selected.info,topWindows:windows.slice(0,25).map(function(w){return w.info;}),elements:elements,elementCount:elements.length},message:'Observed macOS application controls through System Events accessibility scripting.'});
      }
      if (!selected) throw new Error('No accessible application window was found.');
      if (action==='focus') { selected.proc.frontmost=true; return JSON.stringify({ok:true,action:action,data:selected.info,message:'Focused application through macOS Accessibility scripting.'}); }
      if (action==='hotkey') {
        if(selected) selected.proc.frontmost=true;
        var hotkeyValue=input.keys||input.sendKeys||''; var combo=(Array.isArray(hotkeyValue)?hotkeyValue.join('+'):String(hotkeyValue)).split('+'), primary=combo.pop()||'';
        var modifiers=combo.map(function(item){var key=item.toLowerCase();return ({cmd:'command down',command:'command down',meta:'command down',ctrl:'control down',control:'control down',alt:'option down',option:'option down',shift:'shift down'})[key];}).filter(Boolean);
        var special={enter:36,return:36,tab:48,escape:53,esc:53,space:49,backspace:51,delete:117,left:123,right:124,down:125,up:126,home:115,end:119,pageup:116,pagedown:121};
        var code=special[primary.toLowerCase()];
        if(code!==undefined) se.keyCode(code,{using:modifiers}); else se.keystroke(primary,{using:modifiers});
        return JSON.stringify({ok:true,action:action,data:{keys:input.keys||input.sendKeys},message:'Sent a keyboard shortcut through macOS System Events.'});
      }
      if (action==='type') {
        if(selected) selected.proc.frontmost=true;
        se.keystroke(String(input.text||''));
        return JSON.stringify({ok:true,action:action,data:{length:String(input.text||'').length},message:'Typed text through macOS System Events.'});
      }
      var locator=input.locator||{}, parts=String(locator.path||'').split('.').map(Number);
      if(parts.length>=2){var pathWindow=windows.find(function(w){return w.pi===parts[0]&&w.wi===parts[1];});if(pathWindow)selected=pathWindow;}
      var node=selected.win;
      // Paths emitted for descendants include process/window indices followed by child indices.
      parts.slice(2).forEach(function(i){var list=children(node);if(!list[i])throw new Error('The UI element no longer exists; observe the app again.');node=list[i];});
      if(action==='invoke') { if(typeof node.click!=='function')throw new Error('This macOS element has no click action.'); node.click(); return JSON.stringify({ok:true,action:action,data:{name:String(val(node,'name','')),role:String(val(node,'role',''))}}); }
      if(action==='set_text') { try { node.value=String(input.text||''); } catch(e) { throw new Error('The selected macOS control does not accept value updates: '+String(e)); } return JSON.stringify({ok:true,action:action,data:{name:String(val(node,'name','')),length:String(input.text||'').length}}); }
      throw new Error('Unsupported macOS accessibility action: '+action);
    }`;
    const encoded = Buffer.from(JSON.stringify({ action, ...payload }), "utf8").toString("base64");
    const { stdout, stderr } = await execFileText("osascript", ["-l", "JavaScript", "-e", script, encoded], { timeout: this.timeoutMs, maxBuffer: 6 * 1024 * 1024, signal });
    const output = stdout.trim();
    if (!output) throw new Error(stderr.trim() || "macOS Accessibility helper returned no output. Grant Miki Accessibility permission in System Settings.");
    const parsed = JSON.parse(output) as ComputerPowerShellResult<T>;
    if (parsed.ok === false) throw new Error(parsed.error || "macOS Accessibility action failed.");
    return parsed;
  }

  private async runPowerShell<T>(
    action: string,
    payload: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<ComputerPowerShellResult<T>> {
    if (process.platform === "linux") {
      return this.runLinux<T>(action, payload, signal);
    }
    if (process.platform === "darwin") {
      return this.runMacAccessibility<T>(action, payload, signal);
    }
    if (process.platform !== "win32") {
      return {
        ok: false,
        action,
        error:
          "computer_use supports Windows UI Automation, macOS Accessibility, and Linux AT-SPI/X11; this platform is unsupported.",
      };
    }

    const payloadText = JSON.stringify({ action, ...payload });
    const payloadBase64 = Buffer.from(payloadText, "utf8").toString("base64");
    const scriptPath = this.ensurePowerShellScript();
    const shell = readMikiEnv("MIKI_POWERSHELL") || "powershell.exe";

    const result = await execFileText(
      shell,
      [
        "-NoProfile",
        "-NonInteractive",
        "-ExecutionPolicy",
        "Bypass",
        "-File",
        scriptPath,
        "-PayloadBase64",
        payloadBase64,
      ],
      { timeout: this.timeoutMs, maxBuffer: 6 * 1024 * 1024, signal },
    );
    const output = result.stdout.trim();
    if (!output) {
      throw new Error(
        result.stderr.trim() ||
          "PowerShell computer action returned no output.",
      );
    }
    return JSON.parse(output) as ComputerPowerShellResult<T>;
  }

  private ensurePowerShellScript(): string {
    if (ComputerAgent.scriptPath) return ComputerAgent.scriptPath;
    const scriptPath = path.join(os.tmpdir(), "Miki-computer-agent.ps1");
    try {
      const current = fs.existsSync(scriptPath)
        ? fs.readFileSync(scriptPath, "utf-8")
        : "";
      if (current !== COMPUTER_POWERSHELL_SCRIPT) {
        fs.writeFileSync(scriptPath, COMPUTER_POWERSHELL_SCRIPT, "utf-8");
      }
    } catch (err) {
      throw new Error(
        `Failed to prepare computer-use PowerShell sidecar: ${getErrorMessage(err)}`,
      );
    }
    ComputerAgent.scriptPath = scriptPath;
    return scriptPath;
  }

  private rememberElements(data: ComputerObserveData): ComputerObserveData {
    const elements = Array.isArray(data.elements) ? data.elements : [];
    const mapped = elements.map((element) => {
      const id = `computer_${++this.elementSequence}`;
      const locator: ComputerElementLocator = {
        id,
        name: asString(element["name"]),
        automationId: asString(element["automationId"]),
        controlType: normalizeControlType(element["controlType"]),
        className: asString(element["className"]),
        runtimeId: asString(element["runtimeId"]),
        path: asString(element["path"]),
        windowHandle: asNumber(element["windowHandle"]),
        windowTitle: asString(element["windowTitle"]),
        processName: asString(element["processName"]),
      };
      this.elementCache.set(id, locator);
      return { id, ...element };
    });

    return { ...data, elements: mapped, elementCount: mapped.length };
  }

  private locatorFromArgs(
    args: Record<string, unknown>,
  ): ComputerElementLocator {
    const elementId = asString(args["element_id"] ?? args["elementId"]);
    if (elementId) {
      const cached = this.elementCache.get(elementId);
      if (!cached) {
        throw new Error(
          `Unknown element_id '${elementId}'. Call computer_observe first or pass name/automation_id/control_type.`,
        );
      }
      return cached;
    }

    const locator: ComputerElementLocator = {
      name: asString(args["name"] ?? args["text"] ?? args["label"]),
      automationId: asString(args["automation_id"] ?? args["automationId"]),
      controlType: normalizeControlType(
        args["control_type"] ?? args["controlType"] ?? args["role"],
      ),
      className: asString(args["class_name"] ?? args["className"]),
      runtimeId: asString(args["runtime_id"] ?? args["runtimeId"]),
      path: asString(args["path"]),
      ...getWindowTarget(args),
    };

    if (
      !locator.name &&
      !locator.automationId &&
      !locator.controlType &&
      !locator.className &&
      !locator.runtimeId &&
      !locator.path
    ) {
      throw new Error(
        "A target element is required. Pass element_id from computer_observe, or name/automation_id/control_type.",
      );
    }
    return locator;
  }

  async observe(args: Record<string, unknown>, signal?: AbortSignal): Promise<string> {
    try {
      // A fresh observation is a reconciliation boundary: cached element IDs
      // are tied to the prior UI tree and must not survive a desktop restart,
      // window replacement or new Accessibility/DOM snapshot.
      this.elementCache.clear();
      const options: ComputerObserveOptions = {
        ...getWindowTarget(args),
        activeOnly: Boolean(args["active_only"] ?? args["activeOnly"]),
        maxElements: sanitizeMaxElements(
          args["max_elements"] ?? args["maxElements"],
        ),
        query: asString(args["query"]),
      };
      const result = await this.runPowerShell<ComputerObserveData>(
        "observe",
        options as Record<string, unknown>,
        signal,
      );
      if (result.ok && isRecord(result.data)) {
        result.data = this.rememberElements(
          result.data as ComputerObserveData,
        ) as ComputerObserveData;
      }
      return this.formatResult(result);
    } catch (err) {
      if (signal?.aborted) throw err;
      return this.formatError("observe", err);
    }
  }

  /** Refreshes the native desktop window/UI tree after a computer-session interruption. */
  async reconcileAfterCrash(): Promise<string> {
    const observed = await this.observe({ active_only: true, max_elements: 120 });
    try {
      const parsed = JSON.parse(observed) as Record<string, unknown>;
      return JSON.stringify({
        ...parsed,
        action: "reconcile",
        reconciledAt: new Date().toISOString(),
        message: typeof parsed.message === "string"
          ? parsed.message
          : "Desktop windows and accessible elements were re-enumerated; old element IDs were invalidated.",
      }, null, 2);
    } catch {
      return observed;
    }
  }

  async focus(args: Record<string, unknown>): Promise<string> {
    try {
      const result = await this.runPowerShell("focus", {
        ...getWindowTarget(args),
      });
      return this.formatResult(result);
    } catch (err) {
      return this.formatError("focus", err);
    }
  }

  async invoke(args: Record<string, unknown>): Promise<string> {
    try {
      const result = await this.runPowerShell("invoke", {
        window: getWindowTarget(args),
        locator: this.locatorFromArgs(args),
      });
      return this.formatResult(result);
    } catch (err) {
      return this.formatError("invoke", err);
    }
  }

  async setText(args: Record<string, unknown>): Promise<string> {
    try {
      const text = typeof args["text"] === "string" ? args["text"] : undefined;
      if (text == null) throw new Error("text is required.");
      const result = await this.runPowerShell("set_text", {
        window: getWindowTarget(args),
        locator: this.locatorFromArgs(args),
        text,
      });
      return this.formatResult(result);
    } catch (err) {
      return this.formatError("set_text", err);
    }
  }

  async hotkey(args: Record<string, unknown>): Promise<string> {
    try {
      const keys = args["keys"] ?? args["key"];
      const sendKeys = normalizeHotkeyForSendKeys(keys);
      const result = await this.runPowerShell("hotkey", {
        window: getWindowTarget(args),
        sendKeys,
        keys,
      });
      return this.formatResult(result);
    } catch (err) {
      return this.formatError("hotkey", err);
    }
  }

  async clipboard(args: Record<string, unknown>): Promise<string> {
    try {
      const action = asString(args["action"]) || "get";
      if (action === "set") {
        const text = typeof args["text"] === "string" ? args["text"] : "";
        return this.formatResult(
          await this.runPowerShell("clipboard_set", { text }),
        );
      }
      if (action === "clear") {
        return this.formatResult(
          await this.runPowerShell("clipboard_clear", {}),
        );
      }
      if (action === "get") {
        return this.formatResult(await this.runPowerShell("clipboard_get", {}));
      }
      throw new Error("clipboard action must be one of: get, set, clear.");
    } catch (err) {
      return this.formatError("clipboard", err);
    }
  }

  async listApplications(_args: Record<string, unknown> = {}): Promise<string> {
    try {
      let applications: InstalledComputerApplication[] = [];
      if (process.platform === "win32") {
        const result = await this.runPowerShell<{ applications?: InstalledComputerApplication[] }>("list_applications", {});
        applications = Array.isArray(result.data?.applications) ? result.data!.applications! : [];
      } else if (process.platform === "darwin") {
        applications = findMacApplications();
      } else if (process.platform === "linux") {
        const home = os.homedir();
        const roots = [
          "/usr/share/applications", "/usr/local/share/applications",
          path.join(home, ".local/share/applications"),
          "/var/lib/flatpak/exports/share/applications",
          path.join(home, ".local/share/flatpak/exports/share/applications"),
        ];
        const files: string[] = [];
        const walk = (directory: string, depth: number) => {
          if (depth > 3 || !fs.existsSync(directory)) return;
          let entries: fs.Dirent[];
          try { entries = fs.readdirSync(directory, { withFileTypes: true }); } catch { return; }
          for (const entry of entries) {
            const full = path.join(directory, entry.name);
            if (entry.isFile() && entry.name.endsWith(".desktop")) files.push(full);
            else if (entry.isDirectory() && !entry.name.startsWith(".")) walk(full, depth + 1);
          }
        };
        roots.forEach((directory) => walk(directory, 0));
        const byId = new Map<string, InstalledComputerApplication>();
        for (const file of files) {
          try {
            const app = parseDesktopApplication(fs.readFileSync(file, "utf8"), file);
            if (app) byId.set(app.id, app);
          } catch { /* unreadable or malformed desktop entry */ }
        }
        applications = [...byId.values()].sort((a, b) => a.name.localeCompare(b.name));
      } else {
        throw new Error(`Installed application discovery is not implemented for ${process.platform}.`);
      }
      return this.formatResult({
        ok: true, action: "list_applications",
        data: { applications, count: applications.length },
        message: "Enumerated applications exposed by the host operating system's application registry.",
      });
    } catch (err) {
      return this.formatError("list_applications", err);
    }
  }

  async launch(args: Record<string, unknown>): Promise<string> {
    try {
      const applicationId = asString(args["application_id"] ?? args["applicationId"]);
      const applicationName = asString(args["application_name"] ?? args["applicationName"] ?? args["app"]);
      let command = asString(args["command"] ?? args["path"]);
      let launchArgs = normalizeLaunchArgs(args["args"]);
      let selectedApplication: InstalledComputerApplication | undefined;

      if (applicationId || (!command && applicationName)) {
        const result = JSON.parse(await this.listApplications()) as { ok?: boolean; data?: { applications?: InstalledComputerApplication[] } };
        const apps = result.data?.applications || [];
        const query = applicationId || applicationName!;
        const matches = apps.filter((app) => app.id.toLowerCase() === query.toLowerCase() || app.name.toLowerCase() === query.toLowerCase());
        if (!matches.length) throw new Error(`Installed application '${query}' was not found. Call computer_list_applications to inspect available names and IDs.`);
        if (matches.length > 1) throw new Error(`Application name '${query}' is ambiguous. Use one of these IDs: ${matches.map((app) => app.id).join(", ")}`);
        selectedApplication = matches[0];
        if (process.platform === "darwin") {
          command = "/usr/bin/open";
          launchArgs = ["-a", selectedApplication.path || selectedApplication.id];
        } else if (process.platform === "win32") {
          command = "explorer.exe";
          launchArgs = [`shell:AppsFolder\\${selectedApplication.id}`];
        } else {
          command = selectedApplication.command;
          launchArgs = selectedApplication.args || [];
        }
      }
      if (!command) throw new Error("command, application_name or application_id is required.");
      const cwd = asString(args["working_dir"] ?? args["workingDir"]);
      const workingDir = cwd ? (path.isAbsolute(cwd) ? cwd : path.resolve(cwd)) : process.cwd();
      const child = spawn(command, launchArgs, { cwd: workingDir, detached: true, shell: false, stdio: "ignore", windowsHide: true });
      await new Promise<void>((resolve, reject) => {
        child.once("spawn", () => resolve());
        child.once("error", reject);
      });
      child.unref();
      return this.formatResult({
        ok: true, action: "launch",
        data: { command, args: launchArgs, pid: child.pid, workingDir, ...(selectedApplication ? { application: { id: selectedApplication.id, name: selectedApplication.name } } : {}) },
        message: "Application process started without shell command interpretation.",
      });
    } catch (err) {
      return this.formatError("launch", err);
    }
  }

  async screenshot(args: Record<string, unknown> = {}): Promise<string> {
    try {
      const result = await this.runPowerShell<{
        screenshot: string;
        width: number;
        height: number;
        format: string;
      }>("screenshot", {});
      const showGrid = Boolean(
        args["grid"] ?? args["draw_grid"] ?? args["drawGrid"],
      );
      if (showGrid && result.ok && result.data?.screenshot) {
        try {
          const { drawGridOverlay } = await import("./grid.js");
          const rawPng = Buffer.from(result.data.screenshot, "base64");
          // Superimpose grid overlay
          const gridStep =
            typeof args["grid_step"] === "number" ? args["grid_step"] : 100;
          const gridPng = drawGridOverlay(
            rawPng,
            result.data.width,
            result.data.height,
            gridStep,
          );
          result.data.screenshot = gridPng.toString("base64");
        } catch {
          // If grid drawing fails, return clean screenshot
        }
      }
      return this.formatResult(result);
    } catch (err) {
      return this.formatError("screenshot", err);
    }
  }

  /** Type literal text into whatever control currently has keyboard focus (observe → focus/click → type → verify). */
  async type(args: Record<string, unknown>, signal?: AbortSignal): Promise<string> {
    try {
      const text = typeof args["text"] === "string" ? (args["text"] as string) : undefined;
      if (text == null || text.length === 0) throw new Error("text is required.");
      if (text.length > COMPUTER_TYPE_MAX_CHARS) throw new Error(`text is limited to ${COMPUTER_TYPE_MAX_CHARS} characters per call; split longer input.`);
      const result = await this.runPowerShell(
        process.platform === "win32" ? "hotkey" : "type",
        {
          window: getWindowTarget(args),
          // Windows reuses the SendKeys path; other platforms receive the raw text.
          sendKeys: process.platform === "win32" ? escapeTextForSendKeys(text) : undefined,
          text,
        },
        signal,
      );
      return this.formatResult(result.ok === false ? result : { ...result, message: `Typed ${text.length} characters into the focused control.`, data: { length: text.length } });
    } catch (err) {
      return this.formatError("type", err);
    }
  }

  /** Let the UI settle between actions; bounded so a bad plan cannot stall a run. */
  async wait(args: Record<string, unknown>, signal?: AbortSignal): Promise<string> {
    try {
      const seconds = asNumber(args["seconds"]);
      const raw = asNumber(args["milliseconds"] ?? args["ms"]) ?? (seconds != null ? seconds * 1000 : undefined);
      if (raw == null || !Number.isFinite(raw) || raw < 0) throw new Error("milliseconds must be a non-negative number.");
      const ms = Math.min(Math.round(raw), COMPUTER_WAIT_MAX_MS);
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(resolve, ms);
        signal?.addEventListener("abort", () => { clearTimeout(timer); reject(signal.reason instanceof Error ? signal.reason : new Error("Wait cancelled.")); }, { once: true });
      });
      return this.formatResult({ ok: true, action: "wait", data: { waitedMs: ms, capped: raw > ms }, message: `Waited ${ms} ms.` });
    } catch (err) {
      return this.formatError("wait", err);
    }
  }

  /** Move the pointer without clicking (hover menus, tooltips). */
  async move(args: Record<string, unknown>): Promise<string> {
    try {
      if (process.platform === "darwin") throw new Error("Pointer movement is not supported by the macOS accessibility backend; use computer_invoke or keyboard shortcuts.");
      const x = requireScreenCoordinate(args["x"], "x");
      const y = requireScreenCoordinate(args["y"], "y");
      return this.formatResult(await this.runPowerShell("move", { x, y }));
    } catch (err) {
      return this.formatError("move", err);
    }
  }

  async clickAt(args: Record<string, unknown>): Promise<string> {
    try {
      const x = requireScreenCoordinate(args["x"], "x");
      const y = requireScreenCoordinate(args["y"], "y");
      const button = asString(args["button"]) || "left";
      const doubleClick = Boolean(args["double_click"] ?? args["doubleClick"]);
      const result = await this.runPowerShell("click_at", {
        x: Math.round(x),
        y: Math.round(y),
        button,
        doubleClick,
      });
      return this.formatResult(result);
    } catch (err) {
      return this.formatError("click_at", err);
    }
  }

  async drag(args: Record<string, unknown>): Promise<string> {
    try {
      const fromX = requireScreenCoordinate(args["from_x"] ?? args["fromX"] ?? args["x1"], "from_x");
      const fromY = requireScreenCoordinate(args["from_y"] ?? args["fromY"] ?? args["y1"], "from_y");
      const toX = requireScreenCoordinate(args["to_x"] ?? args["toX"] ?? args["x2"], "to_x");
      const toY = requireScreenCoordinate(args["to_y"] ?? args["toY"] ?? args["y2"], "to_y");
      const result = await this.runPowerShell("drag", {
        fromX: Math.round(fromX),
        fromY: Math.round(fromY),
        toX: Math.round(toX),
        toY: Math.round(toY),
      });
      return this.formatResult(result);
    } catch (err) {
      return this.formatError("drag", err);
    }
  }

  async scroll(args: Record<string, unknown>): Promise<string> {
    try {
      const direction = asString(args["direction"]) || "down";
      const amount = asNumber(args["amount"]) || 3;
      const result = await this.runPowerShell("scroll", {
        direction,
        amount: Math.round(amount),
      });
      return this.formatResult(result);
    } catch (err) {
      return this.formatError("scroll", err);
    }
  }

  async terminateApp(args: Record<string, unknown>): Promise<string> {
    try {
      const pid = asNumber(args["pid"]);
      const processName = asString(
        args["process_name"] ?? args["processName"] ?? args["app"],
      );
      if (pid == null && !processName) {
        throw new Error("pid or process_name is required.");
      }
      const result = await this.runPowerShell("terminate_app", {
        pid,
        processName,
      });
      return this.formatResult(result);
    } catch (err) {
      return this.formatError("terminate_app", err);
    }
  }

  async listProcesses(_args: Record<string, unknown>): Promise<string> {
    try {
      const result = await this.runPowerShell("list_processes", {});
      return this.formatResult(result);
    } catch (err) {
      return this.formatError("list_processes", err);
    }
  }

  async getSystemInfo(_args: Record<string, unknown>): Promise<string> {
    try {
      const result = await this.runPowerShell("get_system_info", {});
      return this.formatResult(result);
    } catch (err) {
      return this.formatError("get_system_info", err);
    }
  }

  /** Reports runtime-derived desktop capabilities; unsupported actions are explicit. */
  async getCapabilities(_args: Record<string, unknown> = {}): Promise<string> {
    const platform = process.platform
    if (platform === "win32") {
      return this.formatResult({
        ok: true,
        action: "capabilities",
        data: {
          platform,
          backend: "windows-ui-automation",
          semanticUiAutomation: true,
          actions: {
            listApplications: true, listWindows: true, observe: true, focus: true, screenshot: true,
            invoke: true, setText: true, hotkey: true, clipboard: true, launch: true,
            verify: true, clickAt: true, drag: true, scroll: true, move: true, type: true, wait: true, listDisplays: true,
            listProcesses: true, getSystemInfo: true, terminateApp: true,
          },
          limitations: [],
        },
        message: "Windows UI Automation backend is available in this runtime build; OS permission and desktop-session availability are still enforced when each action runs.",
      })
    }
    if (platform === "darwin") {
      return this.formatResult({
        ok: true, action: "capabilities",
        data: {
          platform, backend: "macos-accessibility-system-events", semanticUiAutomation: true,
          actions: { listApplications: true, listWindows: true, observe: true, focus: true, screenshot: true, invoke: true, setText: true, hotkey: true, clipboard: true, launch: true, verify: true, clickAt: false, drag: false, scroll: false, move: false, type: true, wait: true, listDisplays: false, listProcesses: true, getSystemInfo: true, terminateApp: false },
          limitations: ["macOS Accessibility permission must be granted to Miki in System Settings > Privacy & Security > Accessibility.", "Screen Recording permission may be requested for desktop screenshots.", "Coordinate click/drag/scroll and process termination are not enabled by this backend; applications with custom controls may need a supported accessibility action or manual interaction."],
        },
        message: "macOS applications are addressed through the system accessibility tree; each application may expose different controls.",
      })
    }
    if (platform !== "linux") {
      return this.formatResult({ ok: true, action: "capabilities", data: { platform, backend: "unsupported", actions: {}, limitations: ["No ComputerAgent desktop backend is implemented for this platform."] } })
    }

    const displayReason = linuxX11UnavailableReason()
    const commandAvailable = async (command: string): Promise<boolean> => {
      try {
        const result = await execFileText("which", [command], { timeout: 1_500, maxBuffer: 4_096 })
        return result.stdout.trim().length > 0
      } catch { return false }
    }
    const pythonAvailable = await commandAvailable(readMikiEnv("MIKI_PYTHON") || "python3")
    let atspi = false
    if (pythonAvailable) {
      try {
        await execFileText(readMikiEnv("MIKI_PYTHON") || "python3", ["-c", "import pyatspi"], { timeout: 2_500, maxBuffer: 4_096 })
        atspi = true
      } catch { atspi = false }
    }
    const [xdotool, xclip, imagemagick, ffmpeg, xrandr, ps, pgrep] = await Promise.all([
      commandAvailable("xdotool"), commandAvailable("xclip"), commandAvailable("import"),
      commandAvailable("ffmpeg"), commandAvailable("xrandr"), commandAvailable("ps"),
      commandAvailable("pgrep"),
    ])
    const gui = !displayReason && xdotool
    const hasDisplaySession = Boolean(process.env.DISPLAY || process.env.WAYLAND_DISPLAY)
    const waylandOnly = Boolean(process.env.WAYLAND_DISPLAY?.trim() && !process.env.DISPLAY?.trim())
    const screenshot = gui && (imagemagick || ffmpeg)
    const actions = {
      listApplications: true, listWindows: atspi || gui, observe: atspi || gui, focus: atspi || gui, screenshot,
      invoke: atspi, setText: atspi, hotkey: gui, clipboard: gui && xclip, launch: true,
      verify: atspi, clickAt: gui, drag: gui, scroll: gui, move: gui, type: gui, wait: true, listDisplays: gui && xrandr,
      listProcesses: ps, getSystemInfo: true, terminateApp: ps && pgrep,
    }
    const limitations = [
      ...(!hasDisplaySession ? ["No graphical session is available to Miki; semantic automation requires an active user session and the AT-SPI bus."] : []),
      ...(!atspi ? ["AT-SPI Python bindings are not detected. Install python3-pyatspi and at-spi2-core to enable semantic controls in GTK/Qt/LibreOffice and other accessible applications."] : []),
      ...(!gui ? [displayReason || "xdotool is unavailable; coordinate-based X11 input is disabled."] : []),
      ...(waylandOnly && atspi ? ["AT-SPI semantic control is available on this Wayland session; X11 coordinate input and screenshots remain unavailable in this backend."] : []),
      ...(!xclip ? ["xclip is unavailable; clipboard actions cannot run."] : []),
      ...(!screenshot ? ["ImageMagick import or ffmpeg plus an X11 display is required for native desktop screenshots."] : []),
      "Applications using custom canvas rendering or not exposing accessibility controls may still require coordinate-based input and visual verification.",
    ]
    return this.formatResult({
      ok: true, action: "capabilities",
      data: { platform, backend: atspi ? (waylandOnly ? "linux-at-spi+wayland" : "linux-at-spi+x11") : "linux-x11-with-atspi-optional", displayAvailable: hasDisplaySession, commands: { xdotool, xclip, imagemagick, ffmpeg, xrandr, ps, pgrep, python: pythonAvailable, atspi }, semanticUiAutomation: atspi, actions, limitations },
      message: "Linux capabilities are detected from installed AT-SPI bindings and the active desktop session. Each action performs its own runtime preflight.",
    })
  }

  async listDisplays(_args: Record<string, unknown>): Promise<string> {
    try {
      const result = await this.runPowerShell("list_displays", {});
      return this.formatResult(result);
    } catch (err) {
      return this.formatError("list_displays", err);
    }
  }

  /**
   * Lists all visible windows with their titles, process names, handles, and bounds.
   */
  public async listWindows(_args: Record<string, unknown>): Promise<string> {
    if (process.platform === "win32") {
      return this.formatResult(await this.runPowerShell("list_windows", {}));
    }
    if (process.platform === "linux") {
      try {
        return this.formatResult(await this.runPowerShell("list_windows", {}));
      } catch (error) {
        return this.formatError("list_windows", error);
      }
    }
    if (process.platform === "darwin") {
      try { return this.formatResult(await this.runPowerShell("list_windows", {})); }
      catch (error) { return this.formatError("list_windows", error); }
    }
    return JSON.stringify({
      ok: false,
      action: "list_windows",
      error: `Unsupported platform: ${process.platform}`,
    });
  }

  async verify(args: Record<string, unknown>): Promise<string> {
    try {
      const contains = asString(args["contains"] ?? args["text"]);
      const notContains = asString(args["not_contains"] ?? args["notContains"]);
      if (!contains && !notContains) {
        throw new Error("contains or not_contains is required.");
      }
      const observationText = await this.observe({
        ...args,
        max_elements: sanitizeMaxElements(args["max_elements"] ?? 120),
      });
      const observation = JSON.parse(
        observationText,
      ) as ComputerPowerShellResult<ComputerObserveData>;
      const corpus = JSON.stringify(observation.data || {}).toLowerCase();
      const containsOk = contains
        ? corpus.includes(contains.toLowerCase())
        : true;
      const notContainsOk = notContains
        ? !corpus.includes(notContains.toLowerCase())
        : true;
      return this.formatResult({
        ok: containsOk && notContainsOk,
        action: "verify",
        data: {
          contains,
          notContains,
          containsOk,
          notContainsOk,
          activeWindow: observation.data?.activeWindow,
          targetWindow: observation.data?.targetWindow,
        },
        message:
          containsOk && notContainsOk
            ? "Verification passed against accessible UI state."
            : "Verification failed against accessible UI state.",
      });
    } catch (err) {
      return this.formatError("verify", err);
    }
  }
}
