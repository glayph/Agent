import { createHash } from "node:crypto";

/** Store only this one-way digest in SQLite; the random token itself stays in the HttpOnly cookie. */
export function hashSessionToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}
