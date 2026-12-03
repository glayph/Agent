import { GatewayBackendError, launcherFetch } from "@/api/http"
import { refreshGatewayState } from "@/store/gateway"

// API client for model list management.

export interface LocalLlamaModelConfig {
  runtime: "llama.cpp"
  model_path?: string
  model_format: "gguf"
  context_size?: number
  gpu_layers?: number | "auto"
  batch_size?: number
  ubatch_size?: number
  threads?: number
  temperature?: number
  top_p?: number
  top_k?: number
  min_p?: number
  seed?: number
  chat_template?: string
  use_mmap?: boolean
  use_mlock?: boolean
  flash_attention?: boolean
  enabled: boolean
  auto_start?: boolean
  executable_path?: string
  port?: number
  allowed_model_dirs?: string[]
}

export interface LocalRuntimeHealth {
  provider: "llama.cpp"
  ready: boolean
  configured: boolean
  executable_available: boolean
  pid?: number
  port?: number
  base_url?: string
  model?: string
  model_path?: string
  last_error?: string
}

export interface ModelInfo {
  index: number
  model_name: string
  provider?: string
  model: string
  /** Provider-facing canonical identity; model_name remains the UI label. */
  runtime_model?: string
  api_base?: string
  api_key: string
  api_key_set?: boolean
  /** Why the model cannot run yet (missing/invalid key, disabled); absent when it can. */
  status_reason?: string
  proxy?: string
  auth_method?: string
  // Advanced fields
  connect_mode?: string
  workspace?: string
  rpm?: number
  max_tokens_field?: string
  request_timeout?: number
  thinking_level?: string
  tool_schema_transform?: string
  streaming?: {
    enabled?: boolean
  }
  extra_body?: Record<string, unknown>
  custom_headers?: Record<string, string>
  local?: LocalLlamaModelConfig
  local_runtime?: LocalRuntimeHealth
  capability_warning?: string
  // Meta
  enabled: boolean
  available: boolean
  status: "available" | "configured" | "unconfigured" | "unreachable"
  is_default: boolean
  is_virtual: boolean
  default_model_allowed?: boolean
}

export interface ModelProviderPluginInfo {
  id: string
  api_version: string
  version: string
  display_name: string
  source: "builtin" | "external"
  readiness: "ready" | "metadata_only" | "incompatible" | "rejected"
  reason?: string
  auth_mode: string
  model_prefixes: string[]
  capabilities: {
    chat: boolean
    tools: boolean
    streaming: boolean
    vision: boolean
    local: boolean
  }
}

export interface ModelProviderOption {
  id: string
  display_name?: string
  icon_slug?: string
  domain?: string
  default_api_base: string
  empty_api_key_allowed: boolean
  create_allowed: boolean
  default_model_allowed: boolean
  supports_fetch?: boolean
  default_auth_method?: string
  auth_method_locked?: boolean
  local?: boolean
  priority?: number
  common_models?: string[]
  aliases?: string[]
  plugin?: ModelProviderPluginInfo
}

/** Live resolution of the model chat will actually run, computed by the backend (single source of truth). */
interface ModelResolution {
  configured: boolean
  source: "stored" | "env" | "none"
  model: string
  model_name: string
  provider: string
  api_base: string
  is_default: boolean
  key_status: "valid" | "missing" | "malformed" | "placeholder" | "not_required"
  reason?: string
  matched_requested?: boolean
  availability?: { reachable: boolean; status?: number; state: string; detail?: string }
}

interface ModelsListResponse {
  resolved?: ModelResolution
  models: ModelInfo[]
  total: number
  default_model: string
  /** Stable database row id; unlike model_name this remains unambiguous when names repeat. */
  default_model_index?: number | null
  model_config_version?: number
  provider_options: ModelProviderOption[]
}

interface ModelActionResponse {
  status: string
  index?: number
  default_model?: string
  gateway_restart_required?: boolean
  runtime_apply_status?: string
  runtime_apply_error?: string
  pending_restart_fields?: string[]
  /** A default change is applied to new runs; active runs keep their model snapshot. */
  applies?: "next_run"
  active_runs?: number
  model_config_version?: number
}

const BASE_URL = ""

class ModelApiError extends Error {
  readonly category: "frontend_network" | "backend_api"
  readonly status?: number
  readonly providerCategory?: TestModelResponse["error_category"]

  constructor(
    message: string,
    category: "frontend_network" | "backend_api",
    status?: number,
    providerCategory?: TestModelResponse["error_category"],
  ) {
    super(message)
    this.category = category
    this.status = status
    this.providerCategory = providerCategory
    this.name = "ModelApiError"
  }
}

async function request<T>(path: string, options?: RequestInit): Promise<T> {
  let res: Response
  try {
    res = await launcherFetch(`${BASE_URL}${path}`, options)
  } catch (error) {
    if (error instanceof GatewayBackendError) {
      throw new ModelApiError(error.message, "backend_api", undefined, "backend_api")
    }
    throw new ModelApiError(
      `Frontend/network error: ${error instanceof Error ? error.message : String(error)}`,
      "frontend_network",
    )
  }
  if (!res.ok) {
    const detail = await res.json().catch(() => null) as { error?: string; error_category?: TestModelResponse["error_category"] } | null
    const category = detail?.error_category || "backend_api"
    const message =
      detail?.error ||
      `Backend/API error: ${res.status} ${res.statusText}`
    throw new ModelApiError(message, "backend_api", res.status, category)
  }
  return res.json() as Promise<T>
}


export async function getModels(): Promise<ModelsListResponse> {
  return request<ModelsListResponse>("/api/models")
}

/** The saved API key of one model (authenticated owner view); empty when none is stored. */
export async function getModelSecret(index: number): Promise<string> {
  const response = await request<{ api_key?: string }>(
    `/api/models/${index}/secret`,
  )
  return response.api_key ?? ""
}

export async function addModel(
  model: Partial<ModelInfo>,
): Promise<ModelActionResponse> {
  return request<ModelActionResponse>("/api/models", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(model),
  })
}

/** Payload for model update. null means explicit clear of optional field. */
export type ModelUpdatePayload = {
  [K in keyof ModelInfo]?: ModelInfo[K] | null
} & {
  clear_api_key?: boolean
}

export async function updateModel(
  index: number,
  model: ModelUpdatePayload,
): Promise<ModelActionResponse> {
  return request<ModelActionResponse>(`/api/models/${index}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(model),
  })
}

export async function deleteModel(index: number): Promise<ModelActionResponse> {
  return request<ModelActionResponse>(`/api/models/${index}`, {
    method: "DELETE",
  })
}

export async function setDefaultModel(
  modelNameOrIndex: string | number,
  selectionRequest?: { clientId?: string; sequence?: number },
): Promise<ModelActionResponse> {
  // The parameter must not be called `request`: it would shadow the HTTP helper used below.
  const selection = {
    ...(typeof modelNameOrIndex === "number" ? { model_index: modelNameOrIndex } : { model_name: modelNameOrIndex }),
    ...(selectionRequest?.clientId ? { client_id: selectionRequest.clientId } : {}),
    ...(selectionRequest?.sequence ? { request_sequence: selectionRequest.sequence } : {}),
  }
  const response = await request<ModelActionResponse>("/api/models/default", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(selection),
  })

  await refreshGatewayState()
  return response
}

export interface TestModelResponse {
  success: boolean
  latency_ms: number
  status: string
  readiness_status?: string
  verification_level?: "catalog" | "runtime_ready" | "completion" | "tools"
  completion_tested?: boolean
  tools_tested?: boolean
  dry_run_executed?: boolean
  final_response_received?: boolean
  provider?: string
  model?: string
  tool_name?: string
  response_shape?: {
    choiceCount: number
    contentPresent: boolean
    finishReason?: string | null
  }
  correlation_id?: string
  error_category?:
    | "provider_api_key"
    | "provider_authorization"
    | "provider_entitlement"
    | "provider_rate_limit"
    | "model_not_found"
    | "provider_bad_request"
    | "provider_unavailable"
    | "local_model_unavailable"
    | "upstream_provider_error"
    | "provider_network"
    | "frontend_network"
    | "backend_api"
  error?: string
}

export type ToolHealthResponse = TestModelResponse

export async function testModel(index: number): Promise<TestModelResponse> {
  return request<TestModelResponse>(`/api/models/${index}/test`, {
    method: "POST",
  })
}

export interface TestModelInlineRequest {
  provider: string
  model: string
  api_base?: string
  api_key?: string
  auth_method?: string
  model_index?: number
}

export async function testModelInline(
  params: TestModelInlineRequest,
): Promise<TestModelResponse> {
  return request<TestModelResponse>("/api/models/test-inline", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
  })
}

export async function testModelTools(
  index: number,
): Promise<ToolHealthResponse> {
  return request<ToolHealthResponse>(`/api/models/${index}/test-tools`, {
    method: "POST",
  })
}

export async function testModelToolsInline(
  params: TestModelInlineRequest,
): Promise<ToolHealthResponse> {
  return request<ToolHealthResponse>("/api/models/test-tools-inline", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
  })
}

export interface UpstreamModel {
  id: string
  owned_by?: string
  extra?: Record<string, unknown>
}

export interface FetchModelsRequest {
  provider: string
  api_key?: string
  api_base?: string
  model_index?: number
}

export interface FetchModelsResponse {
  models: UpstreamModel[]
  total: number
}

export async function fetchUpstreamModels(
  req: FetchModelsRequest,
): Promise<FetchModelsResponse> {
  return request<FetchModelsResponse>("/api/models/fetch", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(req),
  })
}

// --- Model Catalog API ---

export interface CatalogModel {
  id: string
  owned_by?: string
  extra?: Record<string, unknown>
}

export interface CatalogEntry {
  id: string
  provider: string
  api_base: string
  api_key_mask: string
  models: CatalogModel[]
  fetched_at: string
}

interface CatalogListResponse {
  entries: CatalogEntry[]
  total: number
}

export async function getCatalogs(): Promise<CatalogListResponse> {
  return request<CatalogListResponse>("/api/models/catalog")
}

export async function deleteCatalog(id: string): Promise<void> {
  await request<Record<string, never>>(
    `/api/models/catalog/${encodeURIComponent(id)}`,
    {
      method: "DELETE",
    },
  )
}

export type { ModelsListResponse, ModelActionResponse, ModelResolution }
