import assert from 'node:assert/strict';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import { WebSocket } from 'ws';
import { readMatchMessage } from '../../game-core/match-protocol';
import { counterGames } from './fixtures/registered-counter';
import { startLocalDemoServers } from '../../platform/local-demo-servers/start';
import { parseJson as parseLobby, readServerMessage as readLobby } from '../../game/gambler/contracts/casino-entry';
import type { ClientMessage as LobbyClientMessage, ServerMessage as LobbyServerMessage } from '../../game/gambler/contracts/casino-entry';
import { parseJson as parseDice, readServerMessage as readDice } from '../../game/gambler/contracts/dice';
import type { ClientMessage as DiceClientMessage, ServerMessage as DiceServerMessage } from '../../game/gambler/contracts/dice';

class LobbyClient {
  readonly socket: WebSocket;
  readonly messages: LobbyServerMessage[] = [];
  constructor(port: number) {
    this.socket = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    this.socket.on('message', data => {
      const message = readLobby(parseLobby(data.toString()));
      assert.ok(message);
      this.messages.push(message);
    });
  }
  async send(message: LobbyClientMessage) {
    if (this.socket.readyState !== WebSocket.OPEN) await once(this.socket, 'open');
    this.socket.send(JSON.stringify(message));
  }
  async wait<T extends LobbyServerMessage['type']>(type: T, check?: (message: Extract<LobbyServerMessage, { type: T }>) => boolean) {
    const deadline = performance.now() + 5000;
    while (performance.now() < deadline) {
      const found = this.messages.find((message): message is Extract<LobbyServerMessage, { type: T }> => message.type === type && (check?.(message as Extract<LobbyServerMessage, { type: T }>) ?? true));
      if (found) return found;
      await delay(8);
    }
    throw new Error(`Timed out waiting for lobby ${type}`);
  }
  async close() {
    if (this.socket.readyState === WebSocket.CLOSED) return;
    const closing = once(this.socket, 'close');
    this.socket.close();
    await closing;
  }
}

class DiceClient {
  readonly socket: WebSocket;
  readonly messages: DiceServerMessage[] = [];
  constructor(port: number) {
    this.socket = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    this.socket.on('message', data => {
      const message = readDice(parseDice(data.toString()));
      assert.ok(message);
      this.messages.push(message);
    });
  }
  async send(message: DiceClientMessage) {
    if (this.socket.readyState !== WebSocket.OPEN) await once(this.socket, 'open');
    this.socket.send(JSON.stringify(message));
  }
  async wait<T extends DiceServerMessage['type']>(type: T, check?: (message: Extract<DiceServerMessage, { type: T }>) => boolean) {
    const deadline = performance.now() + 5000;
    while (performance.now() < deadline) {
      const found = this.messages.find((message): message is Extract<DiceServerMessage, { type: T }> => message.type === type && (check?.(message as Extract<DiceServerMessage, { type: T }>) ?? true));
      if (found) return found;
      await delay(8);
    }
    throw new Error(`Timed out waiting for dice ${type}`);
  }
}

test('通常起動ではカジノとダイスの接続を同じ部屋につなぎ、未知の対戦IDを拒む', { timeout: 12_000 }, async () => {
  const servers = await startLocalDemoServers({ dicePort: 0, casinoPort: 0, allowDev: true, countdownMs: 35 });
  const sockets: WebSocket[] = [];
  try {
    const host = new LobbyClient(servers.casinoPort);
    const guest = new LobbyClient(servers.casinoPort);
    const absent = new LobbyClient(servers.casinoPort);
    sockets.push(host.socket, guest.socket, absent.socket);
    await host.send({ type: 'create' });
    const first = await host.wait('welcome');
    assert.equal(first.type, 'welcome');
    assert.match(first.room.id, /^[a-f0-9]{8}$/);
    assert.equal(first.room.name, first.room.id);
    await guest.send({ type: 'join', room: first.room.id });
    const second = await guest.wait('welcome');
    assert.equal(second.type, 'welcome');
    await absent.send({ type: 'join', room: first.room.id });
    const absentSeat = await absent.wait('welcome');
    assert.equal(absentSeat.type, 'welcome');
    await absent.close();
    await host.send({ type: 'ready', ready: true });
    await guest.send({ type: 'ready', ready: true });
    const started = await host.wait('state', message => message.state.phase === 'started');
    assert.equal(started.type, 'state');
    const fixed = started.state.startedPlayers;
    assert.deepEqual(fixed?.map(seat => seat.id), [first.playerId, second.playerId]);

    const gameHost = new DiceClient(servers.dicePort);
    const gameGuest = new DiceClient(servers.dicePort);
    sockets.push(gameHost.socket, gameGuest.socket);
    await gameHost.send({ type: 'join', boardLayoutVersion: 1, room: first.room.id, token: first.token, dev: true });
    await gameGuest.send({ type: 'join', boardLayoutVersion: 1, room: first.room.id, token: second.token, dev: true });
    const diceFirst = await gameHost.wait('welcome');
    const diceSecond = await gameGuest.wait('welcome');
    assert.equal(diceFirst.type, 'welcome');
    assert.equal(diceSecond.type, 'welcome');
    assert.equal(diceFirst.playerId, first.playerId);
    assert.equal(diceSecond.playerId, second.playerId);
    assert.equal(diceFirst.dev, false);
    assert.deepEqual(diceFirst.state.seats.map(seat => seat.id), fixed?.map(seat => seat.id));
    assert.equal(diceFirst.state.boardSeed, diceSecond.state.boardSeed);
    assert.deepEqual(diceFirst.match, diceSecond.match);
    assert.equal(diceFirst.match?.players[0]?.score, 80);
    assert.equal(diceFirst.match?.players[0]?.diceCount, 15);
    assert.deepEqual(diceFirst.match?.players[0]?.wallet, [{ denomination: 50, count: 1 }, { denomination: 10, count: 3 }]);

    const excluded = new DiceClient(servers.dicePort);
    sockets.push(excluded.socket);
    await excluded.send({ type: 'join', boardLayoutVersion: 1, room: first.room.id, token: absentSeat.token });
    const excludedMessage = await excluded.wait('error');
    assert.equal(excludedMessage.type, 'error');
    assert.equal(excludedMessage.code, 'PARTICIPANT');

    const unknown = new DiceClient(servers.dicePort);
    sockets.push(unknown.socket);
    await unknown.send({ type: 'join', room: 'deadbeef' });
    const denied = await unknown.wait('error');
    assert.equal(denied.type, 'error');
    assert.equal(denied.code, 'NOT_FOUND');
  } finally {
    for (const socket of sockets) if (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING) socket.terminate();
    servers.close();
  }
});

test('登録済みの別ゲームを同じ部屋で選択、開始、操作、再接続できる', { timeout: 12_000 }, async () => {
  const servers = await startLocalDemoServers({
    dicePort: 0, casinoPort: 0, allowDev: false, countdownMs: 35, games: counterGames,
  });
  const sockets: WebSocket[] = [];
  try {
    const host = new LobbyClient(servers.casinoPort);
    const guest = new LobbyClient(servers.casinoPort);
    const otherRoom = new LobbyClient(servers.casinoPort);
    sockets.push(host.socket, guest.socket, otherRoom.socket);
    await host.send({ type: 'create', gameSelection: true });
    await otherRoom.send({ type: 'create', gameSelection: true });
    const first = await host.wait('welcome');
    const other = await otherRoom.wait('welcome');
    assert.deepEqual(first.state.availableGames, ['dice', 'counter']);
    assert.equal(first.state.selectedGame, null);
    assert.notEqual(first.room.id, other.room.id);
    await guest.send({ type: 'join', room: first.room.id });
    const second = await guest.wait('welcome');

    await host.send({ type: 'ready', ready: true });
    await host.wait('error', message => message.code === 'GAME_SELECTION');
    await host.send({ type: 'select-game', game: 'disabled-counter' });
    await host.send({ type: 'select-game', game: 'unknown' });
    await guest.send({ type: 'select-game', game: 'counter' });
    await guest.wait('error', message => message.code === 'GAME_SELECTION');
    await host.send({ type: 'select-game', game: 'counter' });
    await guest.wait('state', message => message.state.selectedGame === 'counter');
    assert.ok(otherRoom.messages.every(message => message.type !== 'state' || message.state.selectedGame === null));

    await Promise.all([host, guest].map(client => client.send({ type: 'ready', ready: true })));
    const started = await guest.wait('state', message => message.state.phase === 'started');
    assert.equal(started.state.selectedGame, 'counter');
    assert.deepEqual(started.state.startedPlayers?.map(seat => seat.id), [first.playerId, second.playerId]);

    const wrong = new DiceClient(servers.dicePort);
    sockets.push(wrong.socket);
    await wrong.send({ type: 'join', room: first.room.id, game: 'dice', token: first.token });
    assert.equal((await wrong.wait('error')).code, 'GAME');
    async function connect(token: string) {
      const socket = new WebSocket(`ws://127.0.0.1:${servers.dicePort}/ws`);
      sockets.push(socket);
      const messages: ReturnType<typeof readMatchMessage>[] = [];
      socket.on('message', data => messages.push(readMatchMessage(parseDice(data.toString()))));
      await once(socket, 'open');
      socket.send(JSON.stringify({ type: 'join', room: first.room.id, game: 'counter', token }));
      const deadline = performance.now() + 3000;
      while (performance.now() < deadline) {
        const welcome = messages.find(message => message?.type === 'match-welcome');
        if (welcome) return { socket, welcome, messages };
        await delay(8);
      }
      throw new Error('The registered match did not welcome the participant');
    }
    const player = await connect(first.token);
    const viewer = await connect(second.token);
    assert.deepEqual(player.welcome, { type: 'match-welcome', game: 'counter', playerId: first.playerId, state: 0 });
    player.socket.send(JSON.stringify({ type: 'match-command', command: 'increment' }));
    const deadline = performance.now() + 3000;
    while (!viewer.messages.some(message => message?.type === 'match-state' && message.state === 1)
      && performance.now() < deadline) await delay(8);
    assert.ok(viewer.messages.some(message => message?.type === 'match-state' && message.state === 1));
    const resumed = await connect(second.token);
    assert.deepEqual(resumed.welcome, { type: 'match-welcome', game: 'counter', playerId: second.playerId, state: 1 });
  } finally {
    for (const socket of sockets) if (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING) socket.terminate();
    servers.close();
  }
});
