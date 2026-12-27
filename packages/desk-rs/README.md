# miki-desk (Miki v7 Native Rust Desktop Daemon)

Zero-Python, zero-Playwright single native binary for pure graphical OS control across **Windows 10/11**, **macOS 14+**, **Linux X11**, and **Linux Wayland**.

## Design Principles
- **Dumb primitive hands & eyes**: `miki-desk` contains zero hardcoded app workflows or task scripts. All planning, decisions, and goal resumption happen in the LLM inside `@miki/core/src/vision/`.
- **Local pixel-diff gating**: `FrameDiffer` (`160x90` grayscale with clock/tray mask) suppresses unchanged frames before encoding so idle 24/7 watching consumes ~0 tokens.
- **OS-level safety latch**: `Esc x 2` within 1000ms triggers `killed`, and physical pointer movement `> 12px` during an active action batch triggers `paused`, emitting `safety.triggered` over stdio NDJSON.
- **Synthetic event tagging**: `MIKI_SYNTHETIC_MAGIC` tags synthetic OS events so global safety hooks never self-trigger.

## Build
```bash
cd packages/desk-rs
cargo build --release
```
Set `MIKI_DESK_BIN` to point to the compiled binary, or place it at `packages/desk-rs/target/release/miki-desk` (`.exe` on Windows).

## OS Permissions
- **Windows 10/11**: Standard user works for normal windows; UIPI blocks `SendInput` into elevated/Admin windows and UAC Secure Desktop prompts unless a signed `uiAccess="true"` helper is used.
- **macOS 14+ / 15+**: Grant **Screen & System Audio Recording** and **Accessibility** TCC permissions. Use a stable Developer ID signing identity so updates don't invalidate grants.
- **Linux Wayland**: First session opens XDG Desktop Portal permission dialog (`ScreenCast` + `RemoteDesktop`). Persist `restore_token` to avoid re-prompting. Opt-in `evdev` global hooks require `input` group membership.
