use serde::{Deserialize, Serialize};
use serde_json::Value;

/// Magic constant stamped on synthetic OS input events so global safety hooks
/// never self-trigger on Miki's own actions.
pub const MIKI_SYNTHETIC_MAGIC: isize = 0x4D49_4B49; // "MIKI"

pub const ERR_PERMISSION_DENIED: i32 = -32001;
pub const ERR_SAFETY_PAUSED: i32 = -32002;
pub const ERR_SAFETY_KILLED: i32 = -32003;
pub const ERR_ELEVATED_WINDOW: i32 = -32004;
pub const ERR_INVALID_PARAMS: i32 = -32602;
pub const ERR_METHOD_NOT_FOUND: i32 = -32601;
pub const ERR_INTERNAL: i32 = -32603;

#[derive(Debug, Deserialize)]
pub struct RpcRequest {
    pub jsonrpc: String,
    #[serde(default)]
    pub id: Option<Value>,
    pub method: String,
    #[serde(default)]
    pub params: Value,
}

#[derive(Debug, Serialize)]
pub struct RpcError {
    pub code: i32,
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub data: Option<Value>,
}

#[derive(Debug, Serialize)]
pub struct RpcResponse {
    pub jsonrpc: &'static str,
    pub id: Value,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub result: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<RpcError>,
}

#[derive(Debug, Serialize)]
pub struct RpcNotification {
    pub jsonrpc: &'static str,
    pub method: &'static str,
    pub params: Value,
}

impl RpcResponse {
    pub fn ok(id: Value, result: Value) -> Self {
        Self {
            jsonrpc: "2.0",
            id,
            result: Some(result),
            error: None,
        }
    }

    pub fn err(id: Value, code: i32, message: impl Into<String>) -> Self {
        Self {
            jsonrpc: "2.0",
            id,
            result: None,
            error: Some(RpcError {
                code,
                message: message.into(),
                data: None,
            }),
        }
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct DisplayInfo {
    pub id: String,
    pub name: String,
    pub width: u32,
    pub height: u32,
    pub scale_factor: f64,
    pub x: i32,
    pub y: i32,
    pub primary: bool,
}

#[derive(Debug, Clone, Deserialize)]
pub struct CaptureParams {
    #[serde(default)]
    pub display_id: Option<String>,
    #[serde(default = "default_max_edge")]
    pub max_edge: u32,
    #[serde(default = "default_format")]
    pub format: String,
    #[serde(default = "default_quality")]
    pub quality: u8,
    #[serde(default = "default_true")]
    pub only_if_changed: bool,
    #[serde(default = "default_diff_threshold")]
    pub diff_threshold: f32,
}

fn default_max_edge() -> u32 {
    1280
}
fn default_format() -> String {
    "webp".to_string()
}
fn default_quality() -> u8 {
    75
}
fn default_true() -> bool {
    true
}
fn default_diff_threshold() -> f32 {
    0.015
}

#[derive(Debug, Clone, Serialize)]
pub struct CaptureResult {
    pub changed: bool,
    pub frame_id: u64,
    pub width: u32,
    pub height: u32,
    pub scale_factor: f64,
    pub diff_score: f32,
    pub frame_hash: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub mime: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub data_b64: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct ClickParams {
    pub x: i32,
    pub y: i32,
    #[serde(default = "default_button")]
    pub button: String,
    #[serde(default = "default_count")]
    pub count: u8,
}

fn default_button() -> String {
    "left".to_string()
}
fn default_count() -> u8 {
    1
}

#[derive(Debug, Clone, Deserialize)]
pub struct MoveParams {
    pub x: i32,
    pub y: i32,
}

#[derive(Debug, Clone, Deserialize)]
pub struct DragParams {
    pub x1: i32,
    pub y1: i32,
    pub x2: i32,
    pub y2: i32,
    #[serde(default = "default_button")]
    pub button: String,
    #[serde(default = "default_drag_ms")]
    pub duration_ms: u64,
}

fn default_drag_ms() -> u64 {
    180
}

#[derive(Debug, Clone, Deserialize)]
pub struct ScrollParams {
    pub x: i32,
    pub y: i32,
    #[serde(default)]
    pub dx: i32,
    #[serde(default)]
    pub dy: i32,
}

#[derive(Debug, Clone, Deserialize)]
pub struct TypeTextParams {
    pub text: String,
}

#[derive(Debug, Clone, Deserialize)]
pub struct KeyComboParams {
    pub keys: Vec<String>,
}
