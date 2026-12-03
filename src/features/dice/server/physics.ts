import { DicePhysicsRoll } from '../../../game-core/physics/dice-roll';
import type { PhysicsRuntime, StartPose } from '../../../game-core/physics/dice-roll';
import type { DiceHz, DiceResult, Frame, RollKind } from '../../../shared/contracts/dice';
import { DIE_BEVEL, DIE_SIZE, GEM_BY_FACE, TRAY, releaseAt } from '../model/geometry';

interface Options {
  readonly rollId: string;
  readonly kind: RollKind;
  readonly ids: readonly string[];
  readonly hz: DiceHz;
  readonly random?: () => number;
  readonly startPose?: (index: number) => StartPose;
}

/** Maps shared dice physics to the Gambler roll results and animation frames. */
export class PhysicsRoll {
  private readonly physics: DicePhysicsRoll;
  private sequence = 0;

  constructor(private readonly options: Options, rapier: PhysicsRuntime) {
    this.physics = new DicePhysicsRoll({
      ids: options.ids,
      hz: options.hz,
      random: options.random,
      startPose: options.startPose,
      releaseMs: releaseAt(options.kind),
      dieSize: DIE_SIZE,
      dieBevel: DIE_BEVEL,
      tray: TRAY,
    }, rapier);
  }

  get dt() { return this.physics.dt; }
  get steps() { return this.physics.steps; }
  get settled() { return this.physics.settled; }
  get deadline() { return this.physics.deadline; }
  get nudgeCount() { return this.physics.nudgeCount; }

  get results(): readonly DiceResult[] {
    return this.physics.results.map(({ id, face, approximate }) => ({ id, gem: GEM_BY_FACE[face], approximate }));
  }

  step() { this.physics.step(); }

  frame(): Frame {
    const { simMs, dice, hits } = this.physics.frame();
    const phase = this.settled ? 'settled'
      : simMs >= this.physics.releaseMs ? 'rolling'
      : this.options.kind === 'reroll' && simMs < 970 ? 'collection' : 'cup';
    return { rollId: this.options.rollId, seq: this.sequence++, simMs, phase, dice, hits };
  }

  dispose() { this.physics.dispose(); }
}
