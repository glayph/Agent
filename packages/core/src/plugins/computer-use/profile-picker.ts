import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export interface BrowserProfileInfo {
  browser: "chrome" | "edge" | "brave" | "chromium";
  directory: string;
  name: string;
  gaiaName?: string;
  userName?: string;
  isLastUsed: boolean;
  isDefault: boolean;
}

export interface ProfilePickerDetection {
  isPicker: boolean;
  kind?: "chrome_profile_picker" | "google_account_chooser";
  candidates: Array<{ elementId?: string; label: string; email?: string }>;
}

/** Return the standard Local State file path for Chromium-family browsers. */
export function getBrowserLocalStatePath(
  browser: BrowserProfileInfo["browser"] = "chrome",
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  homeDir: string = os.homedir(),
): string {
  if (platform === "win32") {
    const localAppData = env.LOCALAPPDATA || path.join(homeDir, "AppData", "Local");
    if (browser === "edge") return path.join(localAppData, "Microsoft", "Edge", "User Data", "Local State");
    if (browser === "brave") return path.join(localAppData, "BraveSoftware", "Brave-Browser", "User Data", "Local State");
    if (browser === "chromium") return path.join(localAppData, "Chromium", "User Data", "Local State");
    return path.join(localAppData, "Google", "Chrome", "User Data", "Local State");
  }
  if (platform === "darwin") {
    const support = path.join(homeDir, "Library", "Application Support");
    if (browser === "edge") return path.join(support, "Microsoft Edge", "Local State");
    if (browser === "brave") return path.join(support, "BraveSoftware", "Brave-Browser", "Local State");
    if (browser === "chromium") return path.join(support, "Chromium", "Local State");
    return path.join(support, "Google", "Chrome", "Local State");
  }
  const configRoot = env.XDG_CONFIG_HOME || path.join(homeDir, ".config");
  if (browser === "edge") return path.join(configRoot, "microsoft-edge", "Local State");
  if (browser === "brave") return path.join(configRoot, "BraveSoftware", "Brave-Browser", "Local State");
  if (browser === "chromium") return path.join(configRoot, "chromium", "Local State");
  return path.join(configRoot, "google-chrome", "Local State");
}

/** Parse Chromium Local State JSON into normalized profile entries. */
export function parseBrowserLocalState(
  rawJson: string,
  browser: BrowserProfileInfo["browser"] = "chrome",
): BrowserProfileInfo[] {
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(rawJson) as Record<string, unknown>;
  } catch {
    return [];
  }
  const profileSection = parsed.profile;
  if (!profileSection || typeof profileSection !== "object" || Array.isArray(profileSection)) {
    return [];
  }
  const section = profileSection as Record<string, unknown>;
  const infoCache = section.info_cache;
  if (!infoCache || typeof infoCache !== "object" || Array.isArray(infoCache)) {
    return [];
  }
  const lastUsed = typeof section.last_used === "string" ? section.last_used : "";
  const results: BrowserProfileInfo[] = [];

  for (const [directory, rawEntry] of Object.entries(infoCache as Record<string, unknown>)) {
    if (!rawEntry || typeof rawEntry !== "object" || Array.isArray(rawEntry)) continue;
    const entry = rawEntry as Record<string, unknown>;
    const name = typeof entry.name === "string" && entry.name.trim() ? entry.name.trim() : directory;
    const gaiaName = typeof entry.gaia_name === "string" && entry.gaia_name.trim() ? entry.gaia_name.trim() : undefined;
    const userName = typeof entry.user_name === "string" && entry.user_name.trim() ? entry.user_name.trim() : undefined;
    results.push({
      browser,
      directory,
      name,
      ...(gaiaName ? { gaiaName } : {}),
      ...(userName ? { userName } : {}),
      isLastUsed: directory === lastUsed,
      isDefault: directory === "Default",
    });
  }

  return results.sort((a, b) => {
    if (a.isLastUsed !== b.isLastUsed) return a.isLastUsed ? -1 : 1;
    if (a.isDefault !== b.isDefault) return a.isDefault ? -1 : 1;
    return a.directory.localeCompare(b.directory);
  });
}

/** Discover installed Chromium browser profiles from disk without launching a browser. */
export function listInstalledBrowserProfiles(
  browser: BrowserProfileInfo["browser"] = "chrome",
  platform: NodeJS.Platform = process.platform,
): BrowserProfileInfo[] {
  const localStatePath = getBrowserLocalStatePath(browser, platform);
  try {
    if (!fs.existsSync(localStatePath)) return [];
    const content = fs.readFileSync(localStatePath, "utf8");
    return parseBrowserLocalState(content, browser);
  } catch {
    return [];
  }
}

/**
 * Pick the best browser profile directory to bypass the "Who's using Chrome?" picker.
 * Priority: exact directory -> email/userName -> gaiaName/displayName -> last_used -> Default.
 */
export function resolveBrowserProfileDirectory(
  profiles: BrowserProfileInfo[],
  preferred?: string,
): BrowserProfileInfo | undefined {
  if (profiles.length === 0) return undefined;
  const target = preferred?.trim().toLowerCase();
  if (target) {
    const exactDir = profiles.find((p) => p.directory.toLowerCase() === target);
    if (exactDir) return exactDir;
    const byEmail = profiles.find((p) => p.userName?.toLowerCase() === target);
    if (byEmail) return byEmail;
    const byName = profiles.find(
      (p) =>
        p.name.toLowerCase() === target
        || p.gaiaName?.toLowerCase() === target
        || p.userName?.toLowerCase().includes(target)
        || p.name.toLowerCase().includes(target)
        || p.gaiaName?.toLowerCase().includes(target),
    );
    if (byName) return byName;
  }
  return profiles.find((p) => p.isLastUsed) ?? profiles.find((p) => p.isDefault) ?? profiles[0];
}

/** Explicitly resolve Chrome/Edge/Brave/Chromium executable path instead of relying on OS default browser. */
export function resolveBrowserBinary(
  browser: BrowserProfileInfo["browser"] = "chrome",
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  existsSync: (p: string) => boolean = fs.existsSync,
): string | undefined {
  const candidates: string[] = [];
  if (platform === "win32") {
    const pf = env.ProgramFiles || "C:\\Program Files";
    const pf86 = env["ProgramFiles(x86)"] || "C:\\Program Files (x86)";
    const local = env.LOCALAPPDATA || "";
    if (browser === "chrome") {
      candidates.push(
        path.join(pf, "Google", "Chrome", "Application", "chrome.exe"),
        path.join(pf86, "Google", "Chrome", "Application", "chrome.exe"),
        ...(local ? [path.join(local, "Google", "Chrome", "Application", "chrome.exe")] : []),
      );
    } else if (browser === "edge") {
      candidates.push(
        path.join(pf86, "Microsoft", "Edge", "Application", "msedge.exe"),
        path.join(pf, "Microsoft", "Edge", "Application", "msedge.exe"),
      );
    } else if (browser === "brave") {
      candidates.push(
        path.join(pf, "BraveSoftware", "Brave-Browser", "Application", "brave.exe"),
        ...(local ? [path.join(local, "BraveSoftware", "Brave-Browser", "Application", "brave.exe")] : []),
      );
    } else {
      candidates.push(
        ...(local ? [path.join(local, "Chromium", "Application", "chrome.exe")] : []),
        path.join(pf, "Chromium", "Application", "chrome.exe"),
      );
    }
  } else if (platform === "darwin") {
    if (browser === "chrome") candidates.push("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome");
    else if (browser === "edge") candidates.push("/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge");
    else if (browser === "brave") candidates.push("/Applications/Brave Browser.app/Contents/MacOS/Brave Browser");
    else candidates.push("/Applications/Chromium.app/Contents/MacOS/Chromium");
  } else {
    const bins =
      browser === "chrome"
        ? ["/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "google-chrome"]
        : browser === "edge"
          ? ["/usr/bin/microsoft-edge", "microsoft-edge"]
          : browser === "brave"
            ? ["/usr/bin/brave-browser", "brave-browser"]
            : ["/usr/bin/chromium", "/usr/bin/chromium-browser", "chromium"];
    candidates.push(...bins);
  }

  for (const candidate of candidates) {
    if (candidate.startsWith("/") || /^[A-Za-z]:\\/.test(candidate)) {
      if (existsSync(candidate)) return candidate;
    } else {
      const dirs = (env.PATH || "").split(path.delimiter).filter(Boolean);
      for (const dir of dirs) {
        const full = path.join(dir, candidate);
        if (existsSync(full)) return full;
      }
    }
  }
  return undefined;
}

/** Detect Chrome "Who's using Chrome?" profile picker or Google Account Chooser from observed UI elements. */
export function detectAccountOrProfilePicker(
  windowTitle: string,
  elements: Array<{ element_id?: string; id?: string; name?: string; title?: string; control_type?: string; role?: string }>,
): ProfilePickerDetection {
  const titleLower = (windowTitle || "").toLowerCase();
  const texts = elements.map((el) => String(el.name ?? el.title ?? "").trim()).filter(Boolean);
  const combined = `${titleLower} ${texts.join(" ").toLowerCase()}`;

  const isChromePicker =
    combined.includes("who's using chrome")
    || combined.includes("choose a profile")
    || combined.includes("select a profile")
    || (combined.includes("add") && combined.includes("guest") && titleLower.includes("chrome"));

  const isGoogleChooser =
    combined.includes("choose an account")
    || combined.includes("use another account")
    || (combined.includes("sign in") && combined.includes("@gmail.com"));

  if (!isChromePicker && !isGoogleChooser) {
    return { isPicker: false, candidates: [] };
  }

  const emailRegex = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;
  const ignoreLabels = new Set(["add", "guest", "done", "cancel", "next", "back", "use another account", "remove an account", "show on startup"]);
  const candidates: ProfilePickerDetection["candidates"] = [];

  for (const el of elements) {
    const label = String(el.name ?? el.title ?? "").trim();
    if (!label || label.length > 120) continue;
    if (ignoreLabels.has(label.toLowerCase())) continue;
    const role = String(el.control_type ?? el.role ?? "").toLowerCase();
    if (role && !["button", "listitem", "list item", "link", "hyperlink", "menuitem", "push button", "pane"].includes(role)) {
      continue;
    }
    const emailMatch = label.match(emailRegex);
    candidates.push({
      elementId: el.element_id ?? el.id,
      label,
      ...(emailMatch ? { email: emailMatch[0] } : {}),
    });
  }

  return {
    isPicker: true,
    kind: isChromePicker ? "chrome_profile_picker" : "google_account_chooser",
    candidates,
  };
}
