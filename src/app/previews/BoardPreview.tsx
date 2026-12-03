import { useMemo, useState } from 'react';
import BoardScreen from '../../game/gambler/board/ui/main';
import { createGoalBoard } from '../../game/gambler/board/model/goal-layout';
import { OFFICIAL_DICE_TOTAL } from '../../game/gambler/contracts/game-rules';

const previewLayout = { version: 1, maxCells: OFFICIAL_DICE_TOTAL } as const;

function randomSeed() {
  return Math.floor(Math.random() * 0x1_0000_0000);
}

export default function BoardPreview() {
  const [seed, setSeed] = useState(randomSeed);
  const board = useMemo(() => createGoalBoard(seed, previewLayout), [seed]);

  function changeBoard() {
    let nextSeed = randomSeed();
    while (createGoalBoard(nextSeed, previewLayout).rows.every((row, index) => {
      const current = board.rows[index];
      return row.goalColumnId === current?.goalColumnId && row.score === current?.score;
    })) {
      nextSeed = (nextSeed + 1) >>> 0;
    }
    setSeed(nextSeed);
  }

  return <BoardScreen key={seed} board={board} onNewBoard={changeBoard} />;
}
