import { CUBE_FACES, CUBE_FACE_AXES, upperCubeFace } from '../../../../game-core/physics/geometry';
import type { CubeFace, Quaternion, Vec3 } from '../../../../game-core/physics/geometry';

export type { Quaternion, Vec3 } from '../../../../game-core/physics/geometry';

export const TRAY = { width: 9.25, depth: 5.4, floor: .28, wall: .32, wallHeight: 1.19 } as const;
export const DIE_SIZE = TRAY.depth * .18;
export const DIE_BEVEL = .055;
export const CAPTURE_HZ = 60;
export const BOARD_ROWS = 6;
export const GEM_ORDER = ['ruby', 'sapphire', 'emerald', 'amethyst', 'topaz', 'diamond'] as const;
export type GemId = (typeof GEM_ORDER)[number];

type Face = { readonly gem: GemId; readonly axis: Vec3 };

export const GEM_BY_FACE = {
  positiveX: 'sapphire', negativeX: 'topaz',
  positiveY: 'emerald', negativeY: 'amethyst',
  positiveZ: 'diamond', negativeZ: 'ruby',
} as const satisfies Record<CubeFace, GemId>;

// BoxGeometry material order. The original CSS viewer's top and bottom map to +Y and −Y.
export const FACES: readonly Face[] = CUBE_FACES.map(face => ({
  gem: GEM_BY_FACE[face],
  axis: CUBE_FACE_AXES[face],
}));

export function upperFace(quaternion: Quaternion) {
  const { face, ambiguous, alignment } = upperCubeFace(quaternion);
  return { gem: GEM_BY_FACE[face], ambiguous, alignment };
}

export function releaseAt(kind: 'initial' | 'reroll') {
  return kind === 'initial' ? 810 : 1490;
}
