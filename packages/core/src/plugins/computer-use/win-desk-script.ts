/**
 * Built-in Windows desktop backend. Speaks the same line-delimited JSON-RPC as miki-desk,
 * using only Windows PowerShell 5.1 and .NET (no extension, no native build).
 * The script must stay ASCII and free of backticks and "${" because it lives in String.raw.
 */
export const WIN_DESK_SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'

Add-Type -TypeDefinition @'
using System;
using System.Text;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public static class MikiWin {
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X, Y; }
  [DllImport("user32.dll")] static extern short GetAsyncKeyState(int vk);
  [DllImport("user32.dll")] static extern bool GetCursorPos(out POINT p);
  public static volatile bool Killed;
  static long lastEsc, syntheticEsc, humanUntil, lastAgent, lastMove;
  static int expectX, expectY; static bool escDown; static System.Threading.Timer timer;
  static long Now() { return DateTime.UtcNow.Ticks / 10000; }
  public static void Watch() { timer = new System.Threading.Timer(delegate { Poll(); }, null, 0, 20); }
  static void Poll() {
    long now = Now();
    bool down = (GetAsyncKeyState(0x1B) & 0x8000) != 0;
    if (down && !escDown && now - syntheticEsc > 200) { if (now - lastEsc <= 1000) Killed = true; lastEsc = now; }
    escDown = down;
    POINT p;
    if (now - lastAgent < 30000 && now - lastMove > 200 && GetCursorPos(out p) && (Math.Abs(p.X - expectX) > 12 || Math.Abs(p.Y - expectY) > 12)) {
      humanUntil = now + 5000; expectX = p.X; expectY = p.Y;
    }
  }
  public static void Guard() {
    if (Killed) throw new Exception("Stopped by the user (Esc pressed twice). Do not retry or use another tool to continue; ask the user.");
    if (Now() < humanUntil) throw new Exception("The user is moving the mouse. Wait, take a new screenshot, then continue only if still appropriate.");
  }
  public static void Resume() { Killed = false; humanUntil = 0; lastAgent = 0; }
  public static void MoveCursor(int x, int y) {
    Guard(); lastMove = Now(); expectX = x; expectY = y; SetCursorPos(x, y);
    POINT p; if (GetCursorPos(out p)) { expectX = p.X; expectY = p.Y; }
    lastMove = Now(); lastAgent = lastMove;
  }
  [StructLayout(LayoutKind.Sequential)] public struct MOUSEINPUT { public int dx; public int dy; public int mouseData; public uint dwFlags; public uint time; public IntPtr extra; }
  [StructLayout(LayoutKind.Sequential)] public struct KEYBDINPUT { public ushort wVk; public ushort wScan; public uint dwFlags; public uint time; public IntPtr extra; }
  [StructLayout(LayoutKind.Explicit)] public struct UNION { [FieldOffset(0)] public MOUSEINPUT mi; [FieldOffset(0)] public KEYBDINPUT ki; }
  [StructLayout(LayoutKind.Sequential)] public struct INPUT { public uint type; public UNION u; }
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll", SetLastError=true)] static extern uint SendInput(uint n, INPUT[] i, int size);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern int GetSystemMetrics(int i);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc p, IntPtr l);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern short VkKeyScan(char c);

  static void Send(INPUT i) {
    if (SendInput(1, new INPUT[] { i }, Marshal.SizeOf(typeof(INPUT))) != 1)
      throw new Exception("Windows rejected the input (elevated window, UAC prompt or locked screen).");
  }
  public static void Mouse(uint flags, int data) { if (flags != 4u && flags != 16u && flags != 64u) Guard(); INPUT i = new INPUT(); i.type = 0; i.u.mi.dwFlags = flags; i.u.mi.mouseData = data; Send(i); }
  public static void Key(ushort vk, bool up) {
    if (!up) Guard();
    if (vk == 0x1B) syntheticEsc = Now();
    INPUT i = new INPUT(); i.type = 1; i.u.ki.wVk = vk;
    uint f = up ? 2u : 0u;
    if ((vk >= 0x21 && vk <= 0x2E) || vk == 0x5B) f |= 1u;
    i.u.ki.dwFlags = f; Send(i);
  }
  public static void Unicode(char c) {
    Guard();
    INPUT i = new INPUT(); i.type = 1; i.u.ki.wScan = c; i.u.ki.dwFlags = 4u; Send(i);
    i.u.ki.dwFlags = 6u; Send(i);
  }
  public static string Title(IntPtr h) { StringBuilder s = new StringBuilder(512); GetWindowText(h, s, 512); return s.ToString(); }
  public static List<IntPtr> Windows() {
    List<IntPtr> l = new List<IntPtr>();
    EnumWindows(delegate(IntPtr h, IntPtr p) { if (IsWindowVisible(h) && Title(h).Length > 0) l.Add(h); return true; }, IntPtr.Zero);
    return l;
  }
}
'@

try { Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; public class MikiDpi { [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr v); }' -ErrorAction SilentlyContinue; [void][MikiDpi]::SetProcessDpiAwarenessContext([IntPtr](-4)) } catch { [void][MikiWin]::SetProcessDPIAware() }
[MikiWin]::Watch()
$script:scale = 0.0
$script:originX = $null
$script:originY = $null
$script:monitorId = $null
$script:lastShotKey = ''
$script:elements = @{}
$script:lastShot = ''
$script:assemblies = $false

function Load-Assemblies {
  if ($script:assemblies) { return }
  Add-Type -AssemblyName System.Drawing, System.Windows.Forms, UIAutomationClient, UIAutomationTypes
  $script:assemblies = $true
}
function Screen-OriginX { [MikiWin]::GetSystemMetrics(76) } # SM_XVIRTUALSCREEN
function Screen-OriginY { [MikiWin]::GetSystemMetrics(77) } # SM_YVIRTUALSCREEN
function Screen-Width { $v = [MikiWin]::GetSystemMetrics(78); if ($v -gt 0) { $v } else { [MikiWin]::GetSystemMetrics(0) } } # SM_CXVIRTUALSCREEN
function Screen-Height { $v = [MikiWin]::GetSystemMetrics(79); if ($v -gt 0) { $v } else { [MikiWin]::GetSystemMetrics(1) } } # SM_CYVIRTUALSCREEN
function Frame-OriginX { if ($null -ne $script:originX) { [int]$script:originX } else { Screen-OriginX } }
function Frame-OriginY { if ($null -ne $script:originY) { [int]$script:originY } else { Screen-OriginY } }
# Every coordinate crossing the RPC boundary is in screenshot pixels relative to the last captured frame origin.
function Get-Scale { if ($script:scale -le 0) { $script:scale = [Math]::Min(1.0, 1280.0 / (Screen-Width)) }; $script:scale }
function To-Screen($v) { [int][Math]::Round([double]$v / (Get-Scale)) }
function To-Shot($v) { [int][Math]::Round([double]$v * (Get-Scale)) }
$script:frameSeq = 0

function Move-To($x, $y) { [MikiWin]::MoveCursor(((Frame-OriginX) + (To-Screen $x)), ((Frame-OriginY) + (To-Screen $y))); Start-Sleep -Milliseconds 30 }
function Button-Flags($b) { switch ($b) { 'right' { 8, 16 } 'middle' { 32, 64 } default { 2, 4 } } }

function Get-KeySpec($name) {
  $map = @{ ctrl=0x11; control=0x11; alt=0x12; shift=0x10; win=0x5B; windows=0x5B; meta=0x5B; super=0x5B; cmd=0x5B; command=0x5B
    enter=0x0D; return=0x0D; tab=0x09; esc=0x1B; escape=0x1B; space=0x20; backspace=0x08; delete=0x2E; del=0x2E; insert=0x2D
    home=0x24; end=0x23; pageup=0x21; pagedown=0x22; left=0x25; up=0x26; right=0x27; down=0x28; capslock=0x14; printscreen=0x2C }
  $k = $name.Trim().ToLower()
  if ($map.ContainsKey($k)) { return @{ vk = $map[$k]; mods = 0 } }
  if ($k -match '^f([1-9]|1[0-9]|2[0-4])$') { return @{ vk = (0x6F + [int]$Matches[1]); mods = 0 } }
  if ($k.Length -eq 1) {
    $s = [MikiWin]::VkKeyScan($k[0])
    if ($s -ne -1) { return @{ vk = ($s -band 0xFF); mods = (($s -shr 8) -band 0xFF) } }
  }
  throw "Unknown key: $name"
}
function Send-Combo($keys) {
  $specs = @($keys -split '\+' | Where-Object { $_.Trim() } | ForEach-Object { Get-KeySpec $_ })
  if ($specs.Count -eq 0) { throw 'Hotkey cannot be empty.' }
  $down = @()
  try {
    foreach ($sp in $specs) {
      if (($sp.mods -band 1) -and ($down -notcontains 0x10)) { [MikiWin]::Key(0x10, $false); $down = @(0x10) + $down }
      if (($sp.mods -band 2) -and ($down -notcontains 0x11)) { [MikiWin]::Key(0x11, $false); $down = @(0x11) + $down }
      if (($sp.mods -band 4) -and ($down -notcontains 0x12)) { [MikiWin]::Key(0x12, $false); $down = @(0x12) + $down }
      [MikiWin]::Key($sp.vk, $false); $down = @($sp.vk) + $down
    }
  }
  finally { foreach ($v in $down) { [MikiWin]::Key($v, $true) } }
}
function Send-Text($text) {
  foreach ($c in $text.Replace([string][char]13, '').ToCharArray()) {
    if ([int]$c -eq 10) { Send-Combo 'enter' }
    elseif ([int]$c -eq 9) { Send-Combo 'tab' }
    else { [MikiWin]::Unicode($c) }
    Start-Sleep -Milliseconds 4
  }
}

function Window-Info($h) {
  $procId = [uint32]0
  [void][MikiWin]::GetWindowThreadProcessId($h, [ref]$procId)
  $r = New-Object MikiWin+RECT
  [void][MikiWin]::GetWindowRect($h, [ref]$r)
  $name = ''
  try { $name = (Get-Process -Id $procId).ProcessName } catch {}
  $ox = Frame-OriginX; $oy = Frame-OriginY
  $disp = ''
  try { Load-Assemblies; $disp = [System.Windows.Forms.Screen]::FromHandle($h).DeviceName } catch {}
  @{ window_handle = $h.ToInt64(); title = [MikiWin]::Title($h); process_name = $name; pid = [int]$procId
     is_foreground = ($h -eq [MikiWin]::GetForegroundWindow())
     is_minimized = [MikiWin]::IsIconic($h)
     display = $disp
     bounds = @{ x = (To-Shot ($r.Left - $ox)); y = (To-Shot ($r.Top - $oy)); width = (To-Shot ($r.Right - $r.Left)); height = (To-Shot ($r.Bottom - $r.Top)) } }
}
function Match-Window($p) {
  $handle = $p.window_handle; if (-not $handle) { $handle = $p.windowHandle }
  $title = $p.window_title; if (-not $title) { $title = $p.windowTitle }
  $proc = $p.process_name; if (-not $proc) { $proc = $p.processName }
  if ($handle) { return [IntPtr][long]$handle }
  if (-not $title -and -not $proc) { return $null }
  $wantedProc = ''
  if ($proc) { $wantedProc = ([string]$proc -replace '\.exe$', '').ToLower() }
  $best = $null
  $bestRank = -1
  foreach ($h in [MikiWin]::Windows()) {
    $i = Window-Info $h
    if ($title -and $i.title.IndexOf([string]$title, [StringComparison]::OrdinalIgnoreCase) -lt 0) { continue }
    if ($wantedProc -and $i.process_name.ToLower() -ne $wantedProc) { continue }
    $rank = 0
    if ($i.is_foreground) { $rank = 2 } elseif (-not $i.is_minimized) { $rank = 1 }
    if ($rank -gt $bestRank) { $best = $h; $bestRank = $rank }
  }
  return $best
}
function Find-Window($p) {
  $handle = $p.window_handle; if (-not $handle) { $handle = $p.windowHandle }
  $title = $p.window_title; if (-not $title) { $title = $p.windowTitle }
  $proc = $p.process_name; if (-not $proc) { $proc = $p.processName }
  if (-not $handle -and -not $title -and -not $proc) { return $null }
  $h = Match-Window $p
  if (-not $h) { throw "Window not found: $title $proc" }
  return $h
}
function Focus-Window($h) {
  if ([MikiWin]::IsIconic($h)) { [void][MikiWin]::ShowWindow($h, 9) }
  [MikiWin]::Key(0x12, $false); [void][MikiWin]::SetForegroundWindow($h); [MikiWin]::Key(0x12, $true)
  Start-Sleep -Milliseconds 120
  if ([MikiWin]::GetForegroundWindow() -ne $h) { throw 'Windows did not allow the window to be focused.' }
}
function Focus-IfRequested($p) { $h = Find-Window $p; if ($h) { Focus-Window $h } }

function List-Monitors {
  Load-Assemblies
  $screens = @([System.Windows.Forms.Screen]::AllScreens)
  $out = New-Object System.Collections.ArrayList
  for ($i = 0; $i -lt $screens.Count; $i++) {
    $s = $screens[$i]
    [void]$out.Add(@{
      monitor_id = ('mon_' + $i)
      device_name = $s.DeviceName
      is_primary = [bool]$s.Primary
      bounds = @{ x = $s.Bounds.X; y = $s.Bounds.Y; width = $s.Bounds.Width; height = $s.Bounds.Height }
      working_area = @{ x = $s.WorkingArea.X; y = $s.WorkingArea.Y; width = $s.WorkingArea.Width; height = $s.WorkingArea.Height }
    })
  }
  @($out.ToArray())
}
function Resolve-Monitor($p) {
  $monitors = @(List-Monitors)
  if ($p.monitor_id) {
    $wanted = [string]$p.monitor_id
    $hit = $monitors | Where-Object { $_.monitor_id -eq $wanted -or $_.device_name -eq $wanted } | Select-Object -First 1
    if (-not $hit) { throw "Monitor not found: $wanted" }
    return $hit
  }
  if ($p.active_window_monitor) {
    $fg = [MikiWin]::GetForegroundWindow()
    if ($fg -ne [IntPtr]::Zero) {
      $scr = [System.Windows.Forms.Screen]::FromHandle($fg)
      $hit = $monitors | Where-Object { $_.device_name -eq $scr.DeviceName } | Select-Object -First 1
      if ($hit) { return $hit }
    }
    $prim = $monitors | Where-Object { $_.is_primary } | Select-Object -First 1
    if ($prim) { return $prim }
  }
  return $null
}
function Capture($p) {
  Load-Assemblies
  $mon = Resolve-Monitor $p
  if ($mon) {
    $ox = [int]$mon.bounds.x; $oy = [int]$mon.bounds.y
    $w = [int]$mon.bounds.width; $h = [int]$mon.bounds.height
    $monId = [string]$mon.monitor_id
  } else {
    $ox = Screen-OriginX; $oy = Screen-OriginY
    $w = Screen-Width; $h = Screen-Height
    $monId = $null
  }
  $max = 1280; if ($p.max_width) { $max = [int]$p.max_width }
  $script:originX = $ox
  $script:originY = $oy
  $script:monitorId = $monId
  $script:scale = [Math]::Min(1.0, [double]$max / $w)
  $full = New-Object System.Drawing.Bitmap $w, $h
  $g = [System.Drawing.Graphics]::FromImage($full)
  try { $g.CopyFromScreen($ox, $oy, 0, 0, $full.Size) } finally { $g.Dispose() }
  $small = New-Object System.Drawing.Bitmap $full, (To-Shot $w), (To-Shot $h)
  $ms = New-Object System.IO.MemoryStream
  try { $small.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png); $b64 = [Convert]::ToBase64String($ms.ToArray()) }
  finally { $ms.Dispose(); $small.Dispose(); $full.Dispose() }
  $script:frameSeq++
  $shotKey = (([string]$monId) + ':' + $w + 'x' + $h)
  $out = @{
    frame_id = ('frame_' + $script:frameSeq)
    monitor_id = $monId
    origin_x = $ox
    origin_y = $oy
    scale = $script:scale
    width = (To-Shot $w)
    height = (To-Shot $h)
    bytes = $b64.Length
  }
  if ($p.skip_if_unchanged -and $shotKey -eq $script:lastShotKey -and $b64 -eq $script:lastShot) { $out.unchanged = $true } else { $out.screenshot = $b64 }
  $script:lastShot = $b64
  $script:lastShotKey = $shotKey
  $out
}

function Observe($p) {
  Load-Assemblies
  $h = Find-Window $p; if (-not $h) { $h = [MikiWin]::GetForegroundWindow() }
  $info = Window-Info $h
  $max = 150; if ($p.max_elements) { $max = [int]$p.max_elements }
  $walker = [System.Windows.Automation.TreeWalker]::ControlViewWalker
  $queue = New-Object System.Collections.Queue
  $queue.Enqueue([System.Windows.Automation.AutomationElement]::FromHandle($h))
  $script:elements = @{}
  $list = New-Object System.Collections.ArrayList
  $seen = 0
  while ($queue.Count -gt 0 -and $list.Count -lt $max -and $seen -lt 2000) {
    $el = $queue.Dequeue(); $seen++
    try {
      $c = $el.Current; $r = $c.BoundingRectangle
      $type = $c.ControlType.ProgrammaticName -replace '^ControlType\.', ''
      $match = -not $p.query -or ([string]$c.Name).IndexOf([string]$p.query, [StringComparison]::OrdinalIgnoreCase) -ge 0
      if ($match -and -not $r.IsEmpty -and -not $c.IsOffscreen) {
        $id = 'el_' + ($list.Count + 1)
        $script:elements[$id] = $el
        [void]$list.Add(@{ element_id = $id; name = [string]$c.Name; control_type = $type; automation_id = [string]$c.AutomationId
          window_title = $info.title; process_name = $info.process_name; pid = $info.pid
          bounds = @{ x = (To-Shot ($r.X - (Frame-OriginX))); y = (To-Shot ($r.Y - (Frame-OriginY))); width = (To-Shot $r.Width); height = (To-Shot $r.Height) } })
      }
      $child = $walker.GetFirstChild($el)
      while ($child) { $queue.Enqueue($child); $child = $walker.GetNextSibling($child) }
    } catch {}
  }
  @{ window_title = $info.title; elements = @($list.ToArray()); count = $list.Count }
}

function Find-Element($p) {
  $id = $p.elementId; if (-not $id) { $id = $p.element_id }
  if ($id) {
    if ($script:elements.ContainsKey($id)) { return $script:elements[$id] }
    throw "Stale element_id $id. Call computer_observe again."
  }
  $name = $p.name; $auto = $p.automationId; if (-not $auto) { $auto = $p.automation_id }
  if (-not $name -and -not $auto) { throw 'element_id, name or automation_id is required.' }
  [void](Observe ([pscustomobject]@{ window_title = $p.window_title; process_name = $p.process_name; window_handle = $p.window_handle; max_elements = 300 }))
  foreach ($el in $script:elements.Values) {
    if ($name -and $el.Current.Name -ne $name) { continue }
    if ($auto -and $el.Current.AutomationId -ne $auto) { continue }
    return $el
  }
  throw "Element not found: $name $auto"
}
function Click-Element($el) {
  $r = $el.Current.BoundingRectangle
  if ($r.IsEmpty) { throw 'Element has no on-screen position.' }
  [MikiWin]::MoveCursor([int]($r.X + $r.Width / 2), [int]($r.Y + $r.Height / 2))
  [MikiWin]::Mouse(2, 0); [MikiWin]::Mouse(4, 0)
}

function Invoke-Method($method, $p) {
  if (@('invoke', 'set_text', 'focus', 'focus_or_reuse', 'launch', 'terminate_app', 'clipboard') -contains $method) { [MikiWin]::Guard() }
  switch ($method) {
    'safety.resume' { [MikiWin]::Resume(); return @{ resumed = $true } }
    'health' { return @{ ok = $true; os = 'windows'; display_server = 'win32'; backend = 'powershell' } }
    'screenshot' { return (Capture $p) }
    'list_displays' {
      return @{ displays = @(List-Monitors); screenshot_scale = (Get-Scale); origin_x = (Frame-OriginX); origin_y = (Frame-OriginY); monitor_id = $script:monitorId }
    }
    'move' { Move-To $p.x $p.y; return @{ x = $p.x; y = $p.y } }
    'click_at' {
      Move-To $p.x $p.y
      $f = @(Button-Flags $p.button)
      $n = 1; if ($p.double_click) { $n = 2 }
      for ($i = 0; $i -lt $n; $i++) { [MikiWin]::Mouse($f[0], 0); [MikiWin]::Mouse($f[1], 0); Start-Sleep -Milliseconds 60 }
      return @{ x = $p.x; y = $p.y; clicks = $n }
    }
    'drag' {
      Move-To $p.from_x $p.from_y
      [MikiWin]::Mouse(2, 0)
      try {
        for ($i = 1; $i -le 12; $i++) {
          Move-To ($p.from_x + ($p.to_x - $p.from_x) * $i / 12) ($p.from_y + ($p.to_y - $p.from_y) * $i / 12)
          [MikiWin]::Mouse(1, 0)
        }
      } finally { [MikiWin]::Mouse(4, 0) }
      return @{ dragged = $true }
    }
    'scroll' {
      if ($null -ne $p.x -and $null -ne $p.y) { Move-To ([int]$p.x) ([int]$p.y) }
      $n = 3; if ($p.amount) { $n = [int]$p.amount }
      $dir = 'down'; if ($p.direction) { $dir = $p.direction }
      $delta = 120; if ($dir -eq 'down' -or $dir -eq 'left') { $delta = -120 }
      $flag = 0x800; if ($dir -eq 'left' -or $dir -eq 'right') { $flag = 0x1000 }
      for ($i = 0; $i -lt $n; $i++) { [MikiWin]::Mouse($flag, $delta); Start-Sleep -Milliseconds 15 }
      return @{ direction = $dir; amount = $n }
    }
    'type' { Focus-IfRequested $p; Send-Text ([string]$p.text); return @{ chars = ([string]$p.text).Length } }
    'hotkey' { Focus-IfRequested $p; Send-Combo ([string]$p.keys); return @{ keys = $p.keys } }
    'list_windows' { Load-Assemblies; $w = @([MikiWin]::Windows() | ForEach-Object { Window-Info $_ }); return @{ windows = $w; count = $w.Count; foreground_handle = [MikiWin]::GetForegroundWindow().ToInt64() } }
    'focus' { $h = Find-Window $p; if (-not $h) { throw 'window_title, process_name or window_handle is required.' }; Focus-Window $h; return (Window-Info $h) }
    'focus_or_reuse' {
      $h = Match-Window $p
      if ($h) { Focus-Window $h; return @{ reused = $true; launched = $false; window = (Window-Info $h) } }
      if (-not $p.launch_if_missing) { return @{ reused = $false; launched = $false; window = $null } }
      $name = [string]$p.name; if (-not $name) { $name = [string]$p.application_name }
      if (-not $name) { return @{ reused = $false; launched = $false; window = $null } }
      $app = Get-StartApps | Where-Object { $_.Name -eq $name -or $_.AppID -eq $name } | Select-Object -First 1
      if (-not $app) { $app = Get-StartApps | Where-Object { $_.Name.IndexOf($name, [StringComparison]::OrdinalIgnoreCase) -ge 0 } | Select-Object -First 1 }
      if ($app) { Start-Process explorer.exe ('shell:AppsFolder\' + $app.AppID); return @{ reused = $false; launched = $true; name = $app.Name } }
      Start-Process -FilePath $name
      return @{ reused = $false; launched = $true; name = $name }
    }
    'observe' { return (Observe $p) }
    'invoke' {
      $el = Find-Element $p
      $pattern = $null
      if ($el.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern, [ref]$pattern)) { $pattern.Invoke() }
      elseif ($el.TryGetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern, [ref]$pattern)) { $pattern.Select() }
      elseif ($el.TryGetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern, [ref]$pattern)) { $pattern.Toggle() }
      else { Click-Element $el }
      return @{ invoked = $el.Current.Name }
    }
    'set_text' {
      $el = Find-Element $p
      $pattern = $null
      if ($el.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$pattern) -and -not $pattern.Current.IsReadOnly) { $pattern.SetValue([string]$p.text) }
      else { Click-Element $el; Send-Combo 'ctrl+a'; Send-Text ([string]$p.text) }
      return @{ set = $true }
    }
    'clipboard' {
      Load-Assemblies
      $action = 'get'; if ($p.action) { $action = $p.action } elseif ($p.text) { $action = 'set' }
      if ($action -eq 'set') { [System.Windows.Forms.Clipboard]::SetText([string]$p.text); return @{ set = $true } }
      if ($action -eq 'clear') { [System.Windows.Forms.Clipboard]::Clear(); return @{ cleared = $true } }
      return @{ text = [System.Windows.Forms.Clipboard]::GetText() }
    }
    'launch' {
      $name = [string]$p.name
      if (-not $p.force_new_window -and $name) {
        $existing = Match-Window @{ window_title = $name }
        if (-not $existing) { $existing = Match-Window @{ process_name = $name } }
        if ($existing) { Focus-Window $existing; return @{ launched = $false; reused = $true; window = (Window-Info $existing) } }
      }
      $app = Get-StartApps | Where-Object { $_.Name -eq $name -or $_.AppID -eq $name } | Select-Object -First 1
      if (-not $app) { $app = Get-StartApps | Where-Object { $_.Name.IndexOf($name, [StringComparison]::OrdinalIgnoreCase) -ge 0 } | Select-Object -First 1 }
      if ($app) { Start-Process explorer.exe ('shell:AppsFolder\' + $app.AppID); return @{ launched = $true; name = $app.Name } }
      Start-Process -FilePath $name
      return @{ launched = $true; name = $name }
    }
    'terminate_app' {
      if ($p.pid) { Stop-Process -Id ([int]$p.pid) -Force } elseif ($p.process_name) { Stop-Process -Name ([string]$p.process_name -replace '\.exe$', '') -Force } else { throw 'pid or process_name is required.' }
      return @{ terminated = $true }
    }
    'list_processes' { $l = @(Get-Process | Select-Object -First 300 | ForEach-Object { @{ pid = $_.Id; name = $_.ProcessName; title = $_.MainWindowTitle } }); return @{ processes = $l; count = $l.Count } }
    'get_system_info' { return @{ os = [Environment]::OSVersion.VersionString; machine = [Environment]::MachineName; processors = [Environment]::ProcessorCount; screen_width = (Screen-Width); screen_height = (Screen-Height) } }
    default { throw "Unknown method: $method" }
  }
}

$utf8 = New-Object System.Text.UTF8Encoding $false
$reader = New-Object System.IO.StreamReader ([Console]::OpenStandardInput()), $utf8
$writer = New-Object System.IO.StreamWriter ([Console]::OpenStandardOutput()), $utf8
$writer.AutoFlush = $true
while ($null -ne ($line = $reader.ReadLine())) {
  if (-not $line.Trim()) { continue }
  $req = $null
  try {
    $req = $line | ConvertFrom-Json
    if ($req.method -eq 'shutdown') { break }
    $reply = @{ jsonrpc = '2.0'; id = $req.id; result = (Invoke-Method $req.method $req.params) }
  } catch {
    $reply = @{ jsonrpc = '2.0'; id = $req.id; error = @{ code = -32000; message = $_.Exception.Message } }
  }
  $writer.WriteLine((ConvertTo-Json -InputObject $reply -Depth 8 -Compress))
}
`;
