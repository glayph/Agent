import {
  ComputerAgent,
  ComputerSafetyGate,
  classifyComputerAction,
  detectAccountOrProfilePicker,
  escapeTextForSendKeys,
  isSensitiveWindow,
  normalizeHotkeyForSendKeys,
  normalizeHotkeyForXdotool,
  parseBrowserLocalState,
  parseDesktopApplication,
  parseTier0Command,
  requireScreenCoordinate,
  resolveBrowserProfileDirectory,
} from "./runtime.js";

describe("Miki v6 fast computer-use", () => {
  test("parses Chrome Local State and selects preferred/last-used profile to skip account picker", () => {
    const localState = JSON.stringify({
      profile: {
        last_used: "Profile 2",
        info_cache: {
          Default: { name: "Personal", gaia_name: "Alice", user_name: "alice@gmail.com" },
          "Profile 2": { name: "Gaming", gaia_name: "Techno Fan", user_name: "gaming@gmail.com" },
        },
      },
    });
    const profiles = parseBrowserLocalState(localState, "chrome");
    expect(profiles).toHaveLength(2);
    expect(profiles[0].directory).toBe("Profile 2");
    expect(resolveBrowserProfileDirectory(profiles, "alice@gmail.com")?.directory).toBe("Default");
    expect(resolveBrowserProfileDirectory(profiles, "Gaming")?.directory).toBe("Profile 2");
    expect(resolveBrowserProfileDirectory(profiles)?.directory).toBe("Profile 2");
  });

  test("detects Chrome Who's using Chrome profile picker and extracts selectable accounts", () => {
    const detected = detectAccountOrProfilePicker("Who's using Chrome?", [
      { element_id: "el_1", name: "Personal", control_type: "Button" },
      { element_id: "el_2", name: "Work work@gmail.com", control_type: "Button" },
      { element_id: "el_3", name: "Add", control_type: "Button" },
      { element_id: "el_4", name: "Guest", control_type: "Button" },
    ]);
    expect(detected.isPicker).toBe(true);
    expect(detected.kind).toBe("chrome_profile_picker");
    expect(detected.candidates).toHaveLength(2);
    expect(detected.candidates[1].email).toBe("work@gmail.com");
  });

  test("Tier 0 zero-LLM fast-path parses direct YouTube searches and tab commands", () => {
    const yt = parseTier0Command("Open Chrome and go to YouTube and search Techno Gamerz");
    expect(yt).toEqual({
      kind: "open_url",
      browser: "chrome",
      url: "https://www.youtube.com/results?search_query=Techno%20Gamerz",
    });
    expect(parseTier0Command("scroll down 8")).toEqual({ kind: "scroll", direction: "down", amount: 8 });
    expect(parseTier0Command("stop")).toEqual({ kind: "stop" });
  });

  test("SafetyGate enforces Esc x2 kill-switch, mouse deadband, and 3-class permissions", () => {
    const gate = new ComputerSafetyGate({ escapeWindowMs: 1000, deadbandPx: 12 });
    expect(gate.recordEscape(1000)).toBe(false);
    expect(gate.recordEscape(1500)).toBe(true);
    expect(() => gate.assertCanAct()).toThrow(/kill-switch/);

    gate.resetForNewRun();
    expect(gate.recordHumanPointerMove(100, 100)).toBe(false);
    expect(gate.recordHumanPointerMove(120, 100)).toBe(true);
    expect(() => gate.assertCanAct()).toThrow(/paused/);

    expect(classifyComputerAction("computer_screenshot")).toBe("allow");
    expect(classifyComputerAction("computer_list_browser_profiles")).toBe("allow");
    expect(classifyComputerAction("computer_launch", { application_name: "chrome", url: "https://youtube.com" })).toBe("auto_bounded");
    expect(classifyComputerAction("computer_terminate_app", { pid: 1234 })).toBe("physical_confirm");
    expect(isSensitiveWindow("1Password - Vault")).toBe(true);
  });

  test("compatibility helpers preserve exact coordinate, hotkey, and desktop parsing behavior", () => {
    expect(requireScreenCoordinate(120.4, "x")).toBe(120);
    expect(escapeTextForSendKeys("a+b\n")).toBe("a{+}b{ENTER}");
    expect(normalizeHotkeyForSendKeys("ctrl+l")).toBe("^l");
    expect(normalizeHotkeyForXdotool("meta+l")).toBe("super+l");
    expect(parseDesktopApplication("[Desktop Entry]\nName=Chrome\nExec=google-chrome\nNoDisplay=false").name).toBe("Chrome");
    const agent = new ComputerAgent();
    expect(agent.getSafetyGate()).toBeInstanceOf(ComputerSafetyGate);
    agent.close();
  });
});
