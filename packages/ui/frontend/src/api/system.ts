import { launcherFetch } from "@/api/http"

export interface AutoStartStatus {
  enabled: boolean
  supported: boolean
  platform: string
  message?: string
}

function formatApiError(value: unknown): string {
  if (typeof value === "string") return value
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>
    for (const key of ["message", "detail", "error", "reason"]) {
      if (typeof record[key] === "string" && record[key].trim()) {
        return record[key] as string
      }
    }
    try {
      return JSON.stringify(value)
    } catch {
      return "Request validation failed"
    }
  }
  return String(value ?? "Request failed")
}

export interface LauncherConfig {
  port: number
  public: boolean
  allowed_cidrs: string[]
  /** Positive values are minutes. Defaults to 24 hours. */
  session_timeout_minutes?: number
  /** Explicit owner opt-in to a session with no server-side expiry. */
  session_no_expiry?: boolean
}

export interface SystemVersionInfo {
  version: string
  git_commit?: string
  build_time?: string
  go_version: string
}

export type FlowComponentStatus = "ready" | "partial" | "disabled" | "error"

export interface FlowComponent {
  id: string
  label: string
  status: FlowComponentStatus
  summary: string
  evidence: string[]
  metrics?: Record<string, number | string | boolean>
}

export interface FlowGap {
  id: string
  severity: "info" | "warning" | "error"
  title: string
  detail: string
  owner: string
}

export interface FlowStatusResponse {
  status: FlowComponentStatus
  generated_at: string
  flow_version: 1
  components: FlowComponent[]
  edges: Array<{ from: string; to: string; contract: string }>
  gaps: FlowGap[]
}

async function request<T>(path: string, options?: RequestInit): Promise<T> {
  const res = await launcherFetch(path, options)
  if (!res.ok) {
    let message = `API error: ${res.status} ${res.statusText}`
    try {
      const body = (await res.json()) as {
        error?: string
        errors?: string[]
      }
      if (Array.isArray(body.errors) && body.errors.length > 0) {
        message = body.errors.map(formatApiError).join("; ")
      } else if (typeof body.error === "string" && body.error.trim() !== "") {
        message = body.error
      }
    } catch {
      // Keep fallback error message when response body is not JSON.
    }
    throw new Error(message)
  }
  return res.json() as Promise<T>
}

export async function getAutoStartStatus(): Promise<AutoStartStatus> {
  return request<AutoStartStatus>("/api/system/autostart")
}

export async function setAutoStartEnabled(
  enabled: boolean,
): Promise<AutoStartStatus> {
  return request<AutoStartStatus>("/api/system/autostart", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ enabled }),
  })
}

export async function getLauncherConfig(): Promise<LauncherConfig> {
  return request<LauncherConfig>("/api/system/launcher-config")
}

export async function setLauncherConfig(
  payload: LauncherConfig,
): Promise<LauncherConfig> {
  return request<LauncherConfig>("/api/system/launcher-config", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  })
}

export async function getSystemVersionInfo(): Promise<SystemVersionInfo> {
  return request<SystemVersionInfo>("/api/system/version")
}

export async function getFlowStatus(): Promise<FlowStatusResponse> {
  return request<FlowStatusResponse>("/api/system/flow")
}

export interface ConfigValidationIssue { path: string; message: string; code: string }
export interface ConfigValidationResponse { valid: boolean; config: Record<string, unknown>; errors: ConfigValidationIssue[]; warnings: ConfigValidationIssue[] }
