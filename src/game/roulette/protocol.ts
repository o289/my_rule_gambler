import { betPosition, isPocket, readAmount } from './bets';
import { rouletteSettings } from './settings';

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function turn(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= rouletteSettings.maxTurns;
}

export function readRouletteCommand(value: unknown) {
  if (!isRecord(value) || !turn(value.turn)) return undefined;
  const { type, turn: currentTurn } = value;
  switch (type) {
    case 'set-bet': {
      const position = betPosition(value.position);
      const coins = value.coins === 'all-in' ? 'all-in' : readAmount(value.coins);
      return position && coins !== undefined ? { type, turn: currentTurn, position: position.id, coins } as const : undefined;
    }
    case 'confirm-bets':
    case 'normal-spin':
    case 'abstain':
    case 'accuse':
      return { type, turn: currentTurn } as const;
    case 'set-pocket':
      return isPocket(value.pocket) ? { type, turn: currentTurn, pocket: value.pocket } as const : undefined;
    case 'vote':
      return typeof value.target === 'string' ? { type, turn: currentTurn, target: value.target } as const : undefined;
    default:
      return undefined;
  }
}
