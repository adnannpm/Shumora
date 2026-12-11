# Kitty graphics feasibility

**Decision for #61: defer implementation.** The current terminal does not draw
Kitty images. Keep the existing renderer and README limitation intact. Revisit
after a supported Ghostty Web release exposes image placement and lifecycle APIs.

## What was tested

- Shumora v2.0 revision b5678b3, Ghostty Web 0.4.0 from the lockfile, Chromium
  158.0.8127.0 on Linux x64.
- The [smoke probe](../scripts/kitty-graphics-spike.mjs) starts the actual
  Shumora renderer with its Tauri Vite configuration, bundled Ghostty WASM and
  real canvas. The PTY bridge alone is mocked. Two split panes and another tab
  receive valid direct-transfer frames containing a known magenta 16×16 image.
- Direct PNG and RGB yielded no magenta image pixels in the splits; a PNG frame
  broken across two output events also yielded no image pixels after switching
  tabs. The canvas probe first detected a magenta ANSI background as a positive
  control. Text before and after each frame remained visible in that session's
  text snapshot, without copying graphics bytes into another pane, and the
  graphics capability query produced no terminal input response.
- The exact b5678b3 revision also built and opened as a native Tauri 2.12.6
  desktop binary under WebKitGTK 2.52.6 and Xvfb. The environment refused Unix
  socket creation with EPERM, so its current separate PTY owner could not
  start. Native PTY verification on that exact revision is incomplete.
- A retained Shumora v2.0 build at 29ca570, using the same Tauri and Ghostty Web
  versions and a byte-identical terminal engine, passed the two split panes
  and switched-tab fixture with real PTYs in WebKitGTK. No image pixels or
  graphics payload appeared in the tested panes; the normal text markers and
  the truecolour positive control appeared. This is corroboration on a nearby
  desktop build, not a substitute for testing the exact revision outside
  the restricted environment.
- Filesystem/shared-memory transfers, animation and large/malformed transfers
  were not exercised; no claim is made about their resource consumption.

Run the Chromium check from the repository root after installing dependencies.
Use Playwright's installed Chromium or set CHROMIUM_PATH to a compatible binary:

    node scripts/kitty-graphics-spike.mjs

To complete the native check, build Shumora on a Linux desktop that meets
[the Tauri prerequisites](./tauri-preview.md), open a shell tab and run the
following commands from the repository. Repeat in each half of a split and
after switching tabs. On the present pin, the expected result is BEFORE-AFTER
and no magenta rectangle; verify the same text in Open scrollback as text.

    node scripts/kitty-graphics-spike.mjs --emit-png
    node scripts/kitty-graphics-spike.mjs --emit-rgb

## Options and guardrails

[Herdr's configuration](https://herdr.dev/tui/docs/configuration/#kitty-graphics)
documents Kitty support in compatible environments. That does not make the
protocol available in Shumora, which embeds Ghostty **Web**, not the standalone
Ghostty desktop renderer. The upstream [Ghostty Web proposal](https://github.com/coder/ghostty-web/pull/197)
describes a browser overlay as a workaround, including known scrollback and
overdraw limitations. It is not part of our current dependency. We should
prefer a supported upstream release rather than use an unmerged patch, fork
the renderer, or expand scope into clipboard images or sending images to agents.

A future design should start with opt-in, directly transmitted static images
and keep graphics data per session and generation. Check declared dimensions,
encoded bytes and total decoded/in-flight memory before decoding or painting.
Drop oversized, unsupported or incomplete frames without displaying their
payload as text; a bounded stream parser should recover at the frame terminator
or cancellation and let subsequent text through. Do not open file paths,
shared-memory handles, URLs or metadata referenced from terminal output.
Release image and decode resources on clear, close, restart and generation
change; keep graphics out of plain-text scrollback, logs, and saved transcripts.

When a supported release is available, estimate **2–4 engineering days** to
integrate and validate the direct-image subset. A custom parser and overlay
would take at least **1–2 weeks** given the need to verify placement, bounded
decoding, clipping, resize, scroll, scale, tabs, splits, cleanup, and native
WebKitGTK behavior. Both are estimates, not features scheduled by this spike.
