import {
  currentMonitor,
  getCurrentWindow,
  PhysicalPosition,
  primaryMonitor,
} from "@tauri-apps/api/window";
import { drawPet, type PetState } from "./sprite";

const GRAVITY = 1.2; // physical px per frame, added to velocityY each frame
const MOVE_THROTTLE_MS = 8; // minimum gap between setPosition IPC calls

const canvas = document.querySelector<HTMLCanvasElement>("#pet")!;
const ctx = canvas.getContext("2d")!;
const win = getCurrentWindow();

let state: PetState = "idle";
let scale = 1;

// Window geometry, all in physical pixels. `pos` is the source of truth that
// gravity and dragging mutate; `sent` is the last position handed to the OS.
let pos = { x: 0, y: 0 };
let sent = { x: Number.NaN, y: Number.NaN };
let bounds = { minX: 0, maxX: 0, minY: 0, floorY: 0 };

let velocityY = 0;
let lastMoveAt = 0;
let moveInFlight = false;

type Drag = {
  pointerId: number;
  screenX: number;
  screenY: number;
  winX: number;
  winY: number;
};
let drag: Drag | null = null;

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

function resizeCanvas(): void {
  // Back the canvas with device pixels, then draw in CSS pixels.
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round(window.innerWidth * dpr);
  canvas.height = Math.round(window.innerHeight * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}

async function init(): Promise<void> {
  scale = await win.scaleFactor();
  const outer = await win.outerSize();
  const monitor = (await currentMonitor()) ?? (await primaryMonitor());

  if (monitor) {
    bounds = {
      minX: monitor.position.x,
      maxX: monitor.position.x + monitor.size.width - outer.width,
      minY: monitor.position.y,
      floorY: monitor.position.y + monitor.size.height - outer.height,
    };
  } else {
    // No monitor info (should not happen): fall back to the browser's screen metrics.
    const width = Math.round(window.screen.width * scale);
    const height = Math.round(window.screen.height * scale);
    bounds = { minX: 0, maxX: width - outer.width, minY: 0, floorY: height - outer.height };
  }

  // Launch at the bottom-center of the current monitor, already landed.
  pos = {
    x: clamp(Math.round(bounds.minX + (bounds.maxX - bounds.minX) / 2), bounds.minX, bounds.maxX),
    y: bounds.floorY,
  };

  resizeCanvas();
  await win.setPosition(new PhysicalPosition(pos.x, pos.y));
  await win.show();
  // Some Linux WMs ignore moves on unmapped windows; re-assert once it is shown.
  await win.setPosition(new PhysicalPosition(pos.x, pos.y));
  sent = { ...pos };

  requestAnimationFrame(frame);
}

function frame(now: number): void {
  if (state === "fall") {
    // Gravity in physical px per frame: accelerate, integrate, land on the floor.
    velocityY += GRAVITY;
    pos.y += velocityY;
    if (pos.y >= bounds.floorY) {
      pos.y = bounds.floorY;
      velocityY = 0;
      state = "idle";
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
  canvas.setPointerCapture(event.pointerId);
});

canvas.addEventListener("pointermove", (event) => {
  if (!drag || event.pointerId !== drag.pointerId) return;

  // screenX/screenY are CSS px on the virtual desktop; window positions are
  // physical px, so the delta is multiplied by the scale factor. The result is
  // picked up by syncWindow() on the next animation frame.
  pos.x = clamp(drag.winX + (event.screenX - drag.screenX) * scale, bounds.minX, bounds.maxX);
  pos.y = clamp(drag.winY + (event.screenY - drag.screenY) * scale, bounds.minY, bounds.floorY);
});

function releaseDrag(event: PointerEvent): void {
  if (!drag || event.pointerId !== drag.pointerId) return;
  drag = null;
  if (canvas.hasPointerCapture(event.pointerId)) {
    canvas.releasePointerCapture(event.pointerId);
  }
  state = "fall";
  velocityY = 0; // released from rest; gravity takes over on the next frame
}

canvas.addEventListener("pointerup", releaseDrag);
canvas.addEventListener("pointercancel", releaseDrag);
canvas.addEventListener("lostpointercapture", (event) => {
  // Capture can also be lost without a pointerup (e.g. the window loses focus).
  if (!drag || event.pointerId !== drag.pointerId) return;
  drag = null;
  state = "fall";
  velocityY = 0;
});

window.addEventListener("resize", resizeCanvas);
window.addEventListener("contextmenu", (event) => event.preventDefault());

void init();
