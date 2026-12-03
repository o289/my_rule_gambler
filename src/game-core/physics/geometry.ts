export type Vec3 = readonly [number, number, number];
export type Quaternion = readonly [number, number, number, number];

export const CUBE_FACE_AXES = {
  positiveX: [1, 0, 0], negativeX: [-1, 0, 0],
  positiveY: [0, 1, 0], negativeY: [0, -1, 0],
  positiveZ: [0, 0, 1], negativeZ: [0, 0, -1],
} as const satisfies Record<string, Vec3>;

export type CubeFace = keyof typeof CUBE_FACE_AXES;

export const CUBE_FACES = [
  'positiveX', 'negativeX', 'positiveY', 'negativeY', 'positiveZ', 'negativeZ',
] as const satisfies readonly CubeFace[];

export function upperCubeFace([x, y, z, w]: Quaternion) {
  const yProjection = [2 * (x * y + w * z), 1 - 2 * (x * x + z * z), 2 * (y * z - w * x)] as const;
  let face: CubeFace = 'positiveY';
  let alignment = -Infinity;
  let next = -Infinity;
  for (const candidate of CUBE_FACES) {
    const [a, b, c] = CUBE_FACE_AXES[candidate];
    const dot = a * yProjection[0] + b * yProjection[1] + c * yProjection[2];
    if (dot > alignment) {
      next = alignment;
      alignment = dot;
      face = candidate;
    } else {
      next = Math.max(next, dot);
    }
  }
  return { face, ambiguous: alignment < .94 || alignment - next < .17, alignment };
}
