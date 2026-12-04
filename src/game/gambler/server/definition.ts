import {
  endTurnStatus,
  finishTurn,
  finishTurnAfterNoLegalPlacement,
  finishTurnAfterPlacement,
  hasLegalPlacement,
  initialDiceGameState,
  placeDie,
  selectTurnAfterPrune,
} from './dice-game';
import { readRoomSnapshot } from './room-snapshot';
import { settleCompletedRows } from './scoring';

export const gamblerRoomDefinition = {
  endTurnStatus,
  finishTurn,
  finishTurnAfterNoLegalPlacement,
  finishTurnAfterPlacement,
  hasLegalPlacement,
  initialDiceGameState,
  placeDie,
  readRoomSnapshot,
  selectTurnAfterPrune,
  settleCompletedRows,
};
