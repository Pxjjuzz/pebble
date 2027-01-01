import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { load, type Store } from "@tauri-apps/plugin-store";
import {
  availableMonitors,
  currentMonitor,
  cursorPosition,
  getCurrentWindow,
  PhysicalPosition,
  primaryMonitor,
  type Monitor,
} from "@tauri-apps/api/window";
import { drawPet, type PetState } from "./sprite";

const GRAVITY = 1.2; // physical px per frame, added to velocityY each frame
const MOVE_THROTTLE_MS = 8; // minimum gap between setPosition IPC calls

const POLL_INTERVAL_MS = 33; // ~30 fps cursor sampling for click-through
const ALPHA_THRESHOLD = 10; // canvas alpha above this counts as "on the pet"
const SAVED_POSITION_MARGIN = 50; // physical px tolerance around each monitor
const RESET_BOTTOM_GAP = 40; // CSS px above the floor for "Reset Position"

const STORE_FILE = "pebble.json";
const STORE_POSITION_KEY = "position";
const MENU_ACTION_EVENT = "menu-action";

const canvas = document.querySelector<HTMLCanvasElement>("#pet")!;
const ctx = canvas.getContext("2d")!;
const win = getCurrentWindow();

let state: PetState = "idle";
let scale = 1;

// Window geometry, all in physical pixels. `pos` is the source of truth that
// gravity and dragging mutate; `sent` is the last position handed to the OS.
let pos = { x: 0, y: 0 };
let sent = { x: Number.NaN, y: Number.NaN };
let outer = { width: 128, height: 128 };
let monitors: MonitorInfo[] = [];

let velocityY = 0;
let lastMoveAt = 0;
let moveInFlight = false;

// Falling targets the floor of the monitor under the window. The target is
// resolved once per fall (never per frame); `fallToken` discards stale results
// if the pet is caught, moved, or hidden while the query is in flight.
let fallFloorY = 0;
let fallToken = 0;

type Drag = {
  pointerId: number;
  screenX: number;
  screenY: number;
  winX: number;
  winY: number;
};
let drag: Drag | null = null;

let store: Store | null = null;
let initialized = false;
let isHidden = true;

let pollTimer: number | null = null;
let pollBusy = false;
let lastIgnore: boolean | null = null;

let markReady: () => void = () => {};
const ready = new Promise<void>((resolve) => {
  markReady = resolve;
});
let menuChain: Promise<void> = Promise.resolve();

type MonitorInfo = { x: number; y: number; width: number; height: number };

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

function toMonitorInfo(monitor: Monitor): MonitorInfo {
  return {
    x: monitor.position.x,
    y: monitor.position.y,
    width: monitor.size.width,
    height: monitor.size.height,
  };
}

async function settle<T>(promise: Promise<T>): Promise<T | null> {
  try {
    return await promise;
  } catch {
    return null;
  }
}

// Last-resort monitor when the OS gives us nothing (should not happen in practice).
function fallbackMonitor(): MonitorInfo {
  return {
    x: 0,
    y: 0,
    width: Math.round(window.screen.width * scale),
    height: Math.round(window.screen.height * scale),
  };
}

function knownMonitors(): MonitorInfo[] {
  return monitors.length > 0 ? monitors : [fallbackMonitor()];
}

async function readOuterSize(): Promise<{ width: number; height: number }> {
  try {
    const size = await win.outerSize();
    if (size.width > 0 && size.height > 0) {
      return { width: size.width, height: size.height };
    }
  } catch {
    // Keep the current value.
  }
  return outer;
}

function floorFor(monitor: MonitorInfo): number {
  return monitor.y + monitor.height - outer.height;
}

function monitorContainingPoint(x: number, y: number): MonitorInfo | null {
  for (const monitor of knownMonitors()) {
    if (
      x >= monitor.x &&
      x < monitor.x + monitor.width &&
      y >= monitor.y &&
      y < monitor.y + monitor.height
    ) {
      return monitor;
    }
  }
  return null;
}

function nearestMonitorToPoint(x: number, y: number): MonitorInfo {
  const list = knownMonitors();
  let best = list[0];
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const monitor of list) {
    const cx = clamp(x, monitor.x, monitor.x + monitor.width);
    const cy = clamp(y, monitor.y, monitor.y + monitor.height);
    const distance = (cx - x) ** 2 + (cy - y) ** 2;
    if (distance < bestDistance) {
      bestDistance = distance;
      best = monitor;
    }
  }
  return best;
}

// Virtual-desktop bounding box used while dragging, so the pet can cross from
// one monitor to another. On release the fall lands on whichever monitor the
// window is actually on.
function desktopBounds(): { minX: number; maxX: number; minY: number; maxY: number } {
  const list = knownMonitors();
  const minX = Math.min(...list.map((m) => m.x));
  const minY = Math.min(...list.map((m) => m.y));
  const maxRight = Math.max(...list.map((m) => m.x + m.width));
  const maxBottom = Math.max(...list.map((m) => m.y + m.height));
  return {
    minX,
    maxX: Math.max(minX, maxRight - outer.width),
    minY,
    maxY: Math.max(minY, maxBottom - outer.height),
  };
}

// A saved position counts as "on a monitor" if it is inside one, with a small
// tolerance around the edges so windows parked right at a screen edge survive.
function isOnAnyMonitor(p: { x: number; y: number }, list: MonitorInfo[]): boolean {
  return list.some(
    (m) =>
      p.x >= m.x - SAVED_POSITION_MARGIN &&
      p.x <= m.x + m.width + SAVED_POSITION_MARGIN &&
      p.y >= m.y - SAVED_POSITION_MARGIN &&
      p.y <= m.y + m.height + SAVED_POSITION_MARGIN,
  );
}

// Clamp a point to the nearest fully-visible spot on any monitor.
function clampToMonitors(x: number, y: number): { x: number; y: number } {
  let bestX = x;
  let bestY = y;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const monitor of knownMonitors()) {
    const minX = monitor.x;
    const maxX = Math.max(minX, monitor.x + monitor.width - outer.width);
    const minY = monitor.y;
    const maxY = Math.max(minY, monitor.y + monitor.height - outer.height);
    const cx = clamp(x, minX, maxX);
    const cy = clamp(y, minY, maxY);
    const distance = (cx - x) ** 2 + (cy - y) ** 2;
    if (distance < bestDistance) {
      bestDistance = distance;
      bestX = cx;
      bestY = cy;
    }
  }
  return { x: Math.round(bestX), y: Math.round(bestY) };
}

function bottomCenterOf(monitor: MonitorInfo): { x: number; y: number } {
  const maxX = Math.max(monitor.x, monitor.x + monitor.width - outer.width);
  const maxY = Math.max(monitor.y, monitor.y + monitor.height - outer.height);
  return {
    x: Math.round(clamp(monitor.x + (monitor.width - outer.width) / 2, monitor.x, maxX)),
    y: Math.round(clamp(monitor.y + monitor.height - outer.height, monitor.y, maxY)),
  };
}

function resizeCanvas(): void {
  // Back the canvas with device pixels, then draw in CSS pixels.
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round(window.innerWidth * dpr);
  canvas.height = Math.round(window.innerHeight * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}

// ---------------------------------------------------------------------------
// Position persistence (tauri-plugin-store)
// ---------------------------------------------------------------------------

async function openStore(): Promise<void> {
  try {
    store = await load(STORE_FILE, { autoSave: false });
  } catch (error) {
    console.warn("Pebble: position store unavailable", error);
    store = null;
  }
}

async function readSavedPosition(): Promise<{ x: number; y: number } | null> {
  if (!store) return null;
  try {
    const value = await store.get<unknown>(STORE_POSITION_KEY);
    if (value && typeof value === "object") {
      const { x, y } = value as { x?: unknown; y?: unknown };
      if (typeof x === "number" && typeof y === "number" && Number.isFinite(x) && Number.isFinite(y)) {
        return { x, y };
      }
    }
  } catch (error) {
    console.warn("Pebble: could not read saved position", error);
  }
  return null;
}

let saveChain: Promise<void> = Promise.resolve();

function savePosition(): Promise<void> {
  const snapshot = { x: Math.round(pos.x), y: Math.round(pos.y) };
  saveChain = saveChain.then(async () => {
    if (!store) return;
    try {
      await store.set(STORE_POSITION_KEY, snapshot);
      await store.save();
    } catch (error) {
      console.warn("Pebble: could not save position", error);
    }
  });
  return saveChain;
}

// ---------------------------------------------------------------------------
// Menu actions (tray icon and right-click menu both emit these from Rust)
// ---------------------------------------------------------------------------

async function toggleVisibility(): Promise<void> {
  try {
    if (await win.isVisible()) {
      await win.hide();
      isHidden = true;
      stopPolling();

      // If the window was hidden mid-drag, let the pet fall once it is shown again.
      if (drag) {
        const pointerId = drag.pointerId;
        drag = null;
        if (canvas.hasPointerCapture(pointerId)) {
          canvas.releasePointerCapture(pointerId);
        }
        startFall();
      }
    } else {
      await win.show();
      isHidden = false;
      lastIgnore = null; // force the polling loop to recompute from scratch
      startPolling();
    }
  } catch (error) {
    console.warn("Pebble: failed to toggle visibility", error);
  }
}

async function resetPosition(): Promise<void> {
  // Refresh the monitor list and ask for the primary monitor at click time.
  const list = await settle(availableMonitors());
  if (list && list.length > 0) {
    monitors = list.map(toMonitorInfo);
  }
  const primaryRaw = await settle(primaryMonitor());
  const target = primaryRaw ? toMonitorInfo(primaryRaw) : knownMonitors()[0];

  const maxX = Math.max(target.x, target.x + target.width - outer.width);
  const x = Math.round(clamp(target.x + (target.width - outer.width) / 2, target.x, maxX));
  const y = Math.round(
    Math.max(target.y, target.y + target.height - outer.height - RESET_BOTTOM_GAP * scale),
  );

  // Cancel any drag or in-flight fall and place the pet directly at the target.
  fallToken++;
  if (drag) {
    const pointerId = drag.pointerId;
    drag = null;
    if (canvas.hasPointerCapture(pointerId)) {
      canvas.releasePointerCapture(pointerId);
    }
  }
  state = "idle";
  velocityY = 0;
  pos = { x, y };
  sent = { x: Number.NaN, y: Number.NaN };

  try {
    await win.setPosition(new PhysicalPosition(pos.x, pos.y));
    sent = { ...pos };
  } catch {
    // syncWindow() retries on the next animation frame.
  }

  lastIgnore = null; // make the click-through polling recompute immediately
  if (!isHidden) startPolling();
  await savePosition();
}

function queueMenuAction(action: string): void {
  menuChain = menuChain
    .then(async () => {
      await ready;
      if (action === "toggle") {
        await toggleVisibility();
      } else if (action === "reset-position") {
        await resetPosition();
      }
    })
    .catch((error) => {
      console.warn("Pebble: menu action failed", error);
    });
}

// ---------------------------------------------------------------------------
// Click-through polling
// ---------------------------------------------------------------------------

function startPolling(): void {
  if (pollTimer !== null) return;
  pollTimer = window.setInterval(() => {
    void pollCursor();
  }, POLL_INTERVAL_MS);
}

function stopPolling(): void {
  if (pollTimer !== null) {
    window.clearInterval(pollTimer);
    pollTimer = null;
  }
}

// Sample the canvas alpha under the cursor. `localX`/`localY` are physical
// pixels relative to the window, which is exactly the coordinate space of the
// canvas backing store (the canvas is devicePixelRatio-scaled), so no CSS-pixel
// conversion is needed here: getImageData ignores the context transform.
function sampleAlpha(localX: number, localY: number): number {
  const px = clamp(Math.floor(localX), 0, canvas.width - 1);
  const py = clamp(Math.floor(localY), 0, canvas.height - 1);
  return ctx.getImageData(px, py, 1, 1).data[3];
}

async function applyIgnoreMouse(ignore: boolean): Promise<void> {
  if (ignore === lastIgnore) return;
  lastIgnore = ignore;
  try {
    await win.setIgnoreCursorEvents(ignore);
  } catch (error) {
    lastIgnore = null; // unknown state: retry on the next tick
    console.warn("Pebble: setIgnoreCursorEvents failed", error);
  }
}

async function pollCursor(): Promise<void> {
  if (pollBusy || isHidden || !initialized) return;
  pollBusy = true;
  try {
    // During a drag the window follows the cursor. Keep accepting pointer
    // events even if a fast drag briefly puts the cursor on a transparent pixel.
    if (drag) {
      await applyIgnoreMouse(false);
      return;
    }

    const cursor = await cursorPosition();
    if (!cursor || isHidden) return;

    const localX = cursor.x - Math.round(pos.x);
    const localY = cursor.y - Math.round(pos.y);

    if (localX < 0 || localY < 0 || localX >= canvas.width || localY >= canvas.height) {
      await applyIgnoreMouse(true);
      return;
    }

    const alpha = sampleAlpha(localX, localY);
    await applyIgnoreMouse(alpha <= ALPHA_THRESHOLD);
  } catch {
    // Cursor queries can fail transiently (e.g. while displays are changing).
  } finally {
    pollBusy = false;
  }
}

// ---------------------------------------------------------------------------
// Window setup, drag, gravity, animation
// ---------------------------------------------------------------------------

async function init(): Promise<void> {
  // Register before the window is shown so no tray/context-menu click is lost.
  try {
    await listen<string>(MENU_ACTION_EVENT, (event) => {
      queueMenuAction(event.payload);
    });
  } catch (error) {
    console.warn("Pebble: menu actions unavailable", error);
  }

  scale = await win.scaleFactor();
  outer = await readOuterSize();

  // Read every attached monitor once at startup. The list drives drag bounds
  // and saved-position validation; it is refreshed again whenever a fall starts.
  const list = await settle(availableMonitors());
  if (list && list.length > 0) {
    monitors = list.map(toMonitorInfo);
  }

  let primary: MonitorInfo | null = null;
  const primaryRaw = await settle(primaryMonitor());
  if (primaryRaw) primary = toMonitorInfo(primaryRaw);
  if (!primary) {
    const currentRaw = await settle(currentMonitor());
    if (currentRaw) primary = toMonitorInfo(currentRaw);
  }
  if (!primary && monitors.length > 0) primary = monitors[0];
  if (!primary) primary = fallbackMonitor();
  if (monitors.length === 0) monitors = [primary];

  // Load the persisted position. If it was saved on a monitor that is no longer
  // attached (or is otherwise off-screen), fall back to primary bottom-center.
  await openStore();
  const saved = await readSavedPosition();
  pos =
    saved && isOnAnyMonitor(saved, monitors)
      ? clampToMonitors(saved.x, saved.y)
      : bottomCenterOf(primary);

  resizeCanvas();
  await win.setPosition(new PhysicalPosition(pos.x, pos.y));
  await win.show();
  // Some Linux WMs ignore moves on unmapped windows; re-assert once it is shown.
  await win.setPosition(new PhysicalPosition(pos.x, pos.y));
  sent = { ...pos };

  isHidden = false;
  initialized = true;
  markReady();

  // Draw one frame before polling starts so alpha sampling sees the blob.
  drawPet(ctx, state, performance.now());
  requestAnimationFrame(frame);
  startPolling();
}

function frame(now: number): void {
  if (state === "fall") {
    // Gravity in physical px per frame: accelerate, integrate, land on the floor.
    velocityY += GRAVITY;
    pos.y += velocityY;
    if (pos.y >= fallFloorY) {
      pos.y = fallFloorY;
      velocityY = 0;
      state = "idle";
      // Persist the resting spot (the release spot was already saved on pointerup).
      void savePosition();
    }
  }

  syncWindow(now);
  drawPet(ctx, state, now);
  requestAnimationFrame(frame);
}

function syncWindow(now: number): void {
  const x = Math.round(pos.x);
  const y = Math.round(pos.y);
  if (x === sent.x && y === sent.y) return;

  // Dragging and falling both land here once per frame. While a call is in
  // flight the newest position waits for the next frame, so IPC calls never
  // pile up, and the 8ms throttle stops bursts from hammering the backend.
  if (moveInFlight || now - lastMoveAt < MOVE_THROTTLE_MS) return;

  sent = { x, y };
  lastMoveAt = now;
  moveInFlight = true;
  win
    .setPosition(new PhysicalPosition(x, y))
    .catch(() => {
      sent = { x: Number.NaN, y: Number.NaN }; // make the next frame retry
    })
    .finally(() => {
      moveInFlight = false;
    });
}

// Start a fall and resolve the landing floor from the monitor the window is
// actually on. The optimistic cached-monitor floor is used until the query
// returns, so the first frames never overshoot.
function startFall(): void {
  state = "fall";
  velocityY = 0;
  const token = ++fallToken;

  const startX = pos.x + outer.width / 2;
  const startY = pos.y + outer.height / 2;
  const guess =
    monitorContainingPoint(startX, startY) ?? nearestMonitorToPoint(startX, startY);
  fallFloorY = floorFor(guess);

  void (async () => {
    const [monitorRaw, list, size] = await Promise.all([
      settle(currentMonitor()),
      settle(availableMonitors()),
      settle(win.outerSize()),
    ]);
    if (token !== fallToken || state !== "fall") return;

    if (list && list.length > 0) {
      monitors = list.map(toMonitorInfo);
    }
    if (size && size.width > 0 && size.height > 0) {
      outer = { width: size.width, height: size.height };
    }

    const cx = pos.x + outer.width / 2;
    const cy = pos.y + outer.height / 2;
    const target = monitorRaw
      ? toMonitorInfo(monitorRaw)
      : (monitorContainingPoint(cx, cy) ?? nearestMonitorToPoint(cx, cy));
    fallFloorY = floorFor(target);

    // If the pet was released over a gap between monitors, pull it onto the
    // landing monitor horizontally so it does not land in empty space.
    const overlapsTarget = pos.x + outer.width > target.x && pos.x < target.x + target.width;
    if (!overlapsTarget) {
      const maxX = Math.max(target.x, target.x + target.width - outer.width);
      pos.x = clamp(pos.x, target.x, maxX);
    }
  })();
}

function endDrag(pointerId: number): void {
  if (!drag || drag.pointerId !== pointerId) return;
  drag = null;
  if (canvas.hasPointerCapture(pointerId)) {
    canvas.releasePointerCapture(pointerId);
  }
  startFall();
  // Save where the drag ended; the landing spot is saved again once it settles.
  void savePosition();
}

canvas.addEventListener("pointerdown", (event) => {
  if (event.button !== 0 || drag) return;
  event.preventDefault();

  drag = {
    pointerId: event.pointerId,
    screenX: event.screenX,
    screenY: event.screenY,
    winX: pos.x,
    winY: pos.y,
  };
  state = "drag";
  velocityY = 0;
  fallToken++; // invalidate any fall monitor query still in flight
  canvas.setPointerCapture(event.pointerId);
});

canvas.addEventListener("pointermove", (event) => {
  if (!drag || event.pointerId !== drag.pointerId) return;

  // screenX/screenY are CSS px on the virtual desktop; window positions are
  // physical px, so the delta is multiplied by the scale factor. The result is
  // picked up by syncWindow() on the next animation frame. The bounding box of
  // all monitors lets the pet be dragged across monitors.
  const bounds = desktopBounds();
  pos.x = clamp(drag.winX + (event.screenX - drag.screenX) * scale, bounds.minX, bounds.maxX);
  pos.y = clamp(drag.winY + (event.screenY - drag.screenY) * scale, bounds.minY, bounds.maxY);
});

canvas.addEventListener("pointerup", (event) => endDrag(event.pointerId));
canvas.addEventListener("pointercancel", (event) => endDrag(event.pointerId));
canvas.addEventListener("lostpointercapture", (event) => {
  // Capture can also be lost without a pointerup (e.g. the window loses focus).
  endDrag(event.pointerId);
});

canvas.addEventListener("contextmenu", (event) => {
  event.preventDefault();
  if (drag) return;
  void invoke("popup_context_menu").catch((error) => {
    console.warn("Pebble: failed to open context menu", error);
  });
});

window.addEventListener("resize", resizeCanvas);

void init().catch((error) => {
  console.error("Pebble: failed to initialise", error);
});
