import type { MatchSeat } from '../../../game-core/server-game';
import { payout, pockets, stake, startingCoins } from '../bets';
import type { Ledger, Phase, Player, RouletteState, Spin, Winner } from '../model';
import { readRouletteCommand } from '../protocol';
import { rouletteSettings as settings } from '../settings';

export type Random = () => number;
export function serverRandom() {
  const bytes = new Uint32Array(1);
  crypto.getRandomValues(bytes);
  return (bytes[0] ?? 0) / 0x100000000;
}

function pick<T>(items: readonly T[], random: Random): T {
  const item = items[Math.floor(random() * items.length)];
  if (item === undefined) throw new Error('Expected a value drawn from a non-empty list.');
  return item;
}

function phase(state: RouletteState, next: Phase, now: number, duration: number | null): RouletteState {
  return { ...state, phase: next, phaseStartedAt: now, deadline: duration === null ? null : now + duration };
}

export function createRoulette(seats: readonly MatchSeat[], now: number, random: Random): RouletteState {
  if (seats.length < 3 || seats.length > 8) throw new Error('Roulette requires three to eight players.');
  const wolf = pick(seats, random);
  const dealer = seats.length === 3 ? undefined : pick(seats.filter(seat => seat.id !== wolf.id), random);
  return {
    version: 1, phase: 'betting', turn: 1, phaseStartedAt: now, deadline: now + settings.bettingMs,
    players: seats.map(seat => ({
      id: seat.id, name: seat.name, role: seat === wolf ? 'wolf' : seat === dealer ? 'dealer' : 'citizen',
      balance: seat === dealer ? null : startingCoins, out: null, bets: [], confirmed: false,
    })),
    ballots: [], spin: null, history: [], winner: null,
  };
}

export function eligible(player: Player) {
  return player.role !== 'dealer' && player.out === null;
}

function earlyWinner(players: readonly Player[]): Winner | null {
  if (players.some(player => player.role === 'wolf' && player.out)) return 'citizens';
  return players.filter(player => player.role === 'citizen' && !player.out).length <= 1 ? 'wolves' : null;
}

function finalWinner(players: readonly Player[]): Winner {
  const active = players.filter(eligible);
  const wolf = active.find(player => player.role === 'wolf');
  if (!wolf || wolf.balance === null) return 'citizens';
  const balance = BigInt(wolf.balance);
  return active.every(player => player === wolf || BigInt(player.balance ?? '0') < balance) ? 'wolves' : 'citizens';
}

function finish(state: RouletteState, winner: Winner, now: number) {
  return phase({ ...state, winner, finalView: state.phase === 'landing' ? 'wheel' : 'dealer' }, 'finished', now, null);
}

function settle(players: readonly Player[], pocket: number) {
  const ledger: Ledger[] = [];
  const next = players.map(player => {
    if (!eligible(player) || player.balance === null) return player;
    const { returned, bestMultiplier, net } = payout(player.bets, pocket);
    const balance = BigInt(player.balance) + net;
    ledger.push({
      id: player.id, bets: player.bets, returned: returned.toString(), net: net.toString(), balance: balance.toString(),
      bigWin: bestMultiplier >= settings.bigWinMultiplier || net >= BigInt(settings.bigWinNet),
    });
    return { ...player, balance: balance.toString(), out: balance === 0n ? 'bankrupt' as const : null };
  });
  return { players: next, ledger };
}

function npcScore(players: readonly Player[], pocket: number) {
  const settled = settle(players, pocket).players;
  const winner = earlyWinner(settled);
  if (winner) return winner === 'wolves' ? 4 : -4;
  const wolf = settled.find(player => player.role === 'wolf');
  const citizens = settled.filter(player => player.role === 'citizen');
  const citizensBefore = players.filter(player => player.role === 'citizen' && !player.out).length;
  const alive = citizens.filter(player => !player.out);
  const wolfCoins = Number(wolf?.balance ?? 0);
  const citizenCoins = Math.max(0, ...alive.map(player => Number(player.balance)));
  return 0.5 * ((wolfCoins - citizenCoins) / Math.max(1, wolfCoins, citizenCoins))
    + 0.5 * ((citizensBefore - alive.length) / Math.max(1, citizensBefore));
}

export function npcSpin(players: readonly Player[], random: Random): Spin {
  const scores = pockets.map(pocket => ({ pocket, score: npcScore(players, pocket) }));
  const high = Math.max(...scores.map(item => item.score));
  const mean = scores.reduce((sum, item) => sum + item.score, 0) / scores.length;
  const probability = Math.min(0.5, Math.max(0, (high - mean) / 8));
  if (probability > Number.EPSILON && random() < probability) {
    return { pocket: pick(scores.filter(item => item.score === high), random).pocket, rigged: true };
  }
  return { pocket: pick(pockets, random), rigged: false };
}

function beginSpin(state: RouletteState, spin: Spin, now: number) {
  return phase({ ...state, spin }, 'spinning', now, settings.spinMs);
}

function betCommand(player: Player, command: NonNullable<ReturnType<typeof readRouletteCommand>>) {
  if (!eligible(player) || player.confirmed || player.balance === null) return undefined;
  if (command.type === 'confirm-bets') return { ...player, confirmed: true };
  if (command.type !== 'set-bet') return undefined;
  const others = player.bets.filter(([position]) => position !== command.position);
  const funds = BigInt(player.balance) - stake(others);
  const coins = command.coins === 'all-in' ? funds : BigInt(command.coins);
  if (coins < 0n || coins > funds) return undefined;
  return { ...player, bets: coins === 0n ? others : [...others, [command.position, coins.toString()] as const] };
}

export function applyCommand(state: RouletteState, playerId: string, input: unknown, now: number, random: Random): RouletteState | undefined {
  const command = readRouletteCommand(input);
  if (!command || command.turn !== state.turn || state.deadline === null || now >= state.deadline) return undefined;
  const player = state.players.find(item => item.id === playerId);
  if (!player || player.out) return undefined;
  if (state.phase === 'betting') {
    const edited = betCommand(player, command);
    if (edited) return { ...state, players: state.players.map(item => item === player ? edited : item) };
  }
  if (state.phase === 'dealer' && player.role === 'dealer' && now >= state.phaseStartedAt + settings.cameraMs) {
    if (command.type === 'normal-spin') return beginSpin(state, { pocket: pick(pockets, random), rigged: false }, now);
    if (command.type === 'set-pocket') return beginSpin(state, { pocket: command.pocket, rigged: true }, now);
  }
  if (state.phase === 'voting' && eligible(player) && !state.ballots.some(ballot => ballot.playerId === playerId)) {
    if (command.type === 'abstain' || (command.type === 'accuse' && player.role === 'citizen')) {
      return { ...state, ballots: [...state.ballots, { playerId, action: command.type }] };
    }
    if (command.type === 'vote' && command.target !== playerId
      && state.players.some(target => target.id === command.target && eligible(target))) {
      return { ...state, ballots: [...state.ballots, { playerId, action: 'vote', target: command.target }] };
    }
  }
}

function nextTurn(state: RouletteState, now: number): RouletteState {
  if (state.turn === settings.maxTurns) return finish(state, finalWinner(state.players), now);
  return phase({ ...state, turn: state.turn + 1, spin: null, ballots: [],
    players: state.players.map(player => ({ ...player, bets: [], confirmed: false })) }, 'betting', now, settings.bettingMs);
}

function resolveBallots(state: RouletteState, now: number) {
  const accusers = new Set(state.ballots.filter(ballot => ballot.action === 'accuse').map(ballot => ballot.playerId));
  if (accusers.size && state.spin?.rigged) return finish(state, 'citizens', now);
  let players = state.players.map(player => accusers.has(player.id) ? { ...player, out: 'accusation' as const } : player);
  const expelled = players.filter(player => accusers.has(player.id)).map(player => ({ id: player.id, role: player.role, reason: 'accusation' as const }));
  let winner = earlyWinner(players);
  if (!winner) {
    const voters = players.filter(eligible);
    const live = new Set(voters.map(player => player.id));
    const tally = new Map<string, number>();
    for (const ballot of state.ballots) {
      if (ballot.action !== 'vote' || !live.has(ballot.playerId) || !live.has(ballot.target)) continue;
      tally.set(ballot.target, (tally.get(ballot.target) ?? 0) + 1);
    }
    const removed = voters.find(player => (tally.get(player.id) ?? 0) > voters.length / 2);
    if (removed) {
      players = players.map(player => player === removed ? { ...player, out: 'vote' as const } : player);
      const previous = state.history.at(-1);
      const record = previous && { ...previous, expelled: [...previous.expelled, ...expelled,
        { id: removed.id, role: removed.role, reason: 'vote' as const }] };
      const updated = { ...state, players, history: record ? [...state.history.slice(0, -1), record] : state.history };
      winner = earlyWinner(players);
      return winner ? finish(updated, winner, now) : phase(updated, 'expulsion', now, settings.expulsionMs);
    }
  }
  const last = state.history.at(-1);
  const updated = { ...state, players, history: last && expelled.length
    ? [...state.history.slice(0, -1), { ...last, expelled: [...last.expelled, ...expelled] }] : state.history };
  if (winner) return finish(updated, winner, now);
  return expelled.length ? phase(updated, 'expulsion', now, settings.expulsionMs) : nextTurn(updated, now);
}

export function advanceRoulette(state: RouletteState, now: number, random: Random): RouletteState {
  if (state.deadline === null || now < state.deadline) return state;
  switch (state.phase) {
    case 'betting':
      return phase({ ...state, players: state.players.map(player => eligible(player) ? { ...player, confirmed: true } : player) },
        'dealer', now, settings.dealerMs);
    case 'dealer':
      return beginSpin(state, state.players.some(player => player.role === 'dealer')
        ? { pocket: pick(pockets, random), rigged: false } : npcSpin(state.players, random), now);
    case 'spinning': return phase(state, 'landing', now, settings.landingMs);
    case 'landing': {
      if (!state.spin) throw new Error('Missing wheel outcome.');
      const { pocket } = state.spin;
      const { players, ledger } = settle(state.players, pocket);
      const expelled = players.filter(player => player.out === 'bankrupt'
        && state.players.some(previous => previous.id === player.id && !previous.out))
        .map(player => ({ id: player.id, role: player.role, reason: 'bankrupt' as const }));
      const next = { ...state, players, history: [...state.history, { turn: state.turn, pocket, ledger, expelled }] };
      const winner = earlyWinner(players);
      return winner ? finish(next, winner, now)
        : phase(next, 'settlement', now, ledger.some(entry => entry.bigWin) ? settings.bigWinMs : settings.settlementMs);
    }
    case 'settlement': return phase(state, 'discussion', now, settings.discussionMs);
    case 'discussion': return phase(state, 'voting', now, settings.votingMs);
    case 'voting': return resolveBallots(state, now);
    case 'expulsion': return nextTurn(state, now);
    case 'finished': return state;
  }
}
