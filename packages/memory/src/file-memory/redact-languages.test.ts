import { describe, expect, it } from "@jest/globals";
import { createRequire } from "node:module";
import * as path from "node:path";
import { redactSecrets } from "./redact.js";

const TKG = createRequire(path.resolve("package.json"))(path.resolve("packages/memory/src/temporal-knowledge-graph.js"));

const SECRET = "Zx9-fake-Value-123";
// য় can be typed as one code point or as য followed by nukta.
const composed = "পাসও\u09DFার্ড";
const decomposed = "পাসও\u09AF\u09BCার্ড";

describe("redaction in Bengali, English and mixed text", () => {
  it.each([
    `password: ${SECRET}`,
    `my password is ${SECRET}`,
    `amar password হলো ${SECRET}`,
    `${composed} হলো ${SECRET}`,
    `আমার ${decomposed}: ${SECRET}`,
    `সার্ভারের api_key = ${SECRET}`,
  ])("hides the secret: %s", (text) => {
    expect(redactSecrets(text)).not.toContain(SECRET);
  });

  it("hides it in graph memory too", () => {
    for (const word of [composed, decomposed]) {
      expect(TKG.prototype._redactSecrets(`আমার ${word} হলো ${SECRET}`)).not.toContain(SECRET);
    }
  });

  it("leaves ordinary sentences alone", () => {
    for (const text of ["পাসওয়ার্ড বদলাতে হবে", "the secretary is here", "mypassword1234 is a folder"]) {
      expect(redactSecrets(text)).toBe(text);
    }
  });
});
