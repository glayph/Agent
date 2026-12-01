import { hashSessionToken } from "./session-token.js";

describe("hashSessionToken", () => {
  it("produces a stable SHA-256 digest without returning the supplied token", () => {
    const raw = "session-cookie-token-for-test-only";
    const first = hashSessionToken(raw);
    expect(first).toHaveLength(64);
    expect(first).toMatch(/^[a-f0-9]{64}$/);
    expect(first).toBe(hashSessionToken(raw));
    expect(first).not.toBe(raw);
  });

  it("changes the digest when the cookie token changes", () => {
    expect(hashSessionToken("token-a")).not.toBe(hashSessionToken("token-b"));
  });
});
