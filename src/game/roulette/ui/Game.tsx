export default function Game({ room }: { room: string | null }) {
  return <main>
    <h1>ルーレット × 人狼</h1>
    {room && <p>ルームID <code>{room}</code></p>}
    <a href="/">カジノへ戻る</a>
  </main>;
}
