import { GEM_IDS } from './gem-ids';
import type { GemId } from './gem-ids';
import type { BoardDefinition } from './board-model';

const SCORE_BY_LENGTH = [-10, 10, 20, 30, 50, 100];
const PATTERNS: readonly (readonly GemId[])[] = [
  ['ruby', 'ruby', 'ruby', 'amethyst', 'amethyst', 'diamond'],
  ['sapphire', 'sapphire', 'topaz', 'emerald', 'sapphire', 'topaz'],
  ['emerald', 'emerald', 'topaz', 'topaz', 'emerald', 'emerald'],
  ['amethyst', 'diamond', 'amethyst', 'ruby', 'sapphire', 'diamond'],
  ['topaz', 'amethyst', 'emerald', 'sapphire', 'topaz', 'ruby'],
  ['diamond', 'diamond', 'diamond', 'diamond', 'diamond', 'diamond'],
];

const columns = GEM_IDS.map(gem => ({ id: gem, gem }));

export interface RandomGoalLayout {
  readonly version: 1;
  readonly maxCells: number;
}

export function isRandomGoalLayout(value: unknown): value is RandomGoalLayout {
  return typeof value === 'object' && value !== null
    && 'version' in value && value.version === 1
    && 'maxCells' in value && typeof value.maxCells === 'number'
    && Number.isInteger(value.maxCells) && value.maxCells >= 6 && value.maxCells <= 102;
}

export function createGoalBoard(seed: number, layout?: RandomGoalLayout): BoardDefinition {
  if (layout) return createRandomGoalBoard(seed, layout.maxCells);
  const goals = [...columns];
  let random = seed >>> 0;
  for (let index = goals.length - 1; index > 0; index -= 1) {
    random = (Math.imul(random, 1664525) + 1013904223) >>> 0;
    const swap = Math.floor((random / 0x1_0000_0000) * (index + 1));
    const current = goals[index];
    const next = goals[swap];
    if (!current || !next) continue;
    goals[index] = next;
    goals[swap] = current;
  }

  return {
    columns,
    rows: goals.map((goal, row) => {
      const length = columns.indexOf(goal) + 1;
      return createRow(row, length, SCORE_BY_LENGTH[length - 1] ?? 0);
    }),
  };
}

function createRow(row: number, length: number, score: number): BoardDefinition['rows'][number] {
  return {
    id: `row-${row + 1}`,
    score,
    goalColumnId: columns[length - 1]?.id,
    cells: Object.fromEntries(columns.slice(0, length).map((column, index) => [
      column.id, { requiredGem: PATTERNS[row]?.[index] ?? column.gem },
    ])),
  };
}

// Intermediate scores gradually shift towards longer rows.
const POSITIVE_LENGTHS = [
  [1, 3], [1, 3], [2, 4], [2, 4], [3, 5], [3, 5],
  [4, 6], [4, 6], [5, 6], [5, 6], [6, 6], [6, 6],
] as const;

function createRandomGoalBoard(seed: number, maxCells: number): BoardDefinition {
  let random = seed >>> 0;
  function pick(count: number) {
    random = (Math.imul(random, 1664525) + 1013904223) >>> 0;
    return Math.floor(random / 0x1_0000_0000 * count);
  }
  const rowCount = PATTERNS.length;
  const negativeCount = 1 + pick(2);
  const negativeRows = new Set<number>();
  const firstNegative = pick(rowCount);
  negativeRows.add(firstNegative);
  if (negativeCount === 2) {
    const secondNegative = pick(rowCount - 1);
    negativeRows.add(secondNegative < firstNegative ? secondNegative : secondNegative + 1);
  }

  let remaining = maxCells;
  const rows = PATTERNS.map((_, row) => {
    const maxLength = remaining - (rowCount - row - 1);
    if (negativeRows.has(row)) {
      remaining -= 1;
      return createRow(row, 1, -10 * (1 + pick(10)));
    }
    const candidates = POSITIVE_LENGTHS.filter(([minimum]) => minimum <= maxLength);
    const scoreIndex = pick(candidates.length);
    const [minimum, maximum] = candidates[scoreIndex] ?? [1, 1];
    const length = minimum + pick(Math.min(maximum, maxLength) - minimum + 1);
    remaining -= length;
    return createRow(row, length, 10 * (scoreIndex + 1));
  });
  return { columns, rows };
}
