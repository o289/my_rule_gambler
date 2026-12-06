import type { MatchSeat } from '../../../game-core/server-game';
import { isAmount, isPocket, readBets, stake } from '../bets';
import type { Ballot, Expelled, ExitReason, Ledger, Phase, Player, Role, RouletteState, TurnRecord } from '../model';
import { isRecord } from '../protocol';
import { rouletteSettings as settings } from '../settings';

function isRole(value: unknown): value is Role { return value === 'wolf' || value === 'citizen' || value === 'dealer'; }
function isReason(value: unknown): value is ExitReason { return value === 'accusation' || value === 'bankrupt' || value === 'vote'; }
function isPhase(value: unknown): value is Phase {
  return value === 'betting' || value === 'dealer' || value === 'spinning' || value === 'landing' || value === 'settlement'
    || value === 'discussion' || value === 'voting' || value === 'expulsion' || value === 'finished';
}
function uint(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function readPlayer(value: unknown): Player | undefined {
  if (!isRecord(value) || typeof value.id !== 'string' || typeof value.name !== 'string' || !isRole(value.role)
    || !(value.out === null || isReason(value.out)) || typeof value.confirmed !== 'boolean') return undefined;
  const bets = readBets(value.bets);
  if (!bets) return undefined;
  if (value.role === 'dealer' ? value.balance !== null || value.out !== null || bets.length > 0 || value.confirmed
    : !isAmount(value.balance) || (value.balance === '0') !== (value.out === 'bankrupt')) return undefined;
  if (!(value.balance === null || isAmount(value.balance))) return undefined;
  return { id: value.id, name: value.name, role: value.role, balance: value.balance, out: value.out, bets, confirmed: value.confirmed };
}

function readBallot(value: unknown): Ballot | undefined {
  if (!isRecord(value) || typeof value.playerId !== 'string') return undefined;
  if (value.action === 'abstain' || value.action === 'accuse') return { playerId: value.playerId, action: value.action };
  if (value.action === 'vote' && typeof value.target === 'string' && value.target !== value.playerId) {
    return { playerId: value.playerId, action: 'vote', target: value.target };
  }
}

function readLedger(value: unknown): Ledger | undefined {
  if (!isRecord(value) || typeof value.id !== 'string' || !isAmount(value.balance)
    || !isAmount(value.returned) || typeof value.net !== 'string'
    || !(value.net.startsWith('-') ? value.net !== '-0' && isAmount(value.net.slice(1)) : isAmount(value.net))
    || typeof value.bigWin !== 'boolean') return undefined;
  const bets = readBets(value.bets);
  if (!bets || BigInt(value.returned) - stake(bets) !== BigInt(value.net)) return undefined;
  return { id: value.id, bets, balance: value.balance, returned: value.returned, net: value.net, bigWin: value.bigWin };
}

function readExpelled(value: unknown): Expelled | undefined {
  if (isRecord(value) && typeof value.id === 'string' && isRole(value.role) && value.role !== 'dealer' && isReason(value.reason)) {
    return { id: value.id, role: value.role, reason: value.reason };
  }
}

function list<T>(value: unknown, max: number, read: (value: unknown) => T | undefined): T[] | undefined {
  if (!Array.isArray(value) || value.length > max) return undefined;
  const result: T[] = [];
  for (const entry of value) {
    const readEntry = read(entry);
    if (readEntry === undefined) return undefined;
    result.push(readEntry);
  }
  return result;
}

function readHistory(value: unknown): TurnRecord | undefined {
  if (!isRecord(value) || !uint(value.turn) || !isPocket(value.pocket)) return undefined;
  const ledger = list(value.ledger, 8, readLedger);
  const expelled = list(value.expelled, 8, readExpelled);
  if (!ledger || !expelled) return undefined;
  return { turn: value.turn, pocket: value.pocket, ledger, expelled };
}

export function readSnapshot(value: unknown, seats?: readonly MatchSeat[]): RouletteState | undefined {
  if (!isRecord(value) || value.version !== 1 || !isPhase(value.phase) || !uint(value.turn)
    || value.turn < 1 || value.turn > settings.maxTurns || !uint(value.phaseStartedAt)
    || !(value.winner === null || value.winner === 'citizens' || value.winner === 'wolves')
    || !(value.deadline === null || uint(value.deadline) && value.deadline > value.phaseStartedAt)) return undefined;
  if ((value.phase === 'finished') !== (value.deadline === null)
    || (value.phase === 'finished') !== (value.winner !== null)) return undefined;
  const finalView = value.finalView;
  if (finalView !== undefined && (value.phase !== 'finished' || (finalView !== 'wheel' && finalView !== 'dealer'))) return undefined;
  const players = list(value.players, 8, readPlayer);
  const ballots = list(value.ballots, 8, readBallot);
  const history = list(value.history, settings.maxTurns, readHistory);
  if (!players || !ballots || !history || players.length < 3 || (seats && seats.length !== players.length)) return undefined;
  const byId = new Map(players.map(player => [player.id, player]));
  if (byId.size !== players.length || seats?.some(seat => byId.get(seat.id)?.name !== seat.name)
    || players.filter(player => player.role === 'wolf').length !== 1
    || players.filter(player => player.role === 'dealer').length !== (players.length === 3 ? 0 : 1)) return undefined;
  const pastVoting = value.phase === 'expulsion' || value.phase === 'finished';
  if (new Set(ballots.map(ballot => ballot.playerId)).size !== ballots.length || ballots.some(ballot => {
    const author = byId.get(ballot.playerId);
    return !author || author.role === 'dealer' || (!pastVoting && author.out !== null)
      || (ballot.action === 'accuse' && author.role !== 'citizen')
      || (ballot.action === 'vote' && (!byId.has(ballot.target) || byId.get(ballot.target)?.role === 'dealer'));
  })) return undefined;
  if (ballots.length && value.phase !== 'voting' && !pastVoting) return undefined;

  const beforeSettlement = value.phase === 'betting' || value.phase === 'dealer' || value.phase === 'spinning' || value.phase === 'landing';
  if (history.length !== value.turn - (beforeSettlement ? 1 : 0)) return undefined;
  const seenExits = new Set<string>();
  for (const [index, record] of history.entries()) {
    if (record.turn !== index + 1 || new Set(record.ledger.map(entry => entry.id)).size !== record.ledger.length
      || record.ledger.some(entry => !byId.has(entry.id) || byId.get(entry.id)?.role === 'dealer' || seenExits.has(entry.id))) return undefined;
    for (const entry of record.expelled) {
      const player = byId.get(entry.id);
      if (!player || player.role !== entry.role || player.out !== entry.reason || seenExits.has(entry.id)) return undefined;
      seenExits.add(entry.id);
    }
  }
  if (players.some(player => (player.out !== null) !== seenExits.has(player.id))) return undefined;
  if (beforeSettlement && players.some(player => player.out === null && player.balance !== null
    && stake(player.bets) > BigInt(player.balance ?? '0'))) return undefined;

  const requiresSpin = value.phase !== 'betting' && value.phase !== 'dealer';
  const rawSpin = value.spin;
  const spin = isRecord(rawSpin) && isPocket(rawSpin.pocket) && typeof rawSpin.rigged === 'boolean'
    ? { pocket: rawSpin.pocket, rigged: rawSpin.rigged } : null;
  if (requiresSpin ? !spin || (!beforeSettlement && history.at(-1)?.pocket !== spin.pocket) : rawSpin !== null) return undefined;
  return {
    version: 1, phase: value.phase, turn: value.turn, phaseStartedAt: value.phaseStartedAt, deadline: value.deadline,
    players, ballots, spin, history, winner: value.winner,
    ...(finalView === undefined ? {} : { finalView }),
  };
}
