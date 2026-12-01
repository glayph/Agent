import { createServer } from "node:http";
import { __providerUrlTestUtils, safeProviderFetch } from "./safe-fetch.js";

describe("safeProviderFetch SSRF boundary", () => {
  const { classifyAddress, resolveApprovedAddresses } = __providerUrlTestUtils;

  it("classifies public, private, loopback, link-local and mapped addresses", () => {
    expect(classifyAddress("8.8.8.8")).toBe("public");
    expect(classifyAddress("203.0.113.8")).toBe("blocked");
    expect(classifyAddress("10.1.2.3")).toBe("private");
    expect(classifyAddress("172.20.0.1")).toBe("private");
    expect(classifyAddress("192.168.1.2")).toBe("private");
    expect(classifyAddress("127.0.0.1")).toBe("private");
    expect(classifyAddress("169.254.169.254")).toBe("blocked");
    expect(classifyAddress("100.64.0.1")).toBe("blocked");
    expect(classifyAddress("198.18.0.1")).toBe("blocked");
    expect(classifyAddress("192.88.99.1")).toBe("blocked");
    expect(classifyAddress("::1")).toBe("private");
    expect(classifyAddress("fc00::1")).toBe("private");
    expect(classifyAddress("fe80::1")).toBe("blocked");
    expect(classifyAddress("2001:db8::1")).toBe("blocked");
    expect(classifyAddress("3fff::1")).toBe("blocked");
    expect(classifyAddress("2001:4860:4860::8888")).toBe("public");
    expect(classifyAddress("8.8.8.8")).toBe("public");
    expect(classifyAddress("fd00:ec2::254")).toBe("blocked");
    expect(classifyAddress("::ffff:169.254.169.254")).toBe("blocked");
  });

  it("requires explicit local-provider permission for loopback and RFC1918 targets", async () => {
    await expect(resolveApprovedAddresses(new URL("http://127.0.0.1:8000/v1"), false)).rejects.toThrow(/Private-network/);
    await expect(resolveApprovedAddresses(new URL("http://10.0.0.7:8000/v1"), false)).rejects.toThrow(/Private-network/);
    await expect(resolveApprovedAddresses(new URL("http://10.0.0.7:8000/v1"), true)).resolves.toHaveLength(1);
  });

  it("blocks cloud metadata and reserved IPs even for a local provider", async () => {
    await expect(resolveApprovedAddresses(new URL("http://169.254.169.254/latest/meta-data"), true)).rejects.toThrow(/blocked address/);
    await expect(resolveApprovedAddresses(new URL("http://192.0.2.5/v1"), true)).rejects.toThrow(/blocked address/);
  });

  it("rejects credential-bearing URLs, redirects and unencrypted remote targets", async () => {
    await expect(safeProviderFetch("https://user:pass@example.com/v1", {}, {})).rejects.toThrow(/without embedded credentials/);
    await expect(resolveApprovedAddresses(new URL("http://8.8.8.8/v1"), false)).rejects.toThrow(/HTTPS/);
  });

  it("pins a localhost request, preserves live streaming, and does not follow redirects", async () => {
    let streamEnded = false;
    const server = createServer((req, res) => {
      if (req.url === "/redirect") {
        res.statusCode = 302;
        res.setHeader("Location", "http://169.254.169.254/latest/meta-data");
        res.end("redirect");
        return;
      }
      if (req.url === "/stream") {
        res.setHeader("content-type", "text/event-stream");
        res.write("data: first\n\n");
        setTimeout(() => { streamEnded = true; res.end("data: second\n\n"); }, 250);
        return;
      }
      if (req.url === "/large") { res.end("x".repeat(2048)); return; }
      if (req.url === "/delayed-headers") { setTimeout(() => { res.writeHead(200, { "content-type": "application/json" }); res.end("{\"delayed\":true}"); }, 1_500); return; }
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ ok: true }));
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Test server did not bind.");
    const base = `http://127.0.0.1:${address.port}`;
    try {
      const ok = await safeProviderFetch(`${base}/ok`, {}, { allowPrivateNetwork: true });
      expect(ok.status).toBe(200);
      await expect(ok.json()).resolves.toEqual({ ok: true });
      const stream = await safeProviderFetch(`${base}/stream`, {}, { allowPrivateNetwork: true });
      expect(streamEnded).toBe(false);
      await expect(stream.text()).resolves.toContain("data: second");
      expect(streamEnded).toBe(true);
      const oversized = await safeProviderFetch(`${base}/large`, {}, { allowPrivateNetwork: true, maxResponseBytes: 1024 });
      await expect(oversized.text()).rejects.toThrow(/response exceeded/);
      const redirect = await safeProviderFetch(`${base}/redirect`, {}, { allowPrivateNetwork: true });
      expect(redirect.status).toBe(302);
      expect(redirect.headers.get("location")).toContain("169.254.169.254");
    } finally {
      await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    }
  });
});
