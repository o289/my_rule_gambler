import type { Bet } from './bets';

export type Role = 'citizen' | 'wolf' | 'dealer';
export type Phase = 'betting' | 'dealer' | 'spinning' | 'landing' | 'settlement' | 'discussion' | 'voting' | 'expulsion' | 'finished';
export type Winner = 'citizens' | 'wolves';
export type FinalView = 'wheel' | 'dealer';
export type ExitReason = 'bankrupt' | 'accusation' | 'vote';

export type Player = {
  id: string;
  name: string;
  role: Role;
  balance: string | null;
  out: ExitReason | null;
  bets: readonly Bet[];
  confirmed: boolean;
};

export type Ballot = { playerId: string; action: 'abstain' | 'accuse' }
  | { playerId: string; action: 'vote'; target: string };
export type Spin = { pocket: number; rigged: boolean };

export type Ledger = {
  id: string;
  bets: readonly Bet[];
  returned: string;
  net: string;
  balance: string;
  bigWin: boolean;
};

export type Expelled = { id: string; role: Role; reason: ExitReason };
export type TurnRecord = {
  turn: number;
  pocket: number;
  ledger: readonly Ledger[];
  expelled: readonly Expelled[];
};

export type RouletteState = {
  version: 1;
  phase: Phase;
  turn: number;
  phaseStartedAt: number;
  deadline: number | null;
  players: readonly Player[];
  ballots: readonly Ballot[];
  spin: Spin | null;
  history: readonly TurnRecord[];
  winner: Winner | null;
  finalView?: FinalView;
};
