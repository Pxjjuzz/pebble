![demo](docs/demo.gif)

> The GIF above is a placeholder rendered from the sprite code. Replace `docs/demo.gif` with a screen recording of the real window.

# Pebble

A tiny blue blob that lives on your desktop. Pebble v0.1 is a transparent, frameless, always-on-top 128×128 window with a Canvas 2D character: drag it around, let go, and it falls to the bottom of your screen and lands.

Built with [Tauri 2](https://tauri.app) (Rust + TypeScript + Vite), vanilla TypeScript, and Canvas 2D. No UI framework, no game engine.

## What it does

- **Idle** – smiles, bobs gently, blinks now and then.
- **Drag** – left-click and hold to pick it up; the window follows the cursor. It squashes and makes a little "o" mouth.
- **Fall** – release and it drops with gravity, stretching into a "wheee" face, then lands at the bottom edge of the current monitor and returns to idle.
- **Sleep** – closed eyes; the renderer supports it, but nothing triggers it yet.

The pet stays inside the monitor it was launched on (it is clamped to the monitor's edges while dragged). Its floor is the monitor's bottom edge rather than the work area above the taskbar, so on Windows it comes to rest on top of the taskbar.

## Prerequisites

- **Node.js** 20.19+ or 22.12+ and **npm**
- **Rust** stable 1.92 or newer via [rustup](https://rustup.rs) (Tauri 2.13's minimum)
- Platform tooling:
  - **Windows** – Microsoft C++ Build Tools ("Desktop development with C++") and WebView2 (already installed on Windows 10/11).
  - **macOS** – Xcode Command Line Tools: `xcode-select --install`.
  - **Linux** – WebKitGTK and friends, e.g. on Debian/Ubuntu:
    ```bash
    sudo apt install libwebkit2gtk-4.1-dev build-essential curl wget file libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev
    ```
    See the [Tauri prerequisites](https://tauri.app/start/prerequisites/) for other distros.

## Run it

```bash
npm install
npm run tauri icon ./icon.png   # optional: regenerate app icons from the 1024x1024 source
npm run tauri dev
```

`npm run tauri dev` starts Vite on `http://localhost:1420`, compiles the Rust shell, and opens Pebble at the bottom-center of your current monitor. The first Rust build takes a few minutes; later ones are quick.

To build a release bundle:

```bash
npm run tauri build
```

Installers land in `src-tauri/target/release/bundle/`.

### Icons

A default `icon.png` (1024×1024) and the generated icon set in `src-tauri/icons/` are included, so the app runs out of the box. To use your own artwork, drop a square 1024×1024 PNG named `icon.png` in the project root and run `npm run tauri icon ./icon.png`. The `tauri icon` command also creates `src-tauri/icons/android/` and `src-tauri/icons/ios/`; they are unused and safe to delete.

### Quitting

There is no tray icon or context menu yet (that is v0.3). While developing, press `Ctrl+C` in the terminal running `npm run tauri dev`. A built app can be closed from Task Manager (Windows), Activity Monitor (macOS), or `pkill pebble` / `killall pebble` (Linux).

## Scripts

| Command | What it does |
| --- | --- |
| `npm run dev` | Vite dev server only (no Tauri window) |
| `npm run build` | Type-check with `tsc` and build the frontend into `dist/` |
| `npm run tauri dev` | Run the desktop app in development |
| `npm run tauri build` | Build release installers |
| `npm run tauri icon ./icon.png` | Regenerate `src-tauri/icons/` from a 1024×1024 PNG |

## How it works

- **Window** (`src-tauri/tauri.conf.json`) – 128×128, `decorations: false`, `transparent: true`, `alwaysOnTop: true`, `skipTaskbar: true`, `shadow: false`, `resizable: false`. It starts hidden (`visible: false`), and the frontend positions it before calling `show()` so it never flashes at the wrong spot. `app.macOSPrivateApi` and the `macos-private-api` Cargo feature are enabled for transparency on macOS.
- **Permissions** (`src-tauri/capabilities/default.json`) – only window commands needed for positioning, monitor lookup, scale factor, and showing the window.
- **Coordinates** (`src/main.ts`) – the window position is stored in **physical pixels** everywhere. At init the app reads the scale factor, outer size, and current monitor bounds once; the floor is `monitor.y + monitor.height - window.height`. Pointer deltas (`screenX`/`screenY`, CSS pixels) are multiplied by the scale factor before being applied.
- **Drag** – `pointerdown` captures the pointer and enters `drag`; `pointermove` updates the target position; `pointerup` (or lost capture) enters `fall` with zero velocity. Updates are coalesced to one `setPosition` call per animation frame, and never more often than every 8 ms.
- **Gravity** – each frame in `fall`: `velocityY += 1.2`, `pos.y += velocityY`, clamped to the floor. On landing the state returns to `idle`.
- **Rendering** (`src/sprite.ts`) – `drawPet(ctx, state, time)` draws the blob, face, squash/stretch and idle bob. The canvas backing store is `innerWidth/height × devicePixelRatio` and the context is scaled with `ctx.setTransform(dpr, 0, 0, dpr, 0, 0)`, so all drawing math stays in CSS pixels and stays sharp on HiDPI screens.

## Known issues and limits (v0.1)

- **Linux transparency** – on some compositors (notably several Wayland setups) a transparent window can show up with a blank white or black background. This is a compositor/Tauri issue and is not chased in v0.1; X11 with a compositing manager generally works.
- **Linux always-on-top / skip-taskbar** – depends on the window manager; some ignore one or both hints.
- **Multi-monitor** – the floor and side walls are read once at launch from the current monitor. Dragging Pebble to a monitor with a different DPI scale or resolution is not re-measured yet; it will be clamped to the launch monitor's bounds.
- **Frame-rate** – gravity is tuned for 60 fps (`1.2` per frame); on 120/144 Hz displays it falls proportionally faster.
- **Click-through** – the whole 128×128 box catches the mouse, including transparent pixels around the blob. Click-through is planned for v0.2.
- **No way to quit from the UI** – no tray icon or context menu yet (v0.3).
- **macOS** – transparency relies on the private API (`macOSPrivateApi: true`). Without it the window is opaque.

## Not in v0.1

Click-through on transparent pixels (v0.2), skin packs / `pet.json` loader (v0.3), tray icon, settings window, context menu (v0.3), actions / pomodoro / reminders (v0.5). No networking, analytics, or telemetry.

## Project layout

```
pebble/
├─ index.html                 # transparent page + canvas, inline CSS
├─ package.json
├─ tsconfig.json
├─ vite.config.ts
├─ icon.png                   # 1024x1024 icon source
├─ docs/demo.gif              # placeholder demo GIF
├─ src/
│  ├─ main.ts                 # window setup, drag, gravity, state machine, rAF loop
│  └─ sprite.ts               # drawPet(ctx, state, time) — programmatic blob renderer
└─ src-tauri/
   ├─ Cargo.toml
   ├─ build.rs
   ├─ tauri.conf.json
   ├─ capabilities/default.json
   ├─ icons/                  # generated by `npm run tauri icon ./icon.png`
   └─ src/
      ├─ main.rs
      └─ lib.rs
```
