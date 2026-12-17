export type CropAspect = '9:16' | '1:1' | '16:9';

export type GlideSpeedPreset = 'slow' | 'smooth' | 'fast';

export interface CropBounds {
  cropW: number;
  cropH: number;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  lockY: boolean;
  lockX: boolean;
}

export interface GlidePhysicsState {
  vx: number;
  vy: number;
  rollDeg: number;
  rollVel: number;
  lastTimestampMs: number;
}

export const DEFAULT_GLIDE_SPEED = 0.55; // "Плавно"
export const MAX_GLIDE_ROLL_DEG = 2.2; // Within 1.5°–2.5°

export const GLIDE_SPEED_PRESETS: Array<{
  id: GlideSpeedPreset;
  value: number;
  labelRu: string;
}> = [
  { id: 'slow', value: 0.25, labelRu: 'Медленно' },
  { id: 'smooth', value: 0.55, labelRu: 'Плавно' },
  { id: 'fast', value: 0.9, labelRu: 'Быстро' },
];

/**
 * Computes exact crop dimensions and safe normalized center bounds [minX, maxX], [minY, maxY]
 * so the crop rectangle never exits the horizontal canvas on any side.
 */
export function computeCropBounds(
  sw: number,
  sh: number,
  cropAspect: CropAspect,
  activeZoom: number
): CropBounds {
  const safeSw = Math.max(2, sw || 1920);
  const safeSh = Math.max(2, sh || 1080);

  let cropW = 0;
  let cropH = 0;

  if (activeZoom >= 1.0) {
    const baseCropHeight = safeSh / activeZoom;
    let baseCropWidth = (baseCropHeight * 9) / 16;
    if (cropAspect === '1:1') {
      baseCropWidth = baseCropHeight;
    } else if (cropAspect === '16:9') {
      baseCropWidth = (baseCropHeight * 16) / 9;
    }

    cropW = baseCropWidth;
    cropH = baseCropHeight;

    if (cropW > safeSw) {
      cropW = safeSw;
      if (cropAspect === '9:16') {
        cropH = (cropW * 16) / 9;
      } else if (cropAspect === '1:1') {
        cropH = cropW;
      } else if (cropAspect === '16:9') {
        cropH = (cropW * 9) / 16;
      }
    }
    if (cropH > safeSh) {
      cropH = safeSh;
      if (cropAspect === '9:16') {
        cropW = (cropH * 9) / 16;
      } else if (cropAspect === '1:1') {
        cropW = cropH;
      } else if (cropAspect === '16:9') {
        cropW = (cropH * 16) / 9;
      }
    }
  } else {
    let maxCropH = safeSh;
    let maxCropW = (safeSh * 9) / 16;
    if (cropAspect === '1:1') {
      maxCropW = safeSh;
    } else if (cropAspect === '16:9') {
      maxCropW = (safeSh * 16) / 9;
    }

    if (maxCropW > safeSw) {
      maxCropW = safeSw;
      if (cropAspect === '9:16') {
        maxCropH = (maxCropW * 16) / 9;
      } else if (cropAspect === '1:1') {
        maxCropH = maxCropW;
      } else if (cropAspect === '16:9') {
        maxCropH = (maxCropW * 9) / 16;
      }
    }

    cropW = maxCropW;
    cropH = maxCropH;
  }

  const halfW = cropW / 2 / safeSw;
  const halfH = cropH / 2 / safeSh;

  const lockX = halfW >= 0.4995;
  const lockY = halfH >= 0.4995;

  const minX = lockX ? 0.5 : halfW;
  const maxX = lockX ? 0.5 : 1 - halfW;
  const minY = lockY ? 0.5 : halfH;
  const maxY = lockY ? 0.5 : 1 - halfH;

  return {
    cropW,
    cropH,
    minX,
    maxX,
    minY,
    maxY,
    lockX,
    lockY,
  };
}

/**
 * Clamps normalized center coordinates strictly inside the allowed canvas bounds.
 */
export function clampNormalizedPos(
  x: number,
  y: number,
  bounds: CropBounds
): { x: number; y: number } {
  return {
    x: bounds.lockX ? 0.5 : Math.max(bounds.minX, Math.min(bounds.maxX, x)),
    y: bounds.lockY ? 0.5 : Math.max(bounds.minY, Math.min(bounds.maxY, y)),
  };
}

/**
 * Maps slider speed [0.15 .. 1.0] to critically damped spring smoothTime (seconds).
 * Higher speed => shorter smoothTime => snappier glide.
 */
export function speedToSmoothTime(speed: number): number {
  const clamped = Math.max(0.15, Math.min(1.0, speed));
  // 0.25 (Медленно) -> ~0.82s, 0.55 (Плавно) -> ~0.44s, 0.90 (Быстро) -> ~0.18s
  return 1.06 - clamped * 0.98 + 0.04;
}

/**
 * Minimum uniform scale factor needed so rotating an output rectangle (width x height)
 * by rollRad leaves zero black corner gaps and keeps rotated corners inside source bounds.
 */
export function computeRollSafetyScale(
  width: number,
  height: number,
  rollRad: number
): number {
  const absTheta = Math.abs(rollRad);
  if (absTheta < 1e-5 || width <= 0 || height <= 0) return 1.0;
  const cos = Math.cos(absTheta);
  const sin = Math.sin(absTheta);
  const scaleX = cos + (height / width) * sin;
  const scaleY = cos + (width / height) * sin;
  return Math.max(1.0, scaleX, scaleY);
}

/**
 * Critically damped spring step (SmoothDamp) with per-frame boundary clamping
 * and optional velocity-driven horizontal Roll (within ±maxRollDeg).
 */
export function stepClickToGlidePhysics(params: {
  currentPos: { x: number; y: number };
  targetPos: { x: number; y: number };
  physics: GlidePhysicsState;
  bounds: CropBounds;
  speed: number;
  rollEnabled: boolean;
  nowMs: number;
  maxRollDeg?: number;
}): { x: number; y: number; rollDeg: number } {
  const {
    currentPos,
    targetPos,
    physics,
    bounds,
    speed,
    rollEnabled,
    nowMs,
    maxRollDeg = MAX_GLIDE_ROLL_DEG,
  } = params;

  const rawDt = physics.lastTimestampMs > 0 ? (nowMs - physics.lastTimestampMs) / 1000 : 1 / 60;
  const dt = Math.max(0.001, Math.min(0.05, rawDt));
  physics.lastTimestampMs = nowMs;

  const clampedTarget = clampNormalizedPos(targetPos.x, targetPos.y, bounds);
  const clampedStart = clampNormalizedPos(currentPos.x, currentPos.y, bounds);

  const smoothTime = speedToSmoothTime(speed);
  const omega = 2.0 / smoothTime;
  const xTerm = omega * dt;
  const exp = 1 / (1 + xTerm + 0.48 * xTerm * xTerm + 0.235 * xTerm * xTerm * xTerm);

  // Step X
  let nextX = 0.5;
  if (bounds.lockX) {
    physics.vx = 0;
    nextX = 0.5;
  } else {
    const deltaX = clampedStart.x - clampedTarget.x;
    const tempVx = (physics.vx + omega * deltaX) * dt;
    physics.vx = (physics.vx - omega * tempVx) * exp;
    nextX = clampedTarget.x + (deltaX + tempVx) * exp;

    if (nextX <= bounds.minX) {
      nextX = bounds.minX;
      if (physics.vx < 0) physics.vx = 0;
    } else if (nextX >= bounds.maxX) {
      nextX = bounds.maxX;
      if (physics.vx > 0) physics.vx = 0;
    }

    if (Math.abs(nextX - clampedTarget.x) < 0.00015 && Math.abs(physics.vx) < 0.0005) {
      nextX = clampedTarget.x;
      physics.vx = 0;
    }
  }

  // Step Y
  let nextY = 0.5;
  if (bounds.lockY) {
    physics.vy = 0;
    nextY = 0.5;
  } else {
    const deltaY = clampedStart.y - clampedTarget.y;
    const tempVy = (physics.vy + omega * deltaY) * dt;
    physics.vy = (physics.vy - omega * tempVy) * exp;
    nextY = clampedTarget.y + (deltaY + tempVy) * exp;

    if (nextY <= bounds.minY) {
      nextY = bounds.minY;
      if (physics.vy < 0) physics.vy = 0;
    } else if (nextY >= bounds.maxY) {
      nextY = bounds.maxY;
      if (physics.vy > 0) physics.vy = 0;
    }

    if (Math.abs(nextY - clampedTarget.y) < 0.00015 && Math.abs(physics.vy) < 0.0005) {
      nextY = clampedTarget.y;
      physics.vy = 0;
    }
  }

  // Step Roll (smooth critically damped return to 0° on stop)
  const targetRollDeg = rollEnabled
    ? Math.max(-maxRollDeg, Math.min(maxRollDeg, physics.vx * 3.0))
    : 0;
  const rollSmoothTime = 0.14;
  const rollOmega = 2.0 / rollSmoothTime;
  const rTerm = rollOmega * dt;
  const rExp = 1 / (1 + rTerm + 0.48 * rTerm * rTerm + 0.235 * rTerm * rTerm * rTerm);
  const deltaRoll = physics.rollDeg - targetRollDeg;
  const tempRollVel = (physics.rollVel + rollOmega * deltaRoll) * dt;
  physics.rollVel = (physics.rollVel - rollOmega * tempRollVel) * rExp;
  physics.rollDeg = targetRollDeg + (deltaRoll + tempRollVel) * rExp;

  if (Math.abs(physics.rollDeg) < 0.01 && Math.abs(targetRollDeg) < 0.01) {
    physics.rollDeg = 0;
    physics.rollVel = 0;
  }

  return {
    x: nextX,
    y: nextY,
    rollDeg: physics.rollDeg,
  };
}
