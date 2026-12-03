export class GameRegistry<TGame> {
  private readonly games = new Map<string, TGame>();

  register(id: string, game: TGame) {
    if (this.games.has(id)) throw new Error(`Game already registered: ${id}`);
    this.games.set(id, game);
  }

  resolve(id: string | null) {
    return id === null ? undefined : this.games.get(id);
  }
}
