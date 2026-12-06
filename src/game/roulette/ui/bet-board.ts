import { betTable } from '../bets';

type Point = { x: number; y: number };
type Area = Point & { width: number; height: number };
type Tile = { id: number; label: string; area: Area };

export const betBoard = {
  textureWidth: 768,
  textureHeight: 320,
  width: 4.55,
  depth: 2.3,
  x: 1.85,
  y: -0.023,
  z: -0.63,
};

const grid = { x: 48, y: 30, width: 52, height: 56 };
const bottom = grid.y + 3 * grid.height;

function center(area: Area): Point {
  return { x: area.x + area.width / 2, y: area.y + area.height / 2 };
}

function numberArea(number: number): Area {
  if (number === 0) return { x: 8, y: grid.y, width: 40, height: 3 * grid.height };
  return {
    x: grid.x + Math.floor((number - 1) / 3) * grid.width,
    y: grid.y + (2 - (number - 1) % 3) * grid.height,
    width: grid.width,
    height: grid.height,
  };
}

const outside = [
  { kind: 'low', label: '1–18' },
  { kind: 'even', label: 'EVEN' },
  { kind: 'red', label: 'RED' },
  { kind: 'black', label: 'BLACK' },
  { kind: 'odd', label: 'ODD' },
  { kind: 'high', label: '19–36' },
];

type Entry = (typeof betTable)[number];

function tile(bet: Entry): Tile | undefined {
  const first = bet.pockets[0] ?? 0;
  const strip = 12 * grid.width;
  if (bet.kind === 'straight') return { id: bet.id, label: String(first), area: numberArea(first) };
  if (bet.kind === 'column') return { id: bet.id, label: '2:1', area: {
    x: grid.x + strip, y: numberArea(first).y, width: grid.width, height: grid.height,
  } };
  if (bet.kind === 'dozen') {
    const index = Math.floor((first - 1) / 12);
    return { id: bet.id, label: `${first}–${first + 11}`, area: {
      x: grid.x + index * strip / 3, y: bottom, width: strip / 3, height: 45,
    } };
  }
  const index = outside.findIndex(entry => entry.kind === bet.kind);
  const label = outside[index]?.label;
  if (label) return { id: bet.id, label, area: {
    x: grid.x + index * strip / 6, y: bottom + 45, width: strip / 6, height: 45,
  } };
  return undefined;
}

const joints = 7;
function joint(point: Point, halfWidth = joints, halfHeight = joints): Area {
  return { x: point.x - halfWidth, y: point.y - halfHeight, width: 2 * halfWidth, height: 2 * halfHeight };
}

function precisionArea(bet: Entry): { area: Area; priority: number } | undefined {
  const [first, second] = bet.pockets;
  if (first === undefined || second === undefined) return undefined;
  const a = center(numberArea(first));
  const b = center(numberArea(second));
  if (first === 0) {
    if (bet.kind === 'first-four') return { area: joint({ x: grid.x, y: bottom }), priority: 0 };
    if (bet.kind === 'trio') {
      const third = bet.pockets[2];
      if (third === undefined) return undefined;
      return { area: joint({ x: grid.x, y: (b.y + center(numberArea(third)).y) / 2 }), priority: 0 };
    }
    return { area: joint({ x: grid.x, y: b.y }, joints, grid.height / 2), priority: 1 };
  }
  if (bet.kind === 'corner') return { area: joint({ x: a.x + grid.width / 2, y: (a.y + b.y) / 2 }), priority: 0 };
  if (bet.kind === 'six-line') return { area: joint({ x: a.x + grid.width / 2, y: bottom }), priority: 0 };
  if (bet.kind === 'street') return { area: joint({ x: a.x, y: bottom }, grid.width / 2, joints), priority: 1 };
  if (bet.kind === 'split' && a.x === b.x) {
    return { area: joint({ x: a.x, y: (a.y + b.y) / 2 }, grid.width / 2, joints), priority: 1 };
  }
  if (bet.kind === 'split') return { area: joint({ x: (a.x + b.x) / 2, y: a.y }, joints, grid.height / 2), priority: 1 };
  return undefined;
}

const layout = new Map<number, { area: Area; priority: number }>();
export const betBoardTiles: Tile[] = [];
for (const bet of betTable) {
  const cell = tile(bet);
  if (cell) {
    betBoardTiles.push(cell);
    layout.set(bet.id, { area: cell.area, priority: 2 });
    continue;
  }
  const precision = precisionArea(bet);
  if (precision) layout.set(bet.id, precision);
}
const hitOrder = [...layout].sort(([, a], [, b]) => a.priority - b.priority);

export function pickBoardBet(x: number, y: number): number | undefined {
  return hitOrder.find(([, { area }]) =>
    x >= area.x && x < area.x + area.width && y >= area.y && y < area.y + area.height)?.[0];
}

export function betBoardPoint(id: number): Point | undefined {
  const target = layout.get(id);
  return target && center(target.area);
}

export function betBoardTileSelected(tile: Tile, selection: Entry): boolean {
  return tile.id === selection.id || (tile.id <= 36 && selection.pockets.includes(tile.id));
}
