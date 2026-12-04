// 登録済みゲームはここで true にしたものだけを選択可能にする。
export const gameAvailability: Readonly<Record<string, boolean>> = {
  dice: true,
  roulette: false,
  'card-table': false,
  // game:create availability entries
};

export function gameEnabled(id: string) {
  return Object.hasOwn(gameAvailability, id) && gameAvailability[id] === true;
}
