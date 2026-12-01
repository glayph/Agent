import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { ProviderPluginLoader, validateProviderManifest } from "./loader.js";
import { ProviderPluginRegistry } from "./registry.js";
import type { MikiProviderPlugin } from "./index.js";
import { builtinProviderPlugins } from "./builtin.js";

function manifest(id: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    displayName: id,
    version: "1.0.0",
    pluginApiVersion: "1.0",
    capabilities: {
      chat: true,
      tools: true,
      streaming: true,
      vision: false,
      local: false,
    },
    ...overrides,
  };
}

describe("provider-plugin manifest validation", () => {
  it("accepts a valid metadata-only manifest", () => {
    const result = validateProviderManifest(manifest("example-provider"));
    expect(result.valid).toBe(true);
    expect(result.errors).toEqual([]);
  });

  it("rejects incompatible API versions and unsafe entrypoints", () => {
    const result = validateProviderManifest(
      manifest("example-provider", {
        pluginApiVersion: "2.0",
        entrypoint: "../escape.mjs",
      }),
    );
    expect(result.valid).toBe(false);
    expect(result.errors.join(" ")).toMatch(/incompatible|entrypoint/);
  });

  it("rejects a provider that requires a newer major Miki version", () => {
    const result = validateProviderManifest(
      manifest("example-provider", { minMikiVersion: "9.0.0" }),
      { mikiVersion: "1.3.3" },
    );
    expect(result.valid).toBe(false);
    expect(result.errors.join(" ")).toMatch(/minMikiVersion/);
  });

  it("enforces external permission policy before execution", () => {
    const result = validateProviderManifest(
      manifest("external-provider", { permissions: ["filesystem"] }),
      { source: "external", allowedExternalPermissions: ["network"] },
    );
    expect(result.valid).toBe(false);
    expect(result.errors.join(" ")).toMatch(/permission is not allowed/);
  });
});

describe("ProviderPluginLoader", () => {
  it("discovers duplicate IDs deterministically and never executes metadata discovery", () => {
    const root = fs.mkdtempSync(
      path.join(os.tmpdir(), "miki-provider-loader-"),
    );
    const builtin = path.join(root, "builtin");
    const first = path.join(builtin, "first");
    const second = path.join(builtin, "second");
    fs.mkdirSync(first, { recursive: true });
    fs.mkdirSync(second, { recursive: true });
    for (const directory of [first, second]) {
      fs.writeFileSync(
        path.join(directory, "miki.provider.json"),
        JSON.stringify(manifest("duplicate-provider")),
      );
    }

    const records = new ProviderPluginLoader({
      builtinDirectories: [builtin],
    }).discover();
    expect(records).toHaveLength(2);
    expect(records[0].descriptor.readiness).toBe("metadata_only");
    expect(records[1].descriptor.readiness).toBe("rejected");
    expect(records[1].descriptor.reason).toMatch(/duplicate/);
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("blocks external executable plugins unless external loading and permissions are explicit", async () => {
    const root = fs.mkdtempSync(
      path.join(os.tmpdir(), "miki-provider-external-"),
    );
    fs.writeFileSync(
      path.join(root, "miki.provider.json"),
      JSON.stringify(
        manifest("external-provider", {
          entrypoint: "index.mjs",
          permissions: ["network"],
        }),
      ),
    );
    fs.writeFileSync(path.join(root, "index.mjs"), "export default {};\n");
    const blocked = new ProviderPluginLoader({
      externalDirectory: root,
    }).discover();
    expect(blocked).toHaveLength(0);
    const allowed = new ProviderPluginLoader({
      externalDirectory: root,
      allowExternal: true,
    }).discover();
    expect(allowed[0].descriptor.readiness).toBe("ready");
    await expect(
      new ProviderPluginLoader({ allowExternal: true }).load(allowed[0]),
    ).rejects.toThrow(/bounded runtime-contract/);
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("rejects an entrypoint symlink that escapes the plugin directory", async () => {
    const root = fs.mkdtempSync(
      path.join(os.tmpdir(), "miki-provider-symlink-"),
    );
    const outside = path.join(root, "outside.mjs");
    const pluginDir = path.join(root, "plugin");
    fs.mkdirSync(pluginDir, { recursive: true });
    fs.writeFileSync(outside, "export default {};\n");
    fs.writeFileSync(
      path.join(pluginDir, "miki.provider.json"),
      JSON.stringify(manifest("symlink-provider", { entrypoint: "index.mjs" })),
    );
    fs.symlinkSync(outside, path.join(pluginDir, "index.mjs"));

    const [record] = new ProviderPluginLoader({
      builtinDirectories: [root],
    }).discover();
    await expect(
      new ProviderPluginLoader({ builtinDirectories: [root] }).load(record),
    ).rejects.toThrow(/outside its plugin directory/);
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("re-validates the manifest exported by the provider entrypoint", async () => {
    const root = fs.mkdtempSync(
      path.join(os.tmpdir(), "miki-provider-exported-manifest-"),
    );
    fs.writeFileSync(
      path.join(root, "miki.provider.json"),
      JSON.stringify(
        manifest("exported-provider", { entrypoint: "index.mjs" }),
      ),
    );
    fs.writeFileSync(
      path.join(root, "index.mjs"),
      `export default {
        manifest: ${JSON.stringify(
          manifest("exported-provider", {
            entrypoint: "index.mjs",
            capabilities: {
              chat: true,
              tools: "invalid",
              streaming: true,
              vision: false,
              local: false,
            },
          }),
        )},
        async catalog() { return { auth: { mode: "none", allowEmptyKey: true }, models: [] }; },
        async complete() { return { choices: [] }; },
      };\n`,
    );

    const [record] = new ProviderPluginLoader({
      builtinDirectories: [root],
    }).discover();
    await expect(
      new ProviderPluginLoader({ builtinDirectories: [root] }).load(record),
    ).rejects.toThrow(/entrypoint manifest is invalid/);
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("reports a missing entrypoint when a built-in executable manifest is loaded", async () => {
    const root = fs.mkdtempSync(
      path.join(os.tmpdir(), "miki-provider-missing-"),
    );
    fs.writeFileSync(
      path.join(root, "miki.provider.json"),
      JSON.stringify(
        manifest("missing-provider", { entrypoint: "missing.mjs" }),
      ),
    );
    const loader = new ProviderPluginLoader({ builtinDirectories: [root] });
    const [record] = loader.discover();
    await expect(loader.load(record)).rejects.toThrow(/entrypoint is missing/);
    fs.rmSync(root, { recursive: true, force: true });
  });
});

describe("ProviderPluginRegistry", () => {
  const plugin = (id: string, prefixes: string[]): MikiProviderPlugin => ({
    manifest: {
      ...manifest(id, { modelPrefixes: prefixes }),
      capabilities: manifest(id)
        .capabilities as MikiProviderPlugin["manifest"]["capabilities"],
    },
    auth: { mode: "none", allowEmptyKey: true },
    async catalog() {
      return {
        baseUrl: "http://127.0.0.1",
        api: "local",
        auth: this.auth,
        models: [],
      };
    },
    async complete() {
      return {
        choices: [{ message: { role: "assistant", content: "ok" } }],
      } as never;
    },
  });

  it("rejects malformed manifests at registry registration", () => {
    const registry = new ProviderPluginRegistry({
      workspaceDir: "/tmp",
      configDir: "/tmp",
    });
    const malformed = plugin("malformed-provider", ["malformed"]);
    malformed.manifest.capabilities.tools = "invalid" as unknown as boolean;
    expect(() => registry.register(malformed)).toThrow(/invalid manifest/);
  });

  it("resolves provider/model references and rejects duplicate registrations", () => {
    const registry = new ProviderPluginRegistry({
      workspaceDir: "/tmp",
      configDir: "/tmp",
    });
    registry.register(plugin("example-provider", ["example"]));
    expect(registry.resolve("example/auto")?.manifest.id).toBe(
      "example-provider",
    );
    expect(() =>
      registry.register(plugin("example-provider", ["example"])),
    ).toThrow(/duplicate/);
  });

  it("prefers the longest matching model prefix regardless of registration order", () => {
    const registry = new ProviderPluginRegistry({
      workspaceDir: "/tmp",
      configDir: "/tmp",
    });
    registry.register(plugin("generic-gpt", ["gpt"]));
    registry.register(plugin("specific-gpt4", ["gpt-4"]));

    expect(registry.resolve("gpt-4/turbo")?.manifest.id).toBe("specific-gpt4");
    expect(registry.resolve("gpt-3.5-turbo")?.manifest.id).toBe("generic-gpt");
  });

  it("caches provider catalogs across completions and invalidates on unregister", async () => {
    const registry = new ProviderPluginRegistry({
      workspaceDir: "/tmp",
      configDir: "/tmp",
    });
    let catalogCalls = 0;
    const cachedPlugin = plugin("cached-provider", ["cached"]);
    cachedPlugin.catalog = async function () {
      catalogCalls += 1;
      return {
        baseUrl: "http://127.0.0.1",
        api: "local",
        auth: this.auth,
        models: [],
      };
    };
    registry.register(cachedPlugin);

    await registry.complete("cached/auto", [{ role: "user", content: "one" }]);
    await registry.complete("cached/auto", [{ role: "user", content: "two" }]);
    expect(catalogCalls).toBe(1);

    await registry.unregister("cached-provider");
    const replacement = plugin("cached-provider", ["cached"]);
    replacement.catalog = async function () {
      catalogCalls += 1;
      return {
        baseUrl: "http://127.0.0.1",
        api: "local",
        auth: this.auth,
        models: [],
      };
    };
    registry.register(replacement);
    await registry.complete("cached/auto", [{ role: "user", content: "three" }]);
    expect(catalogCalls).toBe(2);
  });

  it("prefers an explicit request base URL, then the catalog URL over the manifest default", async () => {
    const registry = new ProviderPluginRegistry({
      workspaceDir: "/tmp",
      configDir: "/tmp",
    });
    const provider = plugin("base-url-precedence-provider", []);
    provider.manifest.ui = { defaultApiBase: "http://127.0.0.1:7000/v1" };
    const observed: string[] = [];
    provider.catalog = async function () {
      return { baseUrl: "http://127.0.0.1:8000/v1", api: "local", auth: this.auth, models: [] };
    };
    provider.complete = async (request) => {
      observed.push(request.provider.baseUrl);
      return { choices: [{ message: { role: "assistant", content: "ok" } }] } as never;
    };
    registry.register(provider);

    await registry.complete("base-url-precedence-provider/auto", []);
    await registry.complete("base-url-precedence-provider/auto", [], {
      baseUrl: "http://127.0.0.1:9000/v1",
    });
    expect(observed).toEqual([
      "http://127.0.0.1:8000/v1",
      "http://127.0.0.1:9000/v1",
    ]);
  });

  it("uses the manifest API base when the catalog does not provide one", async () => {
    const registry = new ProviderPluginRegistry({
      workspaceDir: "/tmp",
      configDir: "/tmp",
    });
    const provider = plugin("ui-default-provider", []);
    provider.manifest.ui = { defaultApiBase: "http://127.0.0.1:8123/v1" };
    let observedBaseUrl = "";
    provider.catalog = async function () {
      return { baseUrl: "", api: "local", auth: this.auth, models: [] };
    };
    provider.complete = async (request) => {
      observedBaseUrl = request.provider.baseUrl;
      return { choices: [{ message: { role: "assistant", content: "ok" } }] } as never;
    };
    registry.register(provider);

    await registry.complete("ui-default-provider/auto", [
      { role: "user", content: "test" },
    ]);
    expect(observedBaseUrl).toBe("http://127.0.0.1:8123/v1");
  });

  it("exposes the configured built-in provider gateway plugins", () => {
    expect(
      builtinProviderPlugins.map((provider) => provider.manifest.id),
    ).toEqual([
      "gemini",
      "llama.cpp",
      "openai",
      "openai-compatible",
      "openrouter",
    ]);
    expect(
      builtinProviderPlugins.every(
        (provider) => validateProviderManifest(provider.manifest).valid,
      ),
    ).toBe(true);
  });

  it("dispatches through a selected local plugin without requiring a cloud credential", async () => {
    const localPlugin = plugin("local-test", ["local-test"]);
    const registry = new ProviderPluginRegistry({
      workspaceDir: "/tmp",
      configDir: "/tmp",
      resolveCredentials: (auth) => ({
        apiKey: auth.allowEmptyKey ? "" : "synthetic-test-key",
      }),
    });
    registry.register({
      ...localPlugin,
      auth: {
        mode: "local",
        allowEmptyKey: true,
        envVars: [],
        secretFields: [],
      },
    });
    const result = await registry.complete("local-test/auto", [
      { role: "user", content: "test" },
    ]);
    expect(result.choices?.[0]?.message?.content).toBe("ok");
  });

  it("runs provider shutdown hooks when unregistering and shutting down", async () => {
    let shutdownCount = 0;
    const registry = new ProviderPluginRegistry({
      workspaceDir: "/tmp",
      configDir: "/tmp",
    });
    registry.register({
      ...plugin("shutdown-provider", ["shutdown"]),
      async shutdown() {
        shutdownCount += 1;
      },
    });
    await registry.unregister("shutdown-provider");
    expect(shutdownCount).toBe(1);
    registry.register({
      ...plugin("shutdown-provider-2", ["shutdown-two"]),
      async shutdown() {
        shutdownCount += 1;
      },
    });
    await registry.shutdown();
    expect(shutdownCount).toBe(2);
  });
});
