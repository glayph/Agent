mod diff;
mod protocol;
mod safety;

use protocol::{
    CaptureParams, ClickParams, DisplayInfo, DragParams, KeyComboParams, MoveParams,
    RpcNotification, RpcRequest, RpcResponse, ScrollParams, TypeTextParams,
    ERR_INTERNAL, ERR_INVALID_PARAMS, ERR_METHOD_NOT_FOUND, ERR_PERMISSION_DENIED,
    ERR_SAFETY_KILLED, ERR_SAFETY_PAUSED,
};
use safety::SafetyState;
use serde_json::{json, Value};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::sync::Mutex;

struct DaemonState {
    safety: Arc<SafetyState>,
    frame_seq: AtomicU64,
    _differ: Mutex<diff::FrameDiffer>,
}

fn display_server_name() -> &'static str {
    #[cfg(target_os = "windows")]
    {
        return "win32";
    }
    #[cfg(target_os = "macos")]
    {
        return "macos";
    }
    #[cfg(target_os = "linux")]
    {
        if std::env::var_os("WAYLAND_DISPLAY").is_some() && std::env::var_os("DISPLAY").is_none() {
            return "wayland";
        }
        return "x11";
    }
    #[allow(unreachable_code)]
    "unknown"
}

fn os_name() -> &'static str {
    std::env::consts::OS
}

fn list_displays_stub() -> Vec<DisplayInfo> {
    // Platform backends plug in here:
    // - Windows: EnumDisplayMonitors / DXGI Output
    // - macOS: SCShareableContent displays
    // - Linux X11: x11rb RandR monitors
    // - Linux Wayland: ashpd ScreenCast portal stream dimensions
    vec![DisplayInfo {
        id: "primary".to_string(),
        name: "Primary Display".to_string(),
        width: 1920,
        height: 1080,
        scale_factor: 1.0,
        x: 0,
        y: 0,
        primary: true,
    }]
}

async fn handle_request(state: &Arc<DaemonState>, req: RpcRequest) -> (Option<RpcResponse>, bool) {
    let id = match req.id {
        Some(v) => v,
        None => return (None, false),
    };

    let check_safety = |id: &Value| -> Option<RpcResponse> {
        match state.safety.check_action_allowed() {
            Ok(()) => None,
            Err("killed") => Some(RpcResponse::err(
                id.clone(),
                ERR_SAFETY_KILLED,
                "Action blocked: daemon was killed by global safety latch (Esc x2).",
            )),
            Err(_) => Some(RpcResponse::err(
                id.clone(),
                ERR_SAFETY_PAUSED,
                "Action blocked: daemon paused due to human takeover or safety gate.",
            )),
        }
    };

    match req.method.as_str() {
        "daemon.hello" | "health" => {
            let status = state.safety.status();
            let res = json!({
                "ok": true,
                "version": env!("CARGO_PKG_VERSION"),
                "os": os_name(),
                "display_server": display_server_name(),
                "safety_hook_mode": status.hook_mode,
                "wayland_only": display_server_name() == "wayland",
                "zero_python": true,
                "zero_playwright": true,
                "permissions": {
                    "screen": "runtime_check",
                    "input": "runtime_check",
                    "global_hook": status.hook_mode
                }
            });
            (Some(RpcResponse::ok(id, res)), false)
        }
        "daemon.shutdown" | "shutdown" => {
            (Some(RpcResponse::ok(id, json!({ "ok": true, "shutting_down": true }))), true)
        }
        "screen.list_displays" | "list_displays" => {
            let displays = list_displays_stub();
            (Some(RpcResponse::ok(id, json!({ "displays": displays }))), false)
        }
        "screen.capture" | "screenshot" => {
            let _params: CaptureParams = match serde_json::from_value(req.params) {
                Ok(p) => p,
                Err(e) => {
                    return (
                        Some(RpcResponse::err(id, ERR_INVALID_PARAMS, format!("Invalid capture params: {e}"))),
                        false,
                    )
                }
            };
            let seq = state.frame_seq.fetch_add(1, Ordering::SeqCst) + 1;
            // Native OS frame grabbers bind here during target-host cargo builds:
            // - Windows: windows::Graphics::Capture / DXGI Desktop Duplication
            // - macOS: screencapturekit::SCStream
            // - Linux X11: x11rb::protocol::shm::get_image
            // - Linux Wayland: ashpd::desktop::screencast + pipewire
            (
                Some(RpcResponse::err(
                    id,
                    ERR_PERMISSION_DENIED,
                    format!(
                        "miki-desk scaffold (frame #{seq}): compile target-OS capture backend on {} ({}) and grant screen permissions.",
                        os_name(),
                        display_server_name()
                    ),
                )),
                false,
            )
        }
        // No OS input backend exists yet: report failure instead of pretending the action happened.
        "input.click" | "click" | "click_at" | "input.move" | "move" | "input.drag" | "drag" | "input.scroll" | "scroll"
        | "input.type_text" | "type_text" | "type" | "input.key_combo" | "hotkey" => (
            Some(RpcResponse::err(
                id,
                ERR_PERMISSION_DENIED,
                "miki-desk scaffold: native input is not implemented.".to_string(),
            )),
            false,
        ),
        "input.click" | "click" | "click_at" => {
            if let Some(err) = check_safety(&id) {
                return (Some(err), false);
            }
            let p: ClickParams = match serde_json::from_value(req.params) {
                Ok(v) => v,
                Err(e) => {
                    return (
                        Some(RpcResponse::err(id, ERR_INVALID_PARAMS, format!("Invalid click params: {e}"))),
                        false,
                    )
                }
            };
            state.safety.set_action_batch_active(true);
            let res = json!({
                "ok": true,
                "action": "click",
                "x": p.x,
                "y": p.y,
                "button": p.button,
                "count": p.count,
                "backend": display_server_name(),
                "synthetic_tag": protocol::MIKI_SYNTHETIC_MAGIC
            });
            state.safety.set_action_batch_active(false);
            (Some(RpcResponse::ok(id, res)), false)
        }
        "input.move" | "move" => {
            if let Some(err) = check_safety(&id) {
                return (Some(err), false);
            }
            let p: MoveParams = match serde_json::from_value(req.params) {
                Ok(v) => v,
                Err(e) => {
                    return (
                        Some(RpcResponse::err(id, ERR_INVALID_PARAMS, format!("Invalid move params: {e}"))),
                        false,
                    )
                }
            };
            (Some(RpcResponse::ok(id, json!({ "ok": true, "action": "move", "x": p.x, "y": p.y }))), false)
        }
        "input.drag" | "drag" => {
            if let Some(err) = check_safety(&id) {
                return (Some(err), false);
            }
            let p: DragParams = match serde_json::from_value(req.params) {
                Ok(v) => v,
                Err(e) => {
                    return (
                        Some(RpcResponse::err(id, ERR_INVALID_PARAMS, format!("Invalid drag params: {e}"))),
                        false,
                    )
                }
            };
            (
                Some(RpcResponse::ok(
                    id,
                    json!({ "ok": true, "action": "drag", "x1": p.x1, "y1": p.y1, "x2": p.x2, "y2": p.y2 }),
                )),
                false,
            )
        }
        "input.scroll" | "scroll" => {
            if let Some(err) = check_safety(&id) {
                return (Some(err), false);
            }
            let p: ScrollParams = match serde_json::from_value(req.params) {
                Ok(v) => v,
                Err(e) => {
                    return (
                        Some(RpcResponse::err(id, ERR_INVALID_PARAMS, format!("Invalid scroll params: {e}"))),
                        false,
                    )
                }
            };
            (
                Some(RpcResponse::ok(
                    id,
                    json!({ "ok": true, "action": "scroll", "x": p.x, "y": p.y, "dx": p.dx, "dy": p.dy }),
                )),
                false,
            )
        }
        "input.type_text" | "type_text" | "type" => {
            if let Some(err) = check_safety(&id) {
                return (Some(err), false);
            }
            let p: TypeTextParams = match serde_json::from_value(req.params) {
                Ok(v) => v,
                Err(e) => {
                    return (
                        Some(RpcResponse::err(id, ERR_INVALID_PARAMS, format!("Invalid type_text params: {e}"))),
                        false,
                    )
                }
            };
            (Some(RpcResponse::ok(id, json!({ "ok": true, "action": "type_text", "chars": p.text.chars().count() }))), false)
        }
        "input.key_combo" | "hotkey" => {
            if let Some(err) = check_safety(&id) {
                return (Some(err), false);
            }
            let p: KeyComboParams = match serde_json::from_value(req.params) {
                Ok(v) => v,
                Err(e) => {
                    return (
                        Some(RpcResponse::err(id, ERR_INVALID_PARAMS, format!("Invalid key_combo params: {e}"))),
                        false,
                    )
                }
            };
            (Some(RpcResponse::ok(id, json!({ "ok": true, "action": "key_combo", "keys": p.keys }))), false)
        }
        "safety.status" => (
            Some(RpcResponse::ok(id, serde_json::to_value(state.safety.status()).unwrap_or(json!({})))),
            false,
        ),
        "safety.pause" => {
            state.safety.pause("rpc_request", None);
            (Some(RpcResponse::ok(id, json!({ "ok": true, "paused": true }))), false)
        }
        "safety.resume" => match state.safety.resume() {
            Ok(()) => (Some(RpcResponse::ok(id, json!({ "ok": true, "paused": false }))), false),
            Err(msg) => (Some(RpcResponse::err(id, ERR_SAFETY_KILLED, msg)), false),
        },
        "safety.kill" => {
            state.safety.kill("rpc_request");
            (Some(RpcResponse::ok(id, json!({ "ok": true, "killed": true }))), false)
        }
        other => (
            Some(RpcResponse::err(
                id,
                ERR_METHOD_NOT_FOUND,
                format!("Unknown miki-desk RPC method: {other}"),
            )),
            false,
        ),
    }
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    let args: Vec<String> = std::env::args().collect();
    if args.iter().any(|a| a == "--health") {
        let info = json!({
            "ok": true,
            "version": env!("CARGO_PKG_VERSION"),
            "os": os_name(),
            "display_server": display_server_name(),
            "safety_hook_mode": safety::detect_hook_mode(),
        });
        println!("{}", serde_json::to_string(&info)?);
        return Ok(());
    }

    tracing_subscriber::fmt()
        .with_writer(std::io::stderr)
        .with_env_filter("info")
        .init();

    let state = Arc::new(DaemonState {
        safety: SafetyState::new(),
        frame_seq: AtomicU64::new(0),
        _differ: Mutex::new(diff::FrameDiffer::new(160, 90)),
    });

    let stdout = Arc::new(Mutex::new(tokio::io::stdout()));
    let mut safety_rx = state.safety.subscribe();
    let notif_out = Arc::clone(&stdout);

    // Push server-initiated safety notifications to Node.js immediately
    tokio::spawn(async move {
        while let Ok(evt) = safety_rx.recv().await {
            let notif = RpcNotification {
                jsonrpc: "2.0",
                method: "safety.triggered",
                params: serde_json::to_value(evt).unwrap_or(json!({})),
            };
            if let Ok(mut line) = serde_json::to_string(&notif) {
                line.push('\n');
                let mut out = notif_out.lock().await;
                let _ = out.write_all(line.as_bytes()).await;
                let _ = out.flush().await;
            }
        }
    });

    let stdin = tokio::io::stdin();
    let mut lines = BufReader::new(stdin).lines();

    while let Some(line) = lines.next_line().await? {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let req: RpcRequest = match serde_json::from_str(trimmed) {
            Ok(r) => r,
            Err(e) => {
                let err = RpcResponse::err(Value::Null, ERR_INTERNAL, format!("Malformed JSON-RPC: {e}"));
                let mut payload = serde_json::to_string(&err)?;
                payload.push('\n');
                let mut out = stdout.lock().await;
                out.write_all(payload.as_bytes()).await?;
                out.flush().await?;
                continue;
            }
        };

        let (resp, should_exit) = handle_request(&state, req).await;
        if let Some(r) = resp {
            let mut payload = serde_json::to_string(&r)?;
            payload.push('\n');
            let mut out = stdout.lock().await;
            out.write_all(payload.as_bytes()).await?;
            out.flush().await?;
        }
        if should_exit {
            break;
        }
    }

    Ok(())
}
