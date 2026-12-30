export type PetState = "idle" | "drag" | "fall" | "sleep";

const BODY_RADIUS = 36;
const BOTTOM_MARGIN = 4; // gap between the blob's baseline and the window's bottom edge
const EYE_X = 13;
const EYE_Y = -6;
const INK = "#13233f";
const TONGUE = "#ff8fa3";

type Pose = {
  scaleX: number;
  scaleY: number;
  tilt: number;
};

function poseFor(state: PetState, time: number): Pose {
  switch (state) {
    case "drag":
      // Squashed like a stress ball, swaying a little while held.
      return { scaleX: 1.14, scaleY: 0.84, tilt: Math.sin(time / 110) * 0.035 };
    case "fall":
      return { scaleX: 0.86, scaleY: 1.24, tilt: 0 };
    case "sleep":
      return { scaleX: 1.03, scaleY: 0.97 + Math.sin(time / 900) * 0.015, tilt: 0 };
    case "idle":
      return { scaleX: 1, scaleY: 1, tilt: 0 };
  }
}

/**
 * Draws Pebble on a transparent canvas. `time` is a millisecond timestamp
 * (a rAF timestamp or performance.now()) used to drive the idle animation.
 */
export function drawPet(ctx: CanvasRenderingContext2D, state: PetState, time: number): void {
  // The context is pre-scaled by devicePixelRatio, so everything below is in CSS px.
  const dpr = ctx.getTransform().a || 1;
  const width = ctx.canvas.width / dpr;
  const height = ctx.canvas.height / dpr;
  ctx.clearRect(0, 0, width, height);

  const pose = poseFor(state, time);
  const bob = state === "idle" ? Math.sin(time / 320) * 2 : 0;

  ctx.save();
  // Anchor transforms on the blob's baseline so squash and stretch keep it grounded.
  ctx.translate(width / 2, height - BOTTOM_MARGIN + bob);
  ctx.rotate(pose.tilt);
  ctx.scale(pose.scaleX, pose.scaleY);
  ctx.translate(0, -BODY_RADIUS);

  drawBody(ctx);
  drawFace(ctx, state, time);

  ctx.restore();
}

function drawBody(ctx: CanvasRenderingContext2D): void {
  const r = BODY_RADIUS;

  const fill = ctx.createRadialGradient(-r * 0.35, -r * 0.45, r * 0.1, 0, 0, r * 1.05);
  fill.addColorStop(0, "#9bd8ff");
  fill.addColorStop(0.42, "#4f9ff5");
  fill.addColorStop(1, "#2563d8");

  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = "rgba(20, 56, 140, 0.45)";
  ctx.stroke();

  // Glossy highlights, clipped to the body.
  ctx.save();
  ctx.beginPath();
  ctx.arc(0, 0, r - 1.5, 0, Math.PI * 2);
  ctx.clip();
  ctx.beginPath();
  ctx.ellipse(-r * 0.34, -r * 0.52, r * 0.34, r * 0.17, -0.55, 0, Math.PI * 2);
  ctx.fillStyle = "rgba(255, 255, 255, 0.38)";
  ctx.fill();
  ctx.beginPath();
  ctx.arc(-r * 0.62, -r * 0.2, r * 0.06, 0, Math.PI * 2);
  ctx.fillStyle = "rgba(255, 255, 255, 0.5)";
  ctx.fill();
  ctx.restore();
}

function drawFace(ctx: CanvasRenderingContext2D, state: PetState, time: number): void {
  drawCheeks(ctx);

  if (state === "sleep") {
    drawClosedEye(ctx, -EYE_X, EYE_Y);
    drawClosedEye(ctx, EYE_X, EYE_Y);
    drawSmile(ctx, 6.5, 2.8);
    return;
  }

  if (state === "drag") {
    drawOpenEye(ctx, -EYE_X, EYE_Y, 4.8, 6.6, 1);
    drawOpenEye(ctx, EYE_X, EYE_Y, 4.8, 6.6, 1);
    drawO(ctx);
    return;
  }

  if (state === "fall") {
    drawOpenEye(ctx, -EYE_X, EYE_Y - 1, 5.2, 7.2, 1);
    drawOpenEye(ctx, EYE_X, EYE_Y - 1, 5.2, 7.2, 1);
    drawWheee(ctx);
    return;
  }

  const open = idleEyeOpen(time);
  drawOpenEye(ctx, -EYE_X, EYE_Y, 4.6, 6.2, open);
  drawOpenEye(ctx, EYE_X, EYE_Y, 4.6, 6.2, open);
  drawSmile(ctx, 9, 3);
}

function drawCheeks(ctx: CanvasRenderingContext2D): void {
  ctx.fillStyle = "rgba(255, 150, 175, 0.38)";
  for (const side of [-1, 1]) {
    ctx.beginPath();
    ctx.ellipse(side * 21, 6.5, 5.5, 3.4, side * -0.15, 0, Math.PI * 2);
    ctx.fill();
  }
}

// A quick blink every few seconds so the idle pet feels alive.
function idleEyeOpen(time: number): number {
  const phase = time % 3800;
  if (phase < 3640) return 1;
  return Math.abs((phase - 3640) / 80 - 1); // 1 -> 0 -> 1 over 160ms
}

function drawOpenEye(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  rx: number,
  ry: number,
  open: number,
): void {
  const ryOpen = Math.max(0.8, ry * open);
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ryOpen, 0, 0, Math.PI * 2);
  ctx.fillStyle = INK;
  ctx.fill();

  const glint = Math.min(1, Math.max(0, (open - 0.4) / 0.5));
  if (glint > 0) {
    ctx.beginPath();
    ctx.arc(x + rx * 0.32, y - ryOpen * 0.4, rx * 0.36, 0, Math.PI * 2);
    ctx.fillStyle = `rgba(255, 255, 255, ${0.9 * glint})`;
    ctx.fill();
  }
}

function drawClosedEye(ctx: CanvasRenderingContext2D, x: number, y: number): void {
  ctx.beginPath();
  ctx.arc(x, y - 3.2, 5.6, Math.PI * 0.18, Math.PI * 0.82);
  ctx.strokeStyle = INK;
  ctx.lineWidth = 3;
  ctx.lineCap = "round";
  ctx.stroke();
}

// Smile with its lowest point always at y = 17, whatever the radius.
function drawSmile(ctx: CanvasRenderingContext2D, radius: number, lineWidth: number): void {
  ctx.beginPath();
  ctx.arc(0, 17 - radius, radius, Math.PI * 0.2, Math.PI * 0.8);
  ctx.strokeStyle = INK;
  ctx.lineWidth = lineWidth;
  ctx.lineCap = "round";
  ctx.stroke();
}

function drawO(ctx: CanvasRenderingContext2D): void {
  ctx.beginPath();
  ctx.ellipse(0, 13, 4.4, 5.2, 0, 0, Math.PI * 2);
  ctx.fillStyle = INK;
  ctx.fill();
}

function drawWheee(ctx: CanvasRenderingContext2D): void {
  ctx.save();
  ctx.beginPath();
  ctx.ellipse(0, 12.5, 9.5, 11, 0, 0, Math.PI * 2);
  ctx.fillStyle = INK;
  ctx.fill();
  ctx.clip();

  // Tongue peeking up from the bottom of the open mouth.
  ctx.beginPath();
  ctx.ellipse(0, 22, 6.5, 5, 0, 0, Math.PI * 2);
  ctx.fillStyle = TONGUE;
  ctx.fill();
  ctx.restore();
}
