import Game from '../../game/gambler/ui/Game';

export default function DicePreview() {
  const params = new URLSearchParams(location.search);
  return <Game room={(params.get('room') ?? 'salon').toLowerCase()} preview dev={params.get('dev') === '1'} />;
}
