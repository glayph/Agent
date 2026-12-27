use serde::Serialize;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};
use tokio::sync::broadcast;

pub const DOUBLE_ESC_WINDOW_MS: u64 = 1_000;
pub const HUMAN_MOUSE_DEADBAND_PX: f64 = 12.0;

#[derive(Debug, Clone, Serialize)]
pub struct SafetyEvent {
    pub state: &'static str,
    pub reason: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub delta_px: Option<f64>,
    pub ts_ms: u64,
}

#[derive(Debug, Clone, Serialize)]
pub struct SafetyStatus {
    pub paused: bool,
    pub killed: bool,
    pub action_batch_active: bool,
    pub last_event_ms: u64,
    pub hook_mode: &'static str,
}

pub struct SafetyState {
    paused: AtomicBool,
    killed: AtomicBool,
    action_batch_active: AtomicBool,
    last_esc_ms: AtomicU64,
    has_last_mouse: AtomicBool,
    last_mouse_packed: AtomicU64,
    last_event_ms: AtomicU64,
    tx: broadcast::Sender<SafetyEvent>,
}

impl SafetyState {
    pub fn new() -> Arc<Self> {
        let (tx, _) = broadcast::channel(32);
        Arc::new(Self {
            paused: AtomicBool::new(false),
            killed: AtomicBool::new(false),
            action_batch_active: AtomicBool::new(false),
            last_esc_ms: AtomicU64::new(0),
            has_last_mouse: AtomicBool::new(false),
            last_mouse_packed: AtomicU64::new(0),
            last_event_ms: AtomicU64::new(0),
            tx,
        })
    }

    pub fn subscribe(&self) -> broadcast::Receiver<SafetyEvent> {
        self.tx.subscribe()
    }

    fn now_ms() -> u64 {
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_millis() as u64)
            .unwrap_or(0)
    }

    fn pack_point(x: i32, y: i32) -> u64 {
        ((x as u32 as u64) << 32) | (y as u32 as u64)
    }

    fn unpack_point(v: u64) -> (i32, i32) {
        ((v >> 32) as i32, (v & 0xFFFF_FFFF) as i32)
    }

    pub fn set_action_batch_active(&self, active: bool) {
        self.action_batch_active.store(active, Ordering::SeqCst);
    }

    /// Record a verified physical Escape key press (synthetic events must be filtered upstream).
    pub fn record_physical_escape(&self) {
        let now = Self::now_ms();
        let prev = self.last_esc_ms.swap(now, Ordering::SeqCst);
        if prev > 0 && now.saturating_sub(prev) <= DOUBLE_ESC_WINDOW_MS {
            self.kill("double_esc");
        }
    }

    /// Record a verified physical pointer movement (synthetic events must be filtered upstream).
    pub fn record_physical_mouse(&self, x: i32, y: i32) {
        let packed = Self::pack_point(x, y);
        let had_prev = self.has_last_mouse.swap(true, Ordering::SeqCst);
        let prev_packed = self.last_mouse_packed.swap(packed, Ordering::SeqCst);
        if !had_prev || !self.action_batch_active.load(Ordering::SeqCst) {
            return;
        }
        let (px, py) = Self::unpack_point(prev_packed);
        let delta = (x as f64 - px as f64).hypot(y as f64 - py as f64);
        if delta > HUMAN_MOUSE_DEADBAND_PX {
            self.pause("human_mouse", Some(delta));
        }
    }

    pub fn pause(&self, reason: &'static str, delta_px: Option<f64>) {
        let ts_ms = Self::now_ms();
        self.paused.store(true, Ordering::SeqCst);
        self.last_event_ms.store(ts_ms, Ordering::SeqCst);
        let _ = self.tx.send(SafetyEvent {
            state: "paused",
            reason,
            delta_px,
            ts_ms,
        });
    }

    pub fn kill(&self, reason: &'static str) {
        let ts_ms = Self::now_ms();
        self.killed.store(true, Ordering::SeqCst);
        self.paused.store(true, Ordering::SeqCst);
        self.last_event_ms.store(ts_ms, Ordering::SeqCst);
        let _ = self.tx.send(SafetyEvent {
            state: "killed",
            reason,
            delta_px: None,
            ts_ms,
        });
    }

    pub fn resume(&self) -> Result<(), &'static str> {
        if self.killed.load(Ordering::SeqCst) {
            return Err("Daemon was killed via safety latch; restart session to clear.");
        }
        self.paused.store(false, Ordering::SeqCst);
        self.last_event_ms.store(Self::now_ms(), Ordering::SeqCst);
        Ok(())
    }

    pub fn check_action_allowed(&self) -> Result<(), &'static str> {
        if self.killed.load(Ordering::SeqCst) {
            return Err("killed");
        }
        if self.paused.load(Ordering::SeqCst) {
            return Err("paused");
        }
        Ok(())
    }

    pub fn status(&self) -> SafetyStatus {
        SafetyStatus {
            paused: self.paused.load(Ordering::SeqCst),
            killed: self.killed.load(Ordering::SeqCst),
            action_batch_active: self.action_batch_active.load(Ordering::SeqCst),
            last_event_ms: self.last_event_ms.load(Ordering::SeqCst),
            hook_mode: detect_hook_mode(),
        }
    }
}

pub fn detect_hook_mode() -> &'static str {
    #[cfg(target_os = "windows")]
    {
        return "native-win32-ll-hook";
    }
    #[cfg(target_os = "macos")]
    {
        return "native-cgeventtap";
    }
    #[cfg(target_os = "linux")]
    {
        if std::env::var_os("WAYLAND_DISPLAY").is_some() && std::env::var_os("DISPLAY").is_none() {
            return "evdev-opt-in";
        }
        return "x11-xinput2";
    }
    #[allow(unreachable_code)]
    "degraded"
}
