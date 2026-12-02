import { readFileSync, statSync } from "node:fs";

export interface LastGoodFileReaderOptions<T> {
  /** Turns the file's text into a value. May throw; a throw keeps the last value that parsed. */
  parse: (text: string, filePath: string) => T;
  /** Returned only when the file has never parsed successfully. */
  fallback: () => T;
  /** Reports a read or parse failure. Called once per distinct broken version of the file, not on every call. */
  warn?: (message: string) => void;
  /** Deep-copies the cached value so callers can mutate what they receive. Defaults to structuredClone. */
  clone?: (value: T) => T;
}

/**
 * Reads and parses a file only when it changed (mtime + size), and never "fails open".
 *
 * agent.yaml used to be re-read and re-parsed on every getAppConfig() call (129 call sites, several per tool call), and
 * any read/parse error returned an empty object. An empty config means every safety setting silently reverts to its
 * code default while a person is still editing the file. Here a broken edit keeps the last configuration that parsed.
 */
export function createLastGoodFileReader<T>(filePath: string, options: LastGoodFileReaderOptions<T>): () => T {
  const clone = options.clone ?? ((value: T) => structuredClone(value));
  let cached: { signature: string; value: T } | undefined;
  let lastWarnedSignature: string | undefined;

  const warnOnce = (signature: string, message: string): void => {
    if (lastWarnedSignature === signature) return;
    lastWarnedSignature = signature;
    options.warn?.(message);
  };

  return () => {
    let signature = "unreadable";
    try {
      const stat = statSync(filePath);
      signature = `${stat.mtimeMs}:${stat.size}`;
      if (cached?.signature === signature) return clone(cached.value);
      const value = options.parse(readFileSync(filePath, "utf8"), filePath);
      cached = { signature, value };
      lastWarnedSignature = undefined;
      return clone(value);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      warnOnce(
        signature,
        cached
          ? `could not load ${filePath}: ${reason}. Keeping the last configuration that loaded successfully.`
          : `could not load ${filePath}: ${reason}. Using built-in defaults until it loads.`,
      );
      return cached ? clone(cached.value) : options.fallback();
    }
  };
}
