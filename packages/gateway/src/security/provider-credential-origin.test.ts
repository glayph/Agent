import { describe, expect, it } from "vitest";
import { providerOriginDiffers } from "./provider-credential-origin.js";

describe("provider credential origin binding", () => {
  it("allows the configured origin even when its API path differs", () => {
    expect(providerOriginDiffers("https://api.example.test/v1/models", "https://api.example.test/v1")).toBe(false);
  });
  it("rejects a different host, port, scheme, or an invalid candidate", () => {
    expect(providerOriginDiffers("https://attacker.example.test/v1", "https://api.example.test/v1")).toBe(true);
    expect(providerOriginDiffers("https://api.example.test:8443/v1", "https://api.example.test/v1")).toBe(true);
    expect(providerOriginDiffers("http://api.example.test/v1", "https://api.example.test/v1")).toBe(true);
    expect(providerOriginDiffers("not a URL", "https://api.example.test/v1")).toBe(true);
  });
  it("requires an explicit request key when no trusted origin exists", () => {
    expect(providerOriginDiffers("https://custom.example.test/v1", undefined)).toBe(true);
    expect(providerOriginDiffers(undefined, undefined)).toBe(false);
  });
});
