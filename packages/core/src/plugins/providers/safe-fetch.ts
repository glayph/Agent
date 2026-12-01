import { lookup as resolveDns } from "node:dns/promises";
import type { LookupFunction } from "node:net";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { Readable } from "node:stream";
import { isIP } from "node:net";

export interface SafeProviderFetchOptions {
  /** Allow RFC1918/ULA hosts only for an explicitly configured local-model provider. */
  allowPrivateNetwork?: boolean;
  /** Maximum total response bytes, including incrementally streamed responses. */
  maxResponseBytes?: number;
  timeoutMs?: number;
}

const PRIVATE_V4 = [
  [0x0a000000n, 8], [0xac100000n, 12], [0xc0a80000n, 16], [0x7f000000n, 8],
] as const;
const BLOCKED_V4 = [
  [0x00000000n, 8], [0x64400000n, 10], [0xa9fe0000n, 16], [0xc0000000n, 24],
  [0xc0000200n, 24], [0xc0586300n, 24], [0xc6120000n, 15], [0xc6336400n, 24],
  [0xcb007100n, 24], [0xe0000000n, 4], [0xf0000000n, 4],
] as const;

function inV4Range(value: bigint, network: bigint, prefix: number): boolean {
  const mask = prefix === 0 ? 0n : ((0xffffffffn << BigInt(32 - prefix)) & 0xffffffffn);
  return (value & mask) === (network & mask);
}
function ipv4Value(address: string): bigint | undefined {
  const parts = address.split(".");
  if (parts.length !== 4) return undefined;
  let result = 0n;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return undefined;
    const byte = Number(part);
    if (byte > 255) return undefined;
    result = (result << 8n) | BigInt(byte);
  }
  return result;
}
function ipv6Value(address: string): bigint | undefined {
  const lower = address.toLowerCase().split("%")[0];
  if (!lower || lower.includes("%")) return undefined;
  let input = lower;
  const ipv4Tail = input.match(/(?:^|:)(\d+\.\d+\.\d+\.\d+)$/);
  if (ipv4Tail) {
    const v4 = ipv4Value(ipv4Tail[1]);
    if (v4 === undefined) return undefined;
    const high = Number((v4 >> 16n) & 0xffffn).toString(16);
    const low = Number(v4 & 0xffffn).toString(16);
    input = input.slice(0, -ipv4Tail[1].length) + `${high}:${low}`;
  }
  const halves = input.split("::");
  if (halves.length > 2) return undefined;
  const parseHalf = (half: string): number[] => half ? half.split(":").map((part) => /^[0-9a-f]{1,4}$/.test(part) ? parseInt(part, 16) : NaN) : [];
  const left = parseHalf(halves[0]);
  const right = parseHalf(halves[1] ?? "");
  if ([...left, ...right].some((part) => !Number.isInteger(part))) return undefined;
  const zeros = halves.length === 2 ? 8 - left.length - right.length : 0;
  if (zeros < 0 || (halves.length === 1 && left.length !== 8)) return undefined;
  const groups = [...left, ...Array(zeros).fill(0), ...right];
  if (groups.length !== 8) return undefined;
  return groups.reduce((acc, part) => (acc << 16n) | BigInt(part), 0n);
}

function classifyAddress(address: string): "public" | "private" | "blocked" {
  const family = isIP(address);
  if (family === 4) {
    const value = ipv4Value(address);
    if (value === undefined) return "blocked";
    if (PRIVATE_V4.some(([network, prefix]) => inV4Range(value, network, prefix))) return "private";
    if (BLOCKED_V4.some(([network, prefix]) => inV4Range(value, network, prefix))) return "blocked";
    return "public";
  }
  if (family === 6) {
    const value = ipv6Value(address);
    if (value === undefined) return "blocked";
    // IPv4-mapped IPv6 addresses must follow the IPv4 policy.
    if ((value >> 32n) === 0xffffn) {
      const v4 = value & 0xffffffffn;
      const mapped = [24n, 16n, 8n, 0n].map((shift) => Number((v4 >> shift) & 255n)).join(".");
      return classifyAddress(mapped);
    }
    const top32 = value >> 96n;
    // AWS's IPv6 instance metadata endpoint is inside ULA space, so block it
    // before the general private-network exception is considered.
    if (top32 === 0xfd000ec2n) return "blocked";
    if (value === 1n || (value >> 121n) === 0x7en) return "private"; // ::1 or fc00::/7
    // Only global-unicast 2000::/3 is eligible for a remote provider.
    if ((value >> 125n) !== 1n) return "blocked";
    // Documentation, protocol assignment, and 6to4 ranges are not provider targets.
    if (
      top32 === 0x20010db8n || top32 === 0x20010000n ||
      top32 === 0x20010002n || top32 === 0x20010010n || top32 === 0x20010020n ||
      (value >> 112n) === 0x2002n || (value >> 108n) === 0x3fff0n
    ) return "blocked";
    return "public";
  }
  return "blocked";
}

function cleanHostname(url: URL): string {
  return url.hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "").toLowerCase();
}

interface ResolvedAddress { address: string; family: number }

async function resolveApprovedAddresses(url: URL, allowPrivate: boolean): Promise<ResolvedAddress[]> {
  const hostname = cleanHostname(url);
  if (!hostname || hostname.includes("%") || hostname.endsWith(".internal") || hostname.endsWith(".localhost")) {
    if (!(allowPrivate && (hostname === "localhost" || hostname.endsWith(".localhost")))) {
      throw new Error("Provider URL host is not allowed.");
    }
  }
  const literalFamily = isIP(hostname);
  const addresses: ResolvedAddress[] = literalFamily
    ? [{ address: hostname, family: literalFamily }]
    : (await resolveDns(hostname, { all: true, verbatim: true })).sort((a, b) => a.family - b.family);
  if (!addresses.length) throw new Error("Provider URL host did not resolve.");
  const classes = addresses.map(({ address }) => classifyAddress(address));
  if (classes.includes("blocked")) throw new Error("Provider URL resolves to a reserved, link-local, metadata, or otherwise blocked address.");
  if (classes.includes("private") && !allowPrivate) throw new Error("Private-network provider URLs are allowed only for an explicitly configured local model.");
  if (classes.includes("public") && classes.includes("private")) throw new Error("Provider URL has mixed public and private DNS answers; request blocked.");
  if (!allowPrivate && url.protocol !== "https:") throw new Error("Remote provider URLs must use HTTPS.");
  if (allowPrivate && url.protocol === "http:" && classes.some((value) => value === "public")) {
    throw new Error("An HTTP provider URL may target only a local/private model host.");
  }
  return addresses;
}

/**
 * Fetch a provider response while pinning the connection to DNS answers
 * that were checked before the request. Response bodies remain streaming.
 * Redirects are never followed, so Authorization cannot reach another origin.
 */
export async function safeProviderFetch(
  input: string | URL,
  init: RequestInit = {},
  options: SafeProviderFetchOptions = {},
): Promise<Response> {
  const url = input instanceof URL ? new URL(input) : new URL(input);
  if (!/^https?:$/.test(url.protocol) || url.username || url.password || url.hash) {
    throw new Error("Provider URL must be an HTTP(S) URL without embedded credentials or a fragment.");
  }
  if (url.port && (!/^\d+$/.test(url.port) || Number(url.port) < 1 || Number(url.port) > 65535)) {
    throw new Error("Provider URL port is invalid.");
  }
  const allowPrivate = options.allowPrivateNetwork === true;
  const approvedAddresses = await resolveApprovedAddresses(url, allowPrivate);
  const hostname = cleanHostname(url);
  const protocol = url.protocol === "https:" ? httpsRequest : httpRequest;
  const requestHeaders = new Headers(init.headers);
  const headers: Record<string, string> = {};
  requestHeaders.forEach((value, key) => { headers[key] = value; });
  if (!requestHeaders.has("accept-encoding")) headers["Accept-Encoding"] = "identity";
  const signal = init.signal ?? undefined;
  // Zero explicitly disables the socket inactivity timer; cancellation still works via init.signal.
  const timeoutMs = options.timeoutMs === 0 ? 0 : Math.max(1_000, Math.min(60 * 60_000, options.timeoutMs ?? 30_000));
  const body = typeof init.body === "string" ? init.body : init.body instanceof Uint8Array ? Buffer.from(init.body) : undefined;
  if (init.body && !body) throw new Error("Provider request body format is not supported.");
  const maxResponseBytes = Math.max(1024, Math.min(8 * 1024 * 1024, options.maxResponseBytes ?? 4 * 1024 * 1024));
  const pinnedLookup = ((requestedHost: string, lookupOptions: { all?: boolean }, callback: (error: NodeJS.ErrnoException | null, address: string | ResolvedAddress[], family?: number) => void) => {
    if (requestedHost.toLowerCase() !== hostname) {
      const error = Object.assign(new Error("Provider DNS lookup changed unexpectedly."), { code: "EHOSTUNREACH" }) as NodeJS.ErrnoException;
      callback(error, "");
      return;
    }
    if (lookupOptions?.all) callback(null, approvedAddresses);
    else callback(null, approvedAddresses[0].address, approvedAddresses[0].family);
  }) as unknown as LookupFunction;

  return await new Promise<Response>((resolve, reject) => {
    let settled = false;
    const finishReject = (error: unknown) => {
      if (settled) return;
      settled = true;
      reject(error instanceof Error ? error : new Error(String(error)));
    };
    const request = protocol({
      protocol: url.protocol,
      hostname,
      port: url.port ? Number(url.port) : undefined,
      path: `${url.pathname}${url.search}`,
      method: init.method || "GET",
      headers,
      lookup: pinnedLookup,
      ...(url.protocol === "https:" && isIP(hostname) === 0 ? { servername: hostname } : {}),
      signal,
    }, (response) => {
      if (settled) { response.destroy(); return; }
      settled = true;
      const status = response.statusCode ?? 502;
      const responseHeaders = new Headers();
      for (const [name, value] of Object.entries(response.headers)) {
        if (value === undefined) continue;
        if (Array.isArray(value)) value.forEach((part) => responseHeaders.append(name, part));
        else responseHeaders.set(name, value);
      }
      if ([204, 205, 304].includes(status)) {
        response.resume();
        resolve(new Response(null, { status, statusText: response.statusMessage, headers: responseHeaders }));
        return;
      }
      // Return as soon as response headers arrive. Buffering the whole body here would
      // silently disable SSE streaming for local models and delay the first token.
      const source = Readable.toWeb(response) as ReadableStream<Uint8Array>;
      let received = 0;
      const limited = source.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, controller) {
          received += chunk.byteLength;
          if (received > maxResponseBytes) {
            throw new Error("Provider response exceeded the configured size limit.");
          }
          controller.enqueue(chunk);
        },
      }));
      resolve(new Response(limited, { status, statusText: response.statusMessage, headers: responseHeaders }));
    });
    if (timeoutMs > 0) request.setTimeout(timeoutMs, () => request.destroy(new Error("Provider request timed out.")));
    request.on("error", finishReject);
    request.end(body);
  });
}

export const __providerUrlTestUtils = { classifyAddress, resolveApprovedAddresses };
