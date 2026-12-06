import type { ServerGame } from '../../../game-core/server-game';
import type { RouletteState } from '../model';
import { rouletteSettings } from '../settings';
import { advanceRoulette, applyCommand, createRoulette, eligible, serverRandom } from './rules';
import type { Random } from './rules';
import { readSnapshot } from './snapshot';

export function projectRoulette(state: RouletteState, viewer: string, now = Date.now()) {
  const self = state.players.find(player => player.id === viewer);
  const active = self && eligible(self);
  const ranking = state.players.filter(eligible).map(player => BigInt(player.balance ?? '0'))
    .sort((left, right) => left > right ? -1 : left < right ? 1 : 0);
  return {
    serverTime: now,
    phase: state.phase,
    turn: state.turn,
    phaseStartedAt: state.phaseStartedAt,
    deadline: state.deadline,
    winner: state.winner,
    ...(state.finalView === undefined ? {} : { finalView: state.finalView }),
    outcome: state.phase === 'landing' ? state.spin?.pocket ?? null : state.history.find(record => record.turn === state.turn)?.pocket ?? null,
    history: state.history.map(record => ({
      ...record,
      expelled: record.expelled.map(({ id, role }) => ({ id, role })),
    })),
    players: state.players.map(player => ({
      id: player.id,
      name: player.name,
      balance: player.balance,
      bets: player.bets,
      confirmed: player.confirmed,
      rank: eligible(player) ? ranking.indexOf(BigInt(player.balance ?? '0')) + 1 : null,
      out: player.out !== null,
      revealedRole: player.out ? player.role : null,
    })),
    self: self ? {
      id: self.id,
      role: self.role,
      allies: self.role === 'citizen' ? [] : state.players.filter(player =>
        player.id !== self.id && player.role !== 'citizen').map(player => ({ id: player.id, role: player.role })),
      mayBet: Boolean(active && state.phase === 'betting' && !self.confirmed),
      maySpin: self.role === 'dealer' && state.phase === 'dealer',
      mayVote: Boolean(active && state.phase === 'voting' && !state.ballots.some(ballot => ballot.playerId === viewer)),
      mayAccuse: Boolean(active && self.role === 'citizen' && state.phase === 'voting'
        && !state.ballots.some(ballot => ballot.playerId === viewer)),
    } : null,
    settings: rouletteSettings,
  };
}

export function makeRouletteGame(random: Random = serverRandom): ServerGame {
  return {
    players: { min: 3, max: 8 },
    create: (seats, now) => createRoulette(seats, now, random),
    restore: (state, seats) => readSnapshot(state, seats),
    view(state, viewer, now) {
      const room = readSnapshot(state);
      return room ? projectRoulette(room, viewer, now) : null;
    },
    command(state, playerId, command, now) {
      const room = readSnapshot(state);
      return room ? applyCommand(room, playerId, command, now, random) : undefined;
    },
    timing: {
      deadline: state => readSnapshot(state)?.deadline ?? null,
      advance(state, now) {
        const room = readSnapshot(state);
        return room ? advanceRoulette(room, now, random) : state;
      },
    },
  };
}

export const serverGame = makeRouletteGame();
