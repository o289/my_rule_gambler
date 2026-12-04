export type TimerHandle = unknown;

export interface RoomRuntime {
  now(): number;
  createPlayerId(): string;
  createToken(): string;
  schedule(callback: () => void, delayMs: number): TimerHandle;
  cancelTimer(timer: TimerHandle): void;
  readonly allowPreviewDev: boolean;
}
