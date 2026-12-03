import type { Frame, Metrics, RollConfig, RollKind, DiceResult } from '../../../shared/contracts/dice';

import type { RoomRuntime as CommonRoomRuntime } from '../../../game-core/room/ports';

export interface RollSessionCallbacks {
  frame(frame: Frame): boolean;
  metrics(metrics: Metrics): void;
  finished(frame: Frame, results: readonly DiceResult[], nudges: number, deadline: boolean): void;
}

export interface RollSession {
  readonly initialFrame: Frame;
  start(): void;
  stop(): void;
}

export interface RoomRuntime extends CommonRoomRuntime {
  createBoardSeed(): number;
  createRoll(input: { rollId: string; kind: RollKind; ids: readonly string[]; config: RollConfig }, callbacks: RollSessionCallbacks): RollSession;
}
