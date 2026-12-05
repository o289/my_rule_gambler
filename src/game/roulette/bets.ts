export const pockets = Array.from({ length: 37 }, (_, index) => index);
export const redPockets = [1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36] as const;
const numbers = pockets.slice(1);
const table: { kind: string; pockets: readonly number[]; profit: number }[] = [];
function add(kind: string, covered: readonly number[], profit: number) {
  table.push({ kind, pockets: covered, profit });
}

for (const n of pockets) add('straight', [n], 35);
for (const n of numbers) {
  if (n % 3 !== 0) add('split', [n, n + 1], 17);
  if (n <= 33) add('split', [n, n + 3], 17);
  if (n % 3 === 1) add('street', [n, n + 1, n + 2], 11);
  if (n <= 33 && n % 3 !== 0) add('corner', [n, n + 1, n + 3, n + 4], 8);
  if (n <= 31 && n % 3 === 1) add('six-line', [n, n + 1, n + 2, n + 3, n + 4, n + 5], 5);
}
for (let i = 0; i < 3; i += 1) {
  add('dozen', numbers.slice(12 * i, 12 * (i + 1)), 2);
  add('column', numbers.filter(n => (n - 1) % 3 === i), 2);
}
add('red', redPockets, 1);
add('black', numbers.filter(n => !redPockets.some(red => red === n)), 1);
add('odd', numbers.filter(n => n % 2 === 1), 1);
add('even', numbers.filter(n => n % 2 === 0), 1);
add('low', numbers.slice(0, 18), 1);
add('high', numbers.slice(18), 1);
for (const n of [1, 2, 3]) add('split', [0, n], 17);
add('trio', [0, 1, 2], 11);
add('trio', [0, 2, 3], 11);
add('first-four', [0, 1, 2, 3], 8);

export const betTable = table.map((entry, id) => ({ id, ...entry }));
export const startingCoins = '1000';
export type Bet = readonly [position: number, coins: string];

export function isPocket(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 36;
}

export function betPosition(value: unknown) {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? betTable[value] : undefined;
}

export function isAmount(value: unknown): value is string {
  // 1,000 × 36^20 has fewer than 36 digits, including 20 consecutive all-in wins.
  return typeof value === 'string' && /^(?:0|[1-9][0-9]{0,34}0)$/.test(value);
}

export function readAmount(value: unknown) {
  const text = typeof value === 'number' && Number.isSafeInteger(value) ? String(value) : value;
  return isAmount(text) ? text : undefined;
}

export function readBets(value: unknown): readonly Bet[] | undefined {
  if (!Array.isArray(value) || value.length > betTable.length) return undefined;
  const parsed: Bet[] = [];
  const seen = new Set<number>();
  for (const pair of value) {
    if (!Array.isArray(pair) || pair.length !== 2) return undefined;
    const position = betPosition(pair[0]);
    const coins: unknown = pair[1];
    if (!position || !isAmount(coins) || coins === '0' || seen.has(position.id)) return undefined;
    seen.add(position.id);
    parsed.push([position.id, coins]);
  }
  return parsed;
}

export function stake(bets: readonly Bet[]) {
  return bets.reduce((sum, [, coins]) => sum + BigInt(coins), 0n);
}

export function payout(bets: readonly Bet[], pocket: number) {
  let returned = 0n;
  let bestMultiplier = 0;
  for (const [id, coins] of bets) {
    const position = betTable[id];
    if (!position?.pockets.includes(pocket)) continue;
    returned += BigInt(coins) * BigInt(position.profit + 1);
    bestMultiplier = Math.max(bestMultiplier, position.profit);
  }
  return { returned, bestMultiplier, net: returned - stake(bets) };
}
