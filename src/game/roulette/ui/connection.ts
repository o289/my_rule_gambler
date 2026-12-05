import { useEffect, useRef, useState } from 'react';
import { casinoTokenStorageKey } from '../../../features/casino-entry/ui/connection';
import { readMatchMessage } from '../../../game-core/match-protocol';
import { GAME_ID } from '../game-id';
import { isRecord } from '../protocol';
import type { readRouletteCommand } from '../protocol';
import { readRouletteView } from './match-view';
import type { RouletteView } from './match-view';

type Command = NonNullable<ReturnType<typeof readRouletteCommand>>;
type Received = { state: RouletteView; receivedAt: number };

export function serverTime(received: Received, now = performance.now()) {
  return received.state.serverTime + Math.max(0, now - received.receivedAt);
}

export function useRoulette(room: string | null) {
  const [received, setReceived] = useState<Received>();
  const [status, setStatus] = useState('');
  const [online, setOnline] = useState(false);
  const socket = useRef<WebSocket | null>(null);

  useEffect(() => {
    setReceived(undefined);
    setOnline(false);
    setStatus('');
    if (!room) return;
    const roomId = room;
    let token: string | null;
    try {
      token = sessionStorage.getItem(casinoTokenStorageKey(roomId));
    } catch {
      setStatus('参加情報を読み込めませんでした。');
      return;
    }
    if (!token) {
      setStatus('カジノからルームに参加してください。');
      return;
    }

    const endpoint = new URL('/dice-ws', location.href);
    endpoint.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
    if (import.meta.env.MODE === 'stg') endpoint.searchParams.set('room', roomId);
    let active = true;
    let retry: number | undefined;

    function connect() {
      const connection = new WebSocket(endpoint);
      socket.current = connection;
      let rejected = false;
      let welcomed = false;
      setStatus('対戦に接続しています…');
      connection.addEventListener('open', () => {
        if (active) connection.send(JSON.stringify({ type: 'join', room: roomId, game: GAME_ID, token }));
      });
      connection.addEventListener('message', event => {
        if (!active || typeof event.data !== 'string') return;
        let data: unknown;
        try {
          data = JSON.parse(event.data);
        } catch {
          setStatus('ルームからの応答を読み込めませんでした。');
          return;
        }
        if (isRecord(data) && data.type === 'game-selection-returned') {
          rejected = true;
          setOnline(false);
          setStatus('対戦は終了しました。カジノに戻ってください。');
          return;
        }
        if (isRecord(data) && data.type === 'error' && typeof data.message === 'string') {
          rejected = !welcomed;
          setStatus(data.message);
          return;
        }
        const message = readMatchMessage(data);
        if (message?.game !== GAME_ID) return;
        const state = readRouletteView(message.state);
        if (!state) {
          setStatus('対戦状態を読み込めませんでした。');
          return;
        }
        if (message.type === 'match-welcome') welcomed = true;
        setReceived({ state, receivedAt: performance.now() });
        setOnline(welcomed);
        setStatus('');
      });
      connection.addEventListener('close', event => {
        if (!active) return;
        setOnline(false);
        if (rejected) return;
        if (event.code === 4001) {
          setStatus('この席は別の接続で使用中です。');
          return;
        }
        setStatus('対戦に再接続しています…');
        retry = window.setTimeout(connect, 900);
      });
    }
    connect();

    return () => {
      active = false;
      window.clearTimeout(retry);
      socket.current?.close();
      socket.current = null;
    };
  }, [room]);

  function send(command: Command) {
    if (online && socket.current?.readyState === WebSocket.OPEN) {
      socket.current.send(JSON.stringify({ type: 'match-command', command }));
    }
  }

  return { received, status, online, send };
}
