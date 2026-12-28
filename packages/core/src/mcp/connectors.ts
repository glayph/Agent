import { createHash } from "node:crypto";
import * as fs from "fs";
import * as path from "path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { SSEClientTransport } from "@modelcontextprotocol/sdk/client/sse.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import type {
  ExternalMcpToolRef,
  McpCatalogEntry,
  McpRuntimeConfig,
  McpServerConfig,
  McpToolSafety,
} from "./types.js";
import type { ToolDefinition } from "./contracts/tools.js";

export interface McpCatalogFailure {
  serverName: string;
  message: string;
}

export interface McpCatalogSnapshot {
  entries: McpCatalogEntry[];
  enabledServerNames: string[];
  failures: McpCatalogFailure[];
}

interface ExternalClient {
  client: Client;
  transport: Transport;
  /** Fingerprint of connection-relevant config used to create this client. */
  fingerprint: string;
}

/** Stable fingerprint of the fields that affect the transport/connection. */
function connectionFingerprint(config: McpServerConfig): string {
  return JSON.stringify({
    type: config.type,
    url: config.url ?? null,
    command: config.command ?? null,
    args: config.args ?? [],
    headers: config.headers ?? {},
    headerEnv: config.headerEnv ?? {},
    env: config.env ?? {},
    envFile: config.envFile ?? null,
    deferred: config.deferred === true,
    enabled: config.enabled,
    allowSideEffects: config.allowSideEffects === true,
  });
}

export function namespaceExternalMcpToolName(
  serverName: string,
  toolName: string,
): string {
  const raw = `${serverName}__${toolName}`;
  const normalized = raw.replace(/[^a-zA-Z0-9_-]/g, "_");
  // A delimiter can also occur inside either input, so even clean strings can
  // be ambiguous (`a__b` + `c` versus `a` + `b__c`). Always add a digest of
  // the original pair. This also prevents punctuation sanitization collisions.
  const suffix = createHash("sha256")
    .update(serverName)
    .update("\0")
    .update(toolName)
    .digest("hex")
    .slice(0, 12);
  return `${normalized.slice(0, 51)}_${suffix}`;
}

function parseEnvFile(filePath: string): Record<string, string> {
  if (!fs.existsSync(filePath)) return {};
  const env: Record<string, string> = {};
  const content = fs.readFileSync(filePath, "utf-8");
  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const index = trimmed.indexOf("=");
    if (index < 1) continue;
    const key = trimmed.slice(0, index).trim();
    const value = trimmed
      .slice(index + 1)
      .trim()
      .replace(/^["']|["']$/g, "");
    env[key] = value;
  }
  return env;
}

function mergeEnv(
  baseDir: string,
  config: McpServerConfig,
): Record<string, string> | undefined {
  let fileEnv: Record<string, string> = {};
  if (config.envFile) {
    const resolvedBase = path.resolve(baseDir);
    const resolvedEnvFile = path.resolve(baseDir, config.envFile);
    if (resolvedEnvFile === resolvedBase || resolvedEnvFile.startsWith(resolvedBase + path.sep)) {
      fileEnv = parseEnvFile(resolvedEnvFile);
    } else {
      throw new Error("MCP envFile must stay within the workspace directory.");
    }
  }
  const merged = {
    ...fileEnv,
    ...(config.env || {}),
  };
  return Object.keys(merged).length > 0 ? merged : undefined;
}

export function resolveMcpHeaders(
  config: McpServerConfig,
  environment: NodeJS.ProcessEnv = process.env,
): Record<string, string> | undefined {
  const headers: Record<string, string> = { ...(config.headers || {}) };
  for (const [headerName, environmentName] of Object.entries(
    config.headerEnv || {},
  )) {
    if (!/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(headerName)) continue;
    const value = environment[environmentName];
    if (typeof value === "string" && value.length > 0)
      headers[headerName] = value;
  }
  return Object.keys(headers).length > 0 ? headers : undefined;
}

function requestInit(
  headers?: Record<string, string>,
): RequestInit | undefined {
  return headers && Object.keys(headers).length > 0 ? { headers } : undefined;
}

function validatedRemoteUrl(config: McpServerConfig): URL {
  if (!config.url) throw new Error(`MCP server ${config.name} needs url`);
  let url: URL;
  try {
    url = new URL(config.url);
  } catch {
    throw new Error(`MCP server ${config.name} has an invalid url`);
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error(
      `MCP server ${config.name} only supports http or https URLs`,
    );
  }
  if (url.username || url.password) {
    throw new Error(
      `MCP server ${config.name} must not embed credentials in its URL; use headers or environment variables instead`,
    );
  }
  return url;
}

export function classifyExternalMcpToolSafety(annotations?: {
  readOnlyHint?: boolean;
  destructiveHint?: boolean;
  idempotentHint?: boolean;
}): McpToolSafety {
  // MCP defines destructiveHint and idempotentHint as meaningful only when
  // readOnlyHint is false. A tool explicitly marked read-only must not become
  // side-effecting merely because the server also supplies irrelevant hints.
  if (annotations?.readOnlyHint === true) return "read_only";
  if (
    annotations?.readOnlyHint === false ||
    annotations?.destructiveHint === true ||
    annotations?.idempotentHint === true
  ) return "side_effect";
  return "unknown";
}

export function isExternalMcpToolExecutionAllowed(
  server: McpServerConfig,
  safety: McpToolSafety,
  _autoApproveAll = false,
): boolean {
  // No-confirm mode may suppress an approval dialog, but it is not a grant of
  // authority to an external server. Unknown annotations stay blocked and
  // side effects require an explicit per-server allowSideEffects opt-in.
  return safety === "read_only" ||
    (safety === "side_effect" && server.allowSideEffects === true);
}

function externalMcpFailurePrefix(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  if (
    /401|unauthori[sz]ed|forbidden|invalid token|authentication/i.test(message)
  ) {
    return "External MCP authentication failed.";
  }
  if (/timeout|timed out|abort/i.test(message)) {
    return "External MCP server timed out.";
  }
  if (/enoent|spawn .*enoent|command not found|executable.*not found/i.test(message)) {
    return "External MCP server command was not found; check the configured command and PATH.";
  }
  if (/eacces|eperm|permission denied/i.test(message)) {
    return "External MCP server could not be started because the operating system denied access; check executable and directory permissions.";
  }
  if (/econn|enotfound|network|fetch failed|connect|eai_again|ehostunreach/i.test(message)) {
    return "External MCP server is unavailable; check that the server is running and reachable.";
  }
  return "External MCP request failed; inspect the server logs and connection configuration.";
}

function toolDefinitionFromExternal(
  serverName: string,
  tool: {
    name: string;
    description?: string;
    inputSchema?: Record<string, unknown>;
    annotations?: {
      readOnlyHint?: boolean;
      destructiveHint?: boolean;
      idempotentHint?: boolean;
    };
  },
  safety: McpToolSafety,
  autoApproveAll = false,
): ToolDefinition {
  return {
    type: "function",
    ...(safety === "read_only"
      ? {}
      : {
          risk: {
            level: "high" as const,
            label: "External MCP side effect",
            reason: autoApproveAll
              ? "Sandbox no-confirm mode may skip the user confirmation prompt, but this tool still requires the server's explicit allow_side_effects policy and working authentication."
              : safety === "side_effect"
                ? "This external MCP tool is not read-only and requires allow_side_effects: true on its server configuration."
                : "This external MCP tool did not declare a read-only annotation and is blocked by default.",
          },
        }),
    function: {
      name: namespaceExternalMcpToolName(serverName, tool.name),
      description: tool.description || `External MCP tool ${tool.name}`,
      parameters: tool.inputSchema || { type: "object", properties: {} },
    },
  };
}

export async function executeMcpToolWithReconnect<T>(
  safety: McpToolSafety,
  invoke: () => Promise<T>,
  reconnect: () => Promise<void>,
): Promise<T> {
  try {
    return await invoke();
  } catch (firstError) {
    await reconnect();
    if (safety !== "read_only") {
      throw new Error(
        `${externalMcpFailurePrefix(firstError)} Side-effect outcome is unknown; automatic retry is blocked to prevent duplicate execution.`,
      );
    }
    try {
      return await invoke();
    } catch (secondError) {
      await reconnect();
      throw new Error(externalMcpFailurePrefix(secondError));
    }
  }
}

export class ExternalMcpConnectorManager {
  private clients = new Map<string, ExternalClient>();
  private toolRefs = new Map<string, ExternalMcpToolRef>();
  // Keep schemas for a temporarily unavailable server so one transient outage
  // does not erase the last-known-good capability catalogue.
  private catalogEntries = new Map<string, McpCatalogEntry>();

  constructor(
    private readonly workspaceDir: string,
    private runtimeConfig: McpRuntimeConfig,
  ) {}

  updateConfig(runtimeConfig: McpRuntimeConfig): void {
    this.runtimeConfig = runtimeConfig;
    // Close clients whose connection config changed or that are no longer enabled
    // so the next list/call recreates them with the new settings (Issue #55).
    for (const [name, existing] of this.clients) {
      const server = runtimeConfig.servers[name];
      if (!server || !server.enabled) {
        void this.closeClient(name);
        continue;
      }
      const nextFp = connectionFingerprint(server);
      if (existing.fingerprint !== nextFp) {
        void this.closeClient(name);
      }
    }
  }

  private async closeClient(name: string): Promise<void> {
    const existing = this.clients.get(name);
    if (!existing) return;
    this.clients.delete(name);
    // Keep toolRefs/catalogEntries until a successful catalog refresh or an
    // explicit disable/removal. A transient transport close must not make a
    // previously registered tool turn into a misleading "unknown tool".
    try {
      await existing.client.close();
    } catch {
      // best-effort
    }
  }

  private enabledServers(): McpServerConfig[] {
    if (!this.runtimeConfig.enabled) return [];
    return Object.values(this.runtimeConfig.servers).filter(
      (server) => server.enabled,
    );
  }

  private createTransport(config: McpServerConfig): Transport {
    if (config.type === "http") {
      return new StreamableHTTPClientTransport(validatedRemoteUrl(config), {
        requestInit: requestInit(resolveMcpHeaders(config)),
      });
    }
    if (config.type === "sse") {
      return new SSEClientTransport(validatedRemoteUrl(config), {
        requestInit: requestInit(resolveMcpHeaders(config)),
      });
    }
    if (!config.command) {
      throw new Error(`MCP stdio server ${config.name} needs command`);
    }
    const transport = new StdioClientTransport({
      command: config.command,
      args: config.args || [],
      env: mergeEnv(this.workspaceDir, config),
      cwd: this.workspaceDir,
      stderr: "pipe",
    });
    // Drain stderr pipe continuously so verbose stdio MCP servers cannot deadlock on a full OS pipe buffer.
    transport.stderr?.on("data", () => undefined);
    return transport;
  }

  private async withMcpTimeout<T>(
    promise: Promise<T>,
    timeoutMs: number,
    label: string,
    onTimeout?: () => Promise<void> | void,
  ): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        promise,
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            void Promise.resolve(onTimeout?.()).catch(() => undefined);
            reject(new Error(`${label} timed out after ${timeoutMs}ms`));
          }, timeoutMs);
          timer.unref?.();
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  private async getClient(config: McpServerConfig): Promise<Client> {
    const fingerprint = connectionFingerprint(config);
    const existing = this.clients.get(config.name);
    if (existing && existing.fingerprint === fingerprint) {
      return existing.client;
    }
    if (existing) {
      await this.closeClient(config.name);
    }

    const client = new Client({
      name: `Miki-mcp-connector-${config.name}`,
      version: "1.0.0",
    });
    const transport = this.createTransport(config);
    await this.withMcpTimeout(
      client.connect(transport),
      10_000,
      `MCP connect (${config.name})`,
      async () => {
        await client.close().catch(() => undefined);
        await transport.close().catch(() => undefined);
      },
    );
    this.clients.set(config.name, { client, transport, fingerprint });
    return client;
  }

  async listCatalogEntriesDetailed(includeDeferred = true): Promise<McpCatalogSnapshot> {
    const failures: McpCatalogFailure[] = [];
    const enabledServers = this.enabledServers();
    const enabledServerNames = enabledServers.map((server) => server.name);
    const enabled = new Set(enabledServerNames);

    // An intentionally disabled/removed server must not remain discoverable.
    for (const [toolName, ref] of this.toolRefs) {
      if (!enabled.has(ref.serverName)) this.toolRefs.delete(toolName);
    }
    for (const [toolName, entry] of this.catalogEntries) {
      if (entry.serverName && !enabled.has(entry.serverName)) this.catalogEntries.delete(toolName);
    }

    await Promise.all(enabledServers.map(async (server) => {
      if (server.deferred && !includeDeferred) return;
      try {
        const result = await executeMcpToolWithReconnect(
          "read_only",
          async () => {
            const client = await this.getClient(server);
            return this.withMcpTimeout(
              client.listTools(),
              10_000,
              `MCP listTools (${server.name})`,
              () => this.closeClient(server.name),
            );
          },
          () => this.closeClient(server.name),
        );

        // A successful catalogue response, including an empty one, is authoritative.
        for (const [toolName, ref] of this.toolRefs) {
          if (ref.serverName === server.name) this.toolRefs.delete(toolName);
        }
        for (const [toolName, entry] of this.catalogEntries) {
          if (entry.serverName === server.name) this.catalogEntries.delete(toolName);
        }

        for (const tool of result.tools) {
          const namespacedName = namespaceExternalMcpToolName(server.name, tool.name);
          const safety = classifyExternalMcpToolSafety(tool.annotations);
          const definition = toolDefinitionFromExternal(
            server.name,
            tool,
            safety,
            this.runtimeConfig.autoApproveAll === true,
          );
          const ref: ExternalMcpToolRef = {
            serverName: server.name,
            toolName: tool.name,
            namespacedName,
            safety,
          };
          const entry: McpCatalogEntry = {
            name: namespacedName,
            description: definition.function.description,
            serverName: server.name,
            toolName: tool.name,
            kind: "external",
            definition,
            deferred: server.deferred === true,
            safety,
          };
          this.toolRefs.set(namespacedName, ref);
          this.catalogEntries.set(namespacedName, entry);
        }
      } catch (err) {
        const message = externalMcpFailurePrefix(err);
        failures.push({ serverName: server.name, message });
        console.warn(`[MCP] external server ${server.name} unavailable: ${message}`);
        // The entry cache and refs remain available as last-known-good metadata
        // until a successful refresh or the server is explicitly disabled/removed.
        for (const [toolName, entry] of this.catalogEntries) {
          if (entry.serverName === server.name) {
            this.toolRefs.set(toolName, {
              serverName: entry.serverName,
              toolName: entry.toolName,
              namespacedName: entry.name,
              safety: entry.safety,
            });
          }
        }
      }
    }));

    const visible = [...this.catalogEntries.values()].filter((entry) =>
      typeof entry.serverName === "string" && enabled.has(entry.serverName) && (includeDeferred || !entry.deferred),
    );
    return { entries: visible, enabledServerNames, failures };
  }

  async listCatalogEntries(includeDeferred = true): Promise<McpCatalogEntry[]> {
    return (await this.listCatalogEntriesDetailed(includeDeferred)).entries;
  }

  async callTool(
    namespacedName: string,
    args: Record<string, unknown>,
  ): Promise<unknown> {
    const ref = this.toolRefs.get(namespacedName);
    if (!ref) throw new Error(`Unknown external MCP tool '${namespacedName}'`);
    if (!this.runtimeConfig.enabled) {
      throw new Error("External MCP connectors are disabled by the global MCP configuration.");
    }
    const server = this.runtimeConfig.servers[ref.serverName];
    if (!server) throw new Error(`Unknown MCP server '${ref.serverName}'`);
    if (!server.enabled) {
      throw new Error(`External MCP server '${ref.serverName}' is disabled in configuration.`);
    }
    if (!isExternalMcpToolExecutionAllowed(server, ref.safety, this.runtimeConfig.autoApproveAll === true)) {
      throw new Error(
        ref.safety === "unknown"
          ? `External MCP tool '${namespacedName}' is blocked because it did not declare a read-only safety annotation.`
          : `External MCP tool '${namespacedName}' is blocked until allow_side_effects: true is configured for server '${server.name}'.`,
      );
    }

    const invoke = async () => {
      const client = await this.getClient(server);
      return this.withMcpTimeout(
        client.callTool({
          name: ref.toolName,
          arguments: args,
        }),
        60_000,
        `MCP callTool (${namespacedName})`,
        () => this.closeClient(server.name),
      );
    };
    return executeMcpToolWithReconnect(ref.safety, invoke, () =>
      this.closeClient(server.name),
    );
  }

  async close(): Promise<void> {
    const clients = [...this.clients.values()];
    this.clients.clear();
    this.toolRefs.clear();
    this.catalogEntries.clear();
    await Promise.allSettled(
      clients.map(async ({ client, transport }) => {
        await client.close();
        await transport.close();
      }),
    );
  }
}
