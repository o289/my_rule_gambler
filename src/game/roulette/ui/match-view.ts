import { betPosition, isAmount, isPocket, readBets } from '../bets';
import type { FinalView, Phase, Role } from '../model';
import { isRecord } from '../protocol';
import { rouletteSettings } from '../settings';

const phases: readonly Phase[] = ['betting', 'dealer', 'spinning', 'landing', 'settlement', 'discussion', 'voting', 'expulsion', 'finished'];

function isPhase(value: unknown): value is Phase {
  return phases.some(phase => phase === value);
}

function isRole(value: unknown): value is Role {
  return value === 'citizen' || value === 'wolf' || value === 'dealer';
}

function integer(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function readList<T>(value: unknown, limit: number, read: (item: unknown) => T | undefined): T[] | undefined {
  if (!Array.isArray(value) || value.length > limit) return undefined;
  const items: T[] = [];
  for (const item of value) {
    const parsed = read(item);
    if (!parsed) return undefined;
    items.push(parsed);
  }
  return items;
}

function readIdentity(value: unknown) {
  if (isRecord(value) && typeof value.id === 'string' && isRole(value.role)) return { id: value.id, role: value.role };
}

function readPlayer(value: unknown) {
  if (!isRecord(value) || typeof value.id !== 'string' || typeof value.name !== 'string'
    || !(value.balance === null || isAmount(value.balance)) || !(value.rank === null || integer(value.rank))
    || typeof value.out !== 'boolean' || typeof value.confirmed !== 'boolean'
    || !(value.revealedRole === null || isRole(value.revealedRole))) return undefined;
  const bets = readBets(value.bets);
  if (!bets) return undefined;
  return { id: value.id, name: value.name, rank: value.rank, balance: value.balance, out: value.out,
    confirmed: value.confirmed, revealedRole: value.revealedRole, bets };
}

function readLedger(value: unknown) {
  if (!isRecord(value) || typeof value.id !== 'string' || !isAmount(value.returned) || !isAmount(value.balance)
    || typeof value.net !== 'string' || typeof value.bigWin !== 'boolean') return undefined;
  const net = value.net;
  if (!isAmount(net.startsWith('-') ? net.slice(1) : net)) return undefined;
  const bets = readBets(value.bets);
  if (!bets) return undefined;
  return { id: value.id, bets, returned: value.returned, net, balance: value.balance, bigWin: value.bigWin };
}

function readTurn(value: unknown) {
  if (!isRecord(value) || !integer(value.turn) || !isPocket(value.pocket)) return undefined;
  const ledger = readList(value.ledger, 8, readLedger);
  const expelled = readList(value.expelled, 8, readIdentity);
  if (ledger && expelled) return { turn: value.turn, pocket: value.pocket, ledger, expelled };
}

function readSelf(value: unknown) {
  if (!isRecord(value) || typeof value.id !== 'string' || !isRole(value.role)
    || typeof value.mayBet !== 'boolean' || typeof value.maySpin !== 'boolean'
    || typeof value.mayVote !== 'boolean' || typeof value.mayAccuse !== 'boolean') return undefined;
  const allies = readList(value.allies, 2, readIdentity);
  if (allies) return { id: value.id, role: value.role, allies,
    mayBet: value.mayBet, maySpin: value.maySpin, mayVote: value.mayVote, mayAccuse: value.mayAccuse };
}

function readSettings(value: unknown) {
  if (!isRecord(value)) return undefined;
  const settings = { ...rouletteSettings };
  const keys: (keyof typeof settings)[] = [
    'maxTurns', 'bettingMs', 'dealerMs', 'discussionMs', 'votingMs', 'cameraMs', 'chipMs',
    'spinMs', 'landingMs', 'settlementMs', 'bigWinMs', 'expulsionMs', 'victoryMs', 'bigWinMultiplier', 'bigWinNet',
  ];
  const received: Record<keyof typeof settings, number> = { ...settings };
  for (const key of keys) {
    const amount = value[key];
    if (!integer(amount) || amount === 0) return undefined;
    received[key] = amount;
  }
  return received;
}

export function readRouletteView(value: unknown) {
  if (!isRecord(value) || !isPhase(value.phase) || !integer(value.turn) || value.turn === 0
    || !integer(value.phaseStartedAt) || !integer(value.serverTime)
    || !(value.deadline === null || integer(value.deadline)) || !(value.outcome === null || isPocket(value.outcome))
    || !(value.winner === null || value.winner === 'citizens' || value.winner === 'wolves')) return undefined;
  const rawFinalView = value.finalView;
  const finalView: FinalView | undefined = rawFinalView === 'wheel' || rawFinalView === 'dealer' ? rawFinalView : undefined;
  if (rawFinalView !== undefined && (value.phase !== 'finished' || finalView === undefined)) return undefined;
  const players = readList(value.players, 8, readPlayer);
  const history = readList(value.history, rouletteSettings.maxTurns, readTurn);
  const self = value.self === null ? null : readSelf(value.self);
  const settings = readSettings(value.settings);
  if (!players || !history || self === undefined || !settings) return undefined;
  return { phase: value.phase, turn: value.turn, serverTime: value.serverTime, phaseStartedAt: value.phaseStartedAt,
    deadline: value.deadline, outcome: value.outcome, winner: value.winner, players, history, self, settings, finalView };
}

export type RouletteView = NonNullable<ReturnType<typeof readRouletteView>>;

export function betLabel(position: number) {
  const bet = betPosition(position);
  if (!bet) return '';
  switch (bet.kind) {
    case 'red': return '赤';
    case 'black': return '黒';
    case 'odd': return '奇数';
    case 'even': return '偶数';
    case 'low': return '1–18';
    case 'high': return '19–36';
    case 'dozen': return `${bet.pockets[0]}–${bet.pockets.at(-1)}`;
    case 'column': return `列 ${bet.pockets[0]}`;
    default: return bet.pockets.join('・');
  }
}
