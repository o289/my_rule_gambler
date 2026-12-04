import { useMemo } from 'react';
import { canPlaceGem, cellKey, initialState } from '../board/model/board-model';
import type { BoardDefinition, BoardState, CellAddress } from '../board/model/board-model';
import { createGoalBoard } from '../board/model/goal-layout';
import type { DiceBoardAdapter, DiceBoardContext } from '../dice/ui/main';
import DiceScreen from '../dice/ui/main';
import { DiceConnection } from '../dice/ui/connection';
import { GAMBLER_GAME_ID } from '../game-id';
import { SAMPLE_BOARD } from '../../../dev/preview-data/sample-board';
import { casinoTokenStorageKey } from '../../../features/casino-entry/ui/connection';

const legacyDefinition = { ...SAMPLE_BOARD, rows: SAMPLE_BOARD.rows.map(row => ({ id: row.id, score: row.score })) };

function createBoardState(definition: BoardDefinition, game: DiceBoardContext['game']): BoardState {
  const state = initialState(definition);
  const occupied = new Map(state.occupied);
  for (const { row, column, gem } of game?.placements ?? []) {
    const rowId = definition.rows[row]?.id;
    const columnId = definition.columns[column]?.id;
    if (rowId && columnId) occupied.set(cellKey({ rowId, columnId }), gem);
  }
  return { ...state, occupied, selection: null };
}

function placeDie(connection: DiceConnection, cell: CellAddress, context: DiceBoardContext) {
  const { canAct, inPlacement, roll, selected, board, definition } = context;
  if (!canAct || !inPlacement || !roll || !selected || !canPlaceGem(definition, board.occupied, cell, selected.gem)) return;
  const row = definition.rows.findIndex(item => item.id === cell.rowId);
  const column = definition.columns.findIndex(item => item.id === cell.columnId);
  connection.send({ type: 'place', row, column, rollId: roll.id, dieId: selected.id, revision: context.game?.revision });
}

export default function Game({ room, preview = false, dev = false }: {
  room: string | null;
  preview?: boolean;
  dev?: boolean;
}) {
  const connection = useMemo(() => {
    let token: string | undefined;
    if (room && !preview) {
      try { token = sessionStorage.getItem(casinoTokenStorageKey(room)) ?? undefined; }
      catch { token = undefined; }
    }
    return new DiceConnection(preview && dev, room ?? '', token, preview ? undefined : GAMBLER_GAME_ID);
  }, [room, preview, dev]);
  const boardAdapter = useMemo<DiceBoardAdapter>(() => ({
    getDefinition: (seed, layout) => seed === undefined ? legacyDefinition : createGoalBoard(seed, layout),
    createState: createBoardState,
    onSelect: (cell, context) => placeDie(connection, cell, context),
    requiresServerBoard: !preview && room !== null,
  }), [connection, preview, room]);

  return <DiceScreen connection={connection} boardAdapter={boardAdapter} waitingForRoom={!preview && room === null} />;
}
