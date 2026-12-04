import type { PhysicsRuntime } from '../../../../game-core/physics/dice-roll';

let ready: Promise<void> | undefined;
let rapierApi: PhysicsRuntime | undefined;

export async function initPhysics() {
  const runtime = (await import('@dimforge/rapier3d-compat')).default;
  if (rapierApi && rapierApi !== runtime) throw new Error('Physics is already initialized with a different Rapier API');
  rapierApi = runtime;
  ready ??= runtime.init();
  return ready;
}

export function requireRapier() {
  if (!rapierApi) throw new Error('Call initPhysics before creating a roll');
  return rapierApi;
}
