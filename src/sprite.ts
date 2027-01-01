export type PetState = "idle" | "drag" | "fall" | "sleep" | "happy";

export type PetAnimation = {
  /** -1..1 normalized gaze offset (tracks cursor when nearby or wanders). */
  lookX: number;
  lookY: number;
  /** Horizontal motion velocity in physical px/frame (drives inertia sway). */
  velocityX: number;
  /** Vertical motion velocity in physical px/frame (drives fall stretch & wind). */
  velocityY: number;
  /** 0 = on the floor, 1 = high in the air (controls contact shadow). */
  altitude: number;
  /** True when the cursor is hovering closely over Pebble. */
  hovered: boolean;
  /** Spring-driven squash/stretch impulse (+ = squashed wide, - = tall). */
  squash: number;
  /** Milliseconds spent in the current state. */
  stateTime: number;
  /** 0..1 excitement / blush intensity. */
  excitement: number;
};

const DEFAULT_ANIM: PetAnimation = {
  lookX: 0,
  lookY: 0,
  velocityX: 0,
  velocityY: 0,
  altitude: 0,
  hovered: false,
  squash: 0,
  stateTime: 0,
  excitement: 0,
};

const BODY_RADIUS = 33;
const BOTTOM_MARGIN = 10; // room for shadow & bouncy squash at the bottom
const EYE_X = 12.5;
const EYE_Y = -5;
const INK = "#12213d";
const TONGUE = "#ff85a2";
const CHEEK = "255, 132, 165";

type Particle =
  | {
      kind: "sparkle";
      x: number;
      y: number;
      vx: number;
      vy: number;
      age: number;
      life: number;
      size: number;
      rot: number;
      color: string;
    }
  | {
      kind: "dust";
      x: number;
      y: number;
      vx: number;
      vy: number;
      age: number;
      life: number;
      size: number;
    }
  | {
      kind: "zzz";
      x: number;
      y: number;
      vx: number;
      vy: number;
      age: number;
      life: number;
      size: number;
      phase: number;
    }
  | {
      kind: "heart";
      x: number;
      y: number;
      vx: number;
      vy: number;
      age: number;
      life: number;
      size: number;
    };

const particles: Particle[] = [];
let lastZzzSpawn = 0;
let lastHoverSparkle = 0;

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

/** Spawn a cheerful burst of sparkles (and optional heart) around Pebble. */
export function spawnHappyBurst(withHeart = false): void {
  const colors = ["#ffffff", "#fff1a8", "#a8e6ff", "#ffd1dc"];
  const count = withHeart ? 7 : 5;
  for (let i = 0; i < count; i++) {
    const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.45;
    const speed = 1.0 + Math.random() * 1.1;
    particles.push({
      kind: "sparkle",
      x: Math.cos(angle) * 20,
      y: -36 + Math.sin(angle) * 16,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed - 0.7,
      age: 0,
      life: 480 + Math.random() * 300,
      size: 4 + Math.random() * 3.5,
      rot: Math.random() * Math.PI,
      color: colors[i % colors.length],
    });
  }

  if (withHeart) {
    particles.push({
      kind: "heart",
      x: (Math.random() - 0.5) * 12,
      y: -58,
      vx: (Math.random() - 0.5) * 0.25,
      vy: -0.95,
      age: 0,
      life: 900,
      size: 8.5,
    });
  }
}

/** Spawn soft little dust puffs outward from the baseline on landing. */
export function spawnLandingDust(intensity = 1): void {
  const clamped = clamp(intensity, 0.3, 1.8);
  const count = Math.round(4 + clamped * 3);
  for (let i = 0; i < count; i++) {
    const side = i % 2 === 0 ? -1 : 1;
    particles.push({
      kind: "dust",
      x: side * (16 + Math.random() * 10),
      y: -3 - Math.random() * 3,
      vx: side * (0.9 + Math.random() * 1.1) * clamped,
      vy: -(0.25 + Math.random() * 0.55) * clamped,
      age: 0,
      life: 320 + Math.random() * 200,
      size: (3 + Math.random() * 2.5) * Math.min(1.25, clamped),
    });
  }
}

/** Advance particle lifetimes (called once per frame). */
export function updateParticles(dtMs: number): void {
  const dt = Math.min(dtMs, 50);
  const step = dt / 16.667;
  for (let i = particles.length - 1; i >= 0; i--) {
    const p = particles[i];
    p.age += dt;
    if (p.age >= p.life) {
      particles.splice(i, 1);
      continue;
    }
    p.x += p.vx * step;
    p.y += p.vy * step;
    if (p.kind === "sparkle") {
      p.vx *= 0.94;
      p.vy *= 0.94;
      p.rot += 0.05 * step;
    } else if (p.kind === "dust") {
      p.vx *= 0.91;
      p.vy -= 0.015 * step;
    }
  }
}

type Pose = {
  scaleX: number;
  scaleY: number;
  tilt: number;
  bob: number;
};

function poseFor(state: PetState, time: number, anim: PetAnimation): Pose {
  const sq = clamp(anim.squash, -0.32, 0.34);
  const breath = Math.sin(time / 680);

  let scaleX = 1 + breath * 0.025;
  let scaleY = 1 - breath * 0.028;
  let tilt = 0;
  let bob = 0;

  switch (state) {
    case "drag": {
      const sway = clamp(anim.velocityX * 0.028, -0.28, 0.28);
      const speedStretch = Math.min(0.14, Math.hypot(anim.velocityX, anim.velocityY) * 0.008);
      scaleX = 1.12 - speedStretch * 0.55;
      scaleY = 0.88 + speedStretch;
      tilt = sway + Math.sin(time / 115) * 0.04;
      bob = Math.sin(time / 160) * 1.5;
      break;
    }
    case "fall": {
      const fallFactor = clamp(anim.velocityY / 22, 0, 1);
      scaleX = 0.95 - fallFactor * 0.14;
      scaleY = 1.06 + fallFactor * 0.22;
      tilt = Math.sin(time / 90) * 0.03 * fallFactor;
      break;
    }
    case "sleep": {
      const sleepBreath = Math.sin(time / 1050);
      scaleX = 1.07 + sleepBreath * 0.028;
      scaleY = 0.91 - sleepBreath * 0.028;
      tilt = Math.sin(time / 2100) * 0.035;
      break;
    }
    case "happy": {
      const hopPhase = clamp(anim.stateTime / 520, 0, 1);
      const arc = Math.sin(hopPhase * Math.PI);
      const wiggle = Math.sin(anim.stateTime / 55) * (1 - hopPhase) * 0.12;
      scaleX = 1 + (arc > 0.3 ? -0.08 : 0.08) * (1 - hopPhase);
      scaleY = 1 + (arc > 0.3 ? 0.11 : -0.06) * (1 - hopPhase);
      bob = -arc * 18;
      tilt = wiggle;
      break;
    }
    case "idle": {
      const hoverEnergy = anim.hovered ? 1 : 0;
      const cycle = (time % 6500) / 6500;
      // Occasional tiny playful wiggle / hop while idle.
      const microHop =
        cycle > 0.88 && cycle < 0.96
          ? -Math.sin(((cycle - 0.88) / 0.08) * Math.PI) * 5.5
          : 0;
      const curiousTilt =
        Math.sin(time / 1800) * 0.022 + anim.lookX * 0.045 + hoverEnergy * Math.sin(time / 210) * 0.03;

      bob = Math.sin(time / 440) * (1.8 + hoverEnergy * 1.4) + microHop;
      scaleX = 1 + breath * 0.026 + (hoverEnergy ? Math.sin(time / 220) * 0.025 : 0);
      scaleY = 1 - breath * 0.03 - (hoverEnergy ? Math.sin(time / 220) * 0.025 : 0);
      tilt = curiousTilt;
      break;
    }
  }

  // Apply damped landing/poke squash impulse on top of state pose.
  scaleX += sq * 0.72;
  scaleY -= sq * 0.68;

  return { scaleX, scaleY, tilt, bob };
}

/**
 * Draws Pebble on a transparent canvas. `time` is a millisecond timestamp
 * (a rAF timestamp or performance.now()).
 */
export function drawPet(
  ctx: CanvasRenderingContext2D,
  state: PetState,
  time: number,
  anim: PetAnimation = DEFAULT_ANIM,
): void {
  // The context is pre-scaled by devicePixelRatio, so everything below is in CSS px.
  const dpr = ctx.getTransform().a || 1;
  const width = ctx.canvas.width / dpr;
  const height = ctx.canvas.height / dpr;
  ctx.clearRect(0, 0, width, height);

  // Ambient particle spawns (sleep Zzz and hover sparkles).
  if (state === "sleep" && time - lastZzzSpawn > 1050) {
    lastZzzSpawn = time;
    particles.push({
      kind: "zzz",
      x: 20 + (Math.random() - 0.5) * 6,
      y: -52,
      vx: 0.22,
      vy: -0.62,
      age: 0,
      life: 2100,
      size: 11 + Math.random() * 4,
      phase: Math.random() * Math.PI * 2,
    });
  } else if (state === "idle" && anim.hovered && time - lastHoverSparkle > 650) {
    lastHoverSparkle = time;
    const side = Math.random() < 0.5 ? -1 : 1;
    particles.push({
      kind: "sparkle",
      x: side * (28 + Math.random() * 10),
      y: -48 + (Math.random() - 0.5) * 16,
      vx: side * 0.25,
      vy: -0.45,
      age: 0,
      life: 520,
      size: 3.5 + Math.random() * 2.5,
      rot: Math.random() * Math.PI,
      color: Math.random() < 0.5 ? "#ffffff" : "#b8eeff",
    });
  }

  const pose = poseFor(state, time, anim);
  const cx = width / 2;
  const floorY = height - BOTTOM_MARGIN;

  ctx.save();
  ctx.translate(cx, floorY);

  // Soft contact shadow grounded on the floor; shrinks/fades with height.
  drawShadow(ctx, state, pose, anim);

  // Motion wind streaks when falling quickly.
  if (state === "fall" && anim.velocityY > 5) {
    drawWindStreaks(ctx, time, anim.velocityY);
  }

  // Anchor transforms on the baseline so squash & stretch stay grounded.
  ctx.save();
  ctx.translate(0, pose.bob);
  ctx.rotate(pose.tilt);
  ctx.scale(pose.scaleX, pose.scaleY);
  ctx.translate(0, -BODY_RADIUS);

  drawBody(ctx, state, time, anim);
  drawFace(ctx, state, time, anim);

  ctx.restore();

  // Foreground particles (sparkles, dust puffs, sleep Zzz, hearts).
  drawParticles(ctx, time);

  ctx.restore();
}

function drawShadow(
  ctx: CanvasRenderingContext2D,
  state: PetState,
  pose: Pose,
  anim: PetAnimation,
): void {
  const heightLift = Math.max(0, -pose.bob) / 26;
  const airFade = state === "drag" ? 0.3 : Math.max(0.18, 1 - anim.altitude * 0.85 - heightLift * 0.45);
  const rx = BODY_RADIUS * 0.82 * pose.scaleX * (1 - Math.min(0.35, anim.altitude * 0.4 + heightLift * 0.25));
  const ry = Math.max(3, 5.2 * (1 - anim.altitude * 0.3));

  const grad = ctx.createRadialGradient(0, 0, rx * 0.1, 0, 0, rx);
  grad.addColorStop(0, `rgba(16, 40, 96, ${0.28 * airFade})`);
  grad.addColorStop(1, "rgba(16, 40, 96, 0)");

  ctx.save();
  ctx.scale(1, ry / rx);
  ctx.beginPath();
  ctx.arc(0, 0, rx, 0, Math.PI * 2);
  ctx.fillStyle = grad;
  ctx.fill();
  ctx.restore();
}

function drawWindStreaks(ctx: CanvasRenderingContext2D, time: number, vy: number): void {
  const intensity = clamp((vy - 5) / 14, 0, 1);
  ctx.save();
  ctx.strokeStyle = `rgba(220, 245, 255, ${0.62 * intensity})`;
  ctx.lineWidth = 2;
  ctx.lineCap = "round";
  for (let i = 0; i < 4; i++) {
    const x = [-34, -22, 23, 35][i];
    const loop = ((time * 0.24 + i * 29) % 44);
    const y = -18 - loop;
    const len = 8 + intensity * 11;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x, y - len);
    ctx.stroke();
  }
  ctx.restore();
}

/** Smooth organic mochi-pebble contour path. */
function tracePebblePath(ctx: CanvasRenderingContext2D, time: number, wobbleAmp: number): void {
  const r = BODY_RADIUS;
  const steps = 40;
  ctx.beginPath();
  for (let i = 0; i <= steps; i++) {
    const theta = (i / steps) * Math.PI * 2;
    const sinT = Math.sin(theta);
    const cosT = Math.cos(theta);
    // Slightly plump at the bottom, softly domed on top like a real pebble.
    const bottomPlump = sinT > 0 ? 1 + sinT * 0.085 : 1 + sinT * 0.025;
    const widthPlump = 1 + (cosT * cosT) * (sinT > 0 ? 0.07 : 0.015);
    const ripple =
      Math.sin(theta * 3 + time / 480) * wobbleAmp +
      Math.cos(theta * 2 - time / 370) * (wobbleAmp * 0.65);

    const px = cosT * r * widthPlump + cosT * ripple;
    const py = sinT * r * bottomPlump + sinT * ripple;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
}

function drawBody(
  ctx: CanvasRenderingContext2D,
  state: PetState,
  time: number,
  anim: PetAnimation,
): void {
  const r = BODY_RADIUS;
  const wobbleAmp = state === "drag" ? 1.15 : state === "happy" ? 1.0 : state === "fall" ? 0.85 : 0.45;

  // Soft outer aura when hovered or happy.
  if (anim.hovered || state === "happy" || anim.excitement > 0.05) {
    const glow = Math.max(anim.hovered ? 0.28 : 0, state === "happy" ? 0.45 : 0, anim.excitement * 0.35);
    const halo = ctx.createRadialGradient(0, 0, r * 0.65, 0, 0, r * 1.38);
    halo.addColorStop(0, `rgba(110, 210, 255, ${glow})`);
    halo.addColorStop(1, "rgba(110, 210, 255, 0)");
    ctx.beginPath();
    ctx.arc(0, 0, r * 1.38, 0, Math.PI * 2);
    ctx.fillStyle = halo;
    ctx.fill();
  }

  tracePebblePath(ctx, time, wobbleAmp);

  const fill = ctx.createRadialGradient(-r * 0.34, -r * 0.48, r * 0.08, 0, r * 0.08, r * 1.18);
  fill.addColorStop(0, "#c8f0ff");
  fill.addColorStop(0.28, "#72c2ff");
  fill.addColorStop(0.68, "#3078f0");
  fill.addColorStop(1, "#1e4cc4");
  ctx.fillStyle = fill;
  ctx.fill();

  ctx.lineWidth = 2;
  ctx.strokeStyle = "rgba(18, 48, 125, 0.42)";
  ctx.stroke();

  // Inner highlights & cool cyan bottom bounce rim light, clipped to the body.
  ctx.save();
  tracePebblePath(ctx, time, wobbleAmp);
  ctx.clip();

  // Translucent cyan bounce light along the bottom edge.
  const rim = ctx.createRadialGradient(0, r * 0.95, r * 0.1, 0, r * 0.68, r * 0.95);
  rim.addColorStop(0, "rgba(155, 238, 255, 0.48)");
  rim.addColorStop(1, "rgba(155, 238, 255, 0)");
  ctx.fillStyle = rim;
  ctx.fillRect(-r * 1.3, -r * 0.2, r * 2.6, r * 1.5);

  // Glossy primary crescent highlight.
  ctx.beginPath();
  ctx.ellipse(-r * 0.33, -r * 0.54, r * 0.35, r * 0.15, -0.5, 0, Math.PI * 2);
  ctx.fillStyle = "rgba(255, 255, 255, 0.55)";
  ctx.fill();

  // Secondary specular dot.
  ctx.beginPath();
  ctx.arc(-r * 0.58, -r * 0.22, r * 0.068, 0, Math.PI * 2);
  ctx.fillStyle = "rgba(255, 255, 255, 0.62)";
  ctx.fill();

  ctx.restore();
}

function drawFace(
  ctx: CanvasRenderingContext2D,
  state: PetState,
  time: number,
  anim: PetAnimation,
): void {
  const gx = clamp(anim.lookX, -1, 1) * 4.2;
  const gy = clamp(anim.lookY, -1, 1) * 3.0;

  ctx.save();
  ctx.translate(gx * 0.55, gy * 0.55);

  drawCheeks(ctx, state, anim);

  if (state === "sleep") {
    const dreamTwitch = Math.sin(time / 1200) * 0.4;
    drawClosedEye(ctx, -EYE_X, EYE_Y + dreamTwitch);
    drawClosedEye(ctx, EYE_X, EYE_Y + dreamTwitch);
    const breathMouth = 0.5 + 0.5 * Math.sin(time / 1050);
    ctx.beginPath();
    ctx.ellipse(0, 10.5, 3.2 + breathMouth * 1.1, 2.2 + breathMouth * 1.4, 0, 0, Math.PI * 2);
    ctx.fillStyle = INK;
    ctx.fill();
    ctx.restore();
    return;
  }

  if (state === "happy") {
    drawHappyEye(ctx, -EYE_X, EYE_Y - 1);
    drawHappyEye(ctx, EYE_X, EYE_Y - 1);
    drawBigSmile(ctx, 8.5, 7.5);
    ctx.restore();
    return;
  }

  if (state === "drag") {
    const ex = clamp(anim.velocityX * 0.14, -2, 2);
    drawOpenEye(ctx, -EYE_X + ex, EYE_Y - 1, 5.1, 6.8, 1);
    drawOpenEye(ctx, EYE_X + ex, EYE_Y - 1, 5.1, 6.8, 1);
    drawO(ctx, 4.4, 5.6 + Math.min(2, Math.abs(anim.velocityX) * 0.08));
    ctx.restore();
    return;
  }

  if (state === "fall") {
    drawOpenEye(ctx, -EYE_X, EYE_Y - 2, 5.4, 7.5, 1);
    drawOpenEye(ctx, EYE_X, EYE_Y - 2, 5.4, 7.5, 1);
    drawWheee(ctx, time);
    ctx.restore();
    return;
  }

  // Idle state: natural blinking + occasional double-blink + cursor tracking.
  const open = idleEyeOpen(time);
  drawOpenEye(ctx, -EYE_X + gx * 0.35, EYE_Y + gy * 0.35, 4.8, 6.4, open);
  drawOpenEye(ctx, EYE_X + gx * 0.35, EYE_Y + gy * 0.35, 4.8, 6.4, open);

  if (anim.hovered) {
    drawBigSmile(ctx, 6.4, 5.2);
  } else {
    drawSmile(ctx, 8.8, 2.8);
  }

  ctx.restore();
}

function drawCheeks(ctx: CanvasRenderingContext2D, state: PetState, anim: PetAnimation): void {
  const blushBoost =
    state === "happy" ? 0.25 : anim.hovered ? 0.18 : anim.excitement * 0.15;
  const alpha = Math.min(0.76, 0.48 + blushBoost);
  ctx.fillStyle = `rgba(${CHEEK}, ${alpha})`;
  for (const side of [-1, 1]) {
    ctx.beginPath();
    ctx.ellipse(side * 20.5, 5.8, 5.8, 3.6, side * -0.15, 0, Math.PI * 2);
    ctx.fill();
  }
}

// Natural blink every ~4.2s, with a cute double-blink every other cycle.
function idleEyeOpen(time: number): number {
  const cycleLen = 4200;
  const isDouble = Math.floor(time / cycleLen) % 3 === 1;
  const phase = time % cycleLen;

  const blinkAt = (offset: number): number | null => {
    const t = phase - offset;
    if (t < 0 || t > 170) return null;
    return Math.abs(t / 85 - 1); // 1 -> 0 -> 1
  };

  const b1 = blinkAt(3900);
  if (b1 !== null) return b1;
  if (isDouble) {
    const b2 = blinkAt(3640);
    if (b2 !== null) return b2;
  }
  return 1;
}

function drawOpenEye(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  rx: number,
  ry: number,
  open: number,
): void {
  const ryOpen = Math.max(0.85, ry * open);
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ryOpen, 0, 0, Math.PI * 2);
  ctx.fillStyle = INK;
  ctx.fill();

  const glint = clamp((open - 0.35) / 0.45, 0, 1);
  if (glint > 0) {
    // Subtle lower cerulean iris glow for alive glass-like depth.
    ctx.beginPath();
    ctx.ellipse(x, y + ryOpen * 0.36, rx * 0.56, ryOpen * 0.24, 0, 0, Math.PI * 2);
    ctx.fillStyle = `rgba(110, 195, 255, ${0.42 * glint})`;
    ctx.fill();

    // Primary crisp catchlight.
    ctx.beginPath();
    ctx.arc(x + rx * 0.28, y - ryOpen * 0.36, rx * 0.38, 0, Math.PI * 2);
    ctx.fillStyle = `rgba(255, 255, 255, ${0.95 * glint})`;
    ctx.fill();

    // Tiny secondary sparkle dot.
    ctx.beginPath();
    ctx.arc(x - rx * 0.28, y + ryOpen * 0.22, rx * 0.16, 0, Math.PI * 2);
    ctx.fillStyle = `rgba(255, 255, 255, ${0.8 * glint})`;
    ctx.fill();
  }
}

function drawClosedEye(ctx: CanvasRenderingContext2D, x: number, y: number): void {
  ctx.beginPath();
  ctx.arc(x, y - 2.6, 5.4, Math.PI * 0.18, Math.PI * 0.82);
  ctx.strokeStyle = INK;
  ctx.lineWidth = 2.8;
  ctx.lineCap = "round";
  ctx.stroke();
}

function drawHappyEye(ctx: CanvasRenderingContext2D, x: number, y: number): void {
  ctx.beginPath();
  ctx.arc(x, y + 3.2, 5.6, Math.PI * 1.18, Math.PI * 1.82);
  ctx.strokeStyle = INK;
  ctx.lineWidth = 3.1;
  ctx.lineCap = "round";
  ctx.stroke();
}

function drawSmile(ctx: CanvasRenderingContext2D, radius: number, lineWidth: number): void {
  ctx.beginPath();
  ctx.arc(0, 16 - radius, radius, Math.PI * 0.2, Math.PI * 0.8);
  ctx.strokeStyle = INK;
  ctx.lineWidth = lineWidth;
  ctx.lineCap = "round";
  ctx.stroke();
}

function drawBigSmile(ctx: CanvasRenderingContext2D, rx: number, ry: number): void {
  ctx.save();
  ctx.beginPath();
  ctx.ellipse(0, 8, rx, ry, 0, 0, Math.PI);
  ctx.closePath();
  ctx.fillStyle = INK;
  ctx.fill();
  ctx.clip();

  ctx.beginPath();
  ctx.ellipse(0, 14.5, rx * 0.72, ry * 0.62, 0, 0, Math.PI * 2);
  ctx.fillStyle = TONGUE;
  ctx.fill();
  ctx.restore();
}

function drawO(ctx: CanvasRenderingContext2D, rx: number, ry: number): void {
  ctx.beginPath();
  ctx.ellipse(0, 12, rx, ry, 0, 0, Math.PI * 2);
  ctx.fillStyle = INK;
  ctx.fill();
}

function drawWheee(ctx: CanvasRenderingContext2D, time: number): void {
  ctx.save();
  const flutter = Math.sin(time / 55) * 0.6;
  ctx.beginPath();
  ctx.ellipse(0, 11.5, 9.2, 10.6 + flutter, 0, 0, Math.PI * 2);
  ctx.fillStyle = INK;
  ctx.fill();
  ctx.clip();

  ctx.beginPath();
  ctx.ellipse(0, 20.5, 6.2, 5.2, 0, 0, Math.PI * 2);
  ctx.fillStyle = TONGUE;
  ctx.fill();
  ctx.restore();
}

function drawParticles(ctx: CanvasRenderingContext2D, time: number): void {
  for (const p of particles) {
    const t = p.age / p.life;
    const alpha = Math.max(0, 1 - t * t);

    ctx.save();
    if (p.kind === "sparkle") {
      const pop = t < 0.25 ? t / 0.25 : 1 - (t - 0.25) / 0.75;
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.globalAlpha = Math.max(0, pop);
      ctx.fillStyle = p.color;
      drawFourPointStar(ctx, p.size * (0.6 + pop * 0.5));
    } else if (p.kind === "dust") {
      ctx.globalAlpha = alpha * 0.55;
      ctx.fillStyle = "#e8f6ff";
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size * (0.8 + t * 0.9), 0, Math.PI * 2);
      ctx.fill();
    } else if (p.kind === "zzz") {
      const sway = Math.sin(time / 360 + p.phase) * 5;
      const grow = 0.65 + t * 0.55;
      const fade = t < 0.2 ? t / 0.2 : Math.max(0, 1 - (t - 0.2) / 0.8);
      ctx.translate(p.x + sway, p.y);
      ctx.scale(grow, grow);
      ctx.globalAlpha = fade * 0.92;
      ctx.font = `700 ${p.size}px "Segoe UI", system-ui, sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.strokeStyle = "rgba(18, 33, 61, 0.7)";
      ctx.lineWidth = 3;
      ctx.lineJoin = "round";
      ctx.strokeText("z", 0, 0);
      ctx.fillStyle = "#dff4ff";
      ctx.fillText("z", 0, 0);
    } else if (p.kind === "heart") {
      const fade = t < 0.18 ? t / 0.18 : Math.max(0, 1 - (t - 0.18) / 0.82);
      const scale = 0.7 + Math.sin(Math.min(1, t * 2) * Math.PI * 0.5) * 0.45;
      ctx.translate(p.x, p.y);
      ctx.scale(scale, scale);
      ctx.globalAlpha = fade;
      ctx.fillStyle = "#ff6b93";
      drawHeart(ctx, p.size);
    }
    ctx.restore();
  }
}

function drawFourPointStar(ctx: CanvasRenderingContext2D, size: number): void {
  const inner = size * 0.28;
  ctx.beginPath();
  for (let i = 0; i < 8; i++) {
    const r = i % 2 === 0 ? size : inner;
    const angle = (i * Math.PI) / 4;
    const x = Math.cos(angle) * r;
    const y = Math.sin(angle) * r;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.fill();
}

function drawHeart(ctx: CanvasRenderingContext2D, size: number): void {
  const s = size * 0.5;
  ctx.beginPath();
  ctx.moveTo(0, s * 0.9);
  ctx.bezierCurveTo(-s * 1.9, -s * 0.4, -s * 1.1, -s * 1.7, 0, -s * 0.65);
  ctx.bezierCurveTo(s * 1.1, -s * 1.7, s * 1.9, -s * 0.4, 0, s * 0.9);
  ctx.fill();
}
