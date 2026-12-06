import type { FinalView, Phase } from '../model';
import { betBoard } from './bet-board';

export const tableCameraFov = 40;
export const tableCameraVerticalOffset = 0.13;
export const rouletteWheel = { x: -2.15, z: -0.65, radius: 1.7 };
export const dealerSeat = { x: 0, y: 0.58, z: -3.02, width: 1.8, height: 0.56 };

const board = { x: betBoard.x, y: betBoard.y, z: betBoard.z, width: betBoard.width, height: betBoard.depth, tilt: 0 };
const wheel = { x: rouletteWheel.x, y: 0.2, z: rouletteWheel.z,
  width: rouletteWheel.radius * 2, height: rouletteWheel.radius * 2, tilt: 0 };
const dealer = { x: dealerSeat.x, y: dealerSeat.y, z: dealerSeat.z, width: 3.8, height: 2.2, tilt: Math.PI * 0.36 };

type Target = typeof board;
type Vector = readonly [number, number, number];

function phaseTargets(phase: Phase, turn: number, finalView: FinalView | undefined): readonly [Target, Target] {
  switch (phase) {
    case 'betting': return [turn > 1 ? dealer : board, board];
    case 'dealer': return [board, wheel];
    case 'spinning':
    case 'landing':
    case 'settlement': return [wheel, wheel];
    case 'discussion': return [wheel, dealer];
    case 'voting':
    case 'expulsion': return [dealer, dealer];
    case 'finished': return finalView === 'wheel' ? [wheel, wheel] : [dealer, dealer];
  }
}

const verticalSlope = Math.tan(tableCameraFov * Math.PI / 360);

function fitDistance(target: Target, aspect: number) {
  return Math.max(target.width / (2 * verticalSlope * aspect * 0.82), target.height / (2 * verticalSlope * 0.62));
}

function mix(from: number, to: number, progress: number) { return from * (1 - progress) + to * progress; }

export function tableCameraPose(phase: Phase, turn: number, elapsed: number, cameraMs: number, aspect: number, finalView?: FinalView) {
  const [from, to] = phaseTargets(phase, turn, finalView);
  const time = from === to ? 1 : Math.min(1, Math.max(0, elapsed / cameraMs));
  const progress = time * time * (3 - 2 * time);
  const target: Vector = [mix(from.x, to.x, progress), mix(from.y, to.y, progress), mix(from.z, to.z, progress)];
  const tilt = mix(from.tilt, to.tilt, progress);
  const distance = mix(fitDistance(from, aspect), fitDistance(to, aspect), progress);
  const sin = Math.sin(tilt);
  const cos = Math.cos(tilt);
  // At the top-down poses, the far edge of the table is the top of the screen.
  const up: Vector = [0, sin, -cos];
  const position: Vector = [target[0], target[1] + distance * cos, target[2] + distance * sin];
  return { position, target, up };
}
