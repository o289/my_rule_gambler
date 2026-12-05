import type { Phase } from '../model';

export const wheelPockets = [
  0, 32, 15, 19, 4, 21, 2, 25, 17, 34, 6, 27, 13, 36, 11, 30, 8, 23, 10,
  5, 24, 16, 33, 1, 20, 14, 31, 9, 22, 18, 29, 7, 28, 12, 35, 3, 26,
] as const;

const tau = Math.PI * 2;
export const pocketAngle = (index: number) => index * tau / wheelPockets.length;
const clamp = (value: number) => Math.max(0, Math.min(1, value));
const easeOut = (value: number) => 1 - (1 - value) ** 2;
const easeInOut = (value: number) => value * value * (3 - 2 * value);

function spin(turn: number, progress: number) {
  return {
    wheel: turn * 0.71 + tau * 6 * easeOut(progress),
    ball: turn * 1.37 - tau * 19 * (1.6 * progress - 0.6 * progress ** 2),
  };
}

export function focusOnWheel(phase: Phase) {
  return phase === 'dealer' || phase === 'spinning' || phase === 'landing' || phase === 'settlement';
}

export function wheelMotion(phase: Phase, turn: number, elapsed: number, spinMs: number, landingMs: number, pocket: number | null) {
  if (phase === 'spinning') {
    const motion = spin(turn, clamp(elapsed / spinMs));
    return { rotation: motion.wheel, angle: motion.ball, radius: 1.46, height: 0.26, bounce: 0 };
  }
  const index = pocket === null ? -1 : wheelPockets.findIndex(number => number === pocket);
  const start = spin(turn, 1);
  if (index === -1) return { rotation: spin(turn, 0).wheel, angle: 0, radius: 1.46, height: 0.26, bounce: 0 };
  const progress = phase === 'landing' ? clamp(elapsed / landingMs) : 1;
  const stoppedWheel = start.wheel + 0.7;
  const rotation = start.wheel + 0.7 * easeOut(progress);
  const target = pocketAngle(index) + stoppedWheel;
  const travel = ((start.ball - target) % tau + tau) % tau + tau;
  return {
    rotation,
    angle: start.ball - travel * easeOut(progress),
    radius: 1.46 + (1.08 - 1.46) * easeInOut(progress),
    height: 0.212 + 0.048 * (1 - easeInOut(progress)),
    bounce: progress,
  };
}
