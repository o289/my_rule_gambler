import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createGame } from '../create-game';

const project = fileURLToPath(new URL('../../../', import.meta.url));
const registryPaths = ['src/app/games.ts', 'src/platform/server/games.ts', 'src/game-core/game-availability.ts'] as const;

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'gambler-create-game-'));
  mkdirSync(join(root, 'src/game'), { recursive: true });
  for (const path of registryPaths) {
    const target = join(root, path);
    mkdirSync(dirname(target), { recursive: true });
    cpSync(join(project, path), target);
  }
  return root;
}

function read(root: string, path: string) { return readFileSync(join(root, path), 'utf8'); }

test('雛形を生成して同じIDをブラウザー・サーバーに登録し、既定では無効にする', t => {
  const root = fixture();
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const id = 'sample-counter';
  const paths = createGame(id, root);
  assert.deepEqual(paths, ['game-id.ts', 'model.ts', 'server/definition.ts', 'ui/Game.tsx'].map(path => `src/game/${id}/${path}`));
  assert.match(read(root, paths[0]!), /GAME_ID = 'sample-counter'/);
  assert.match(read(root, registryPaths[0]), /id: 'sample-counter'.*game\/sample-counter\/ui\/Game/);
  assert.match(read(root, registryPaths[1]), /\['sample-counter', scaffold_sample_counter\]/);
  assert.match(read(root, registryPaths[2]), /'sample-counter': false/);
  const afterGeneration = [...registryPaths, ...paths].map(path => read(root, path));
  assert.throws(() => createGame(id, root));
  assert.deepEqual([...registryPaths, ...paths].map(path => read(root, path)), afterGeneration);
});

test('未指定・不正なID・予約済みID・既存ディレクトリを変更なしで拒む', t => {
  const root = fixture();
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const existing = join(root, 'src/game/occupied');
  mkdirSync(existing);
  writeFileSync(join(existing, 'keep.ts'), 'existing');
  const original = registryPaths.map(path => read(root, path));
  for (const id of ['', '../outside', 'a/b', 'UPPER', 'a--b', 'a_2', 'a'.repeat(81), 'dice', 'occupied']) {
    assert.throws(() => createGame(id, root));
  }
  const cli = spawnSync(process.execPath, ['--import', 'tsx', 'src/dev/create-game.ts'], { cwd: project, encoding: 'utf8' });
  assert.equal(cli.status, 1);
  assert.match(cli.stderr, /npm run game:create/);
  assert.deepEqual(registryPaths.map(path => read(root, path)), original);
  assert.deepEqual(readdirSync(join(root, 'src/game')), ['occupied']);
  assert.equal(readFileSync(join(existing, 'keep.ts'), 'utf8'), 'existing');
});

test('Coming soonの無効設定を再利用し、有効な既存設定は上書きしない', t => {
  const root = fixture();
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const availabilityPath = join(root, registryPaths[2]);
  const availability = read(root, registryPaths[2]).replace(
    '  // game:create availability entries',
    "  'coming-soon-fixture': false,\n  'enabled-fixture': true,\n  // game:create availability entries",
  );
  writeFileSync(availabilityPath, availability);
  createGame('coming-soon-fixture', root);
  assert.equal(read(root, registryPaths[2]), availability);
  assert.throws(() => createGame('enabled-fixture', root), /公開設定と重複/);
  assert.equal(existsSync(join(root, 'src/game/enabled-fixture')), false);
});

test('登録の途中で書き込めない場合は作成済みのファイルと登録を元に戻す', t => {
  if (process.getuid?.() === 0 || process.platform === 'win32') {
    t.skip('ディレクトリの書き込み権限を強制できる環境で検証する');
    return;
  }
  const root = fixture();
  const directory = join(root, 'src/platform/server');
  t.after(() => {
    chmodSync(directory, 0o755);
    rmSync(root, { recursive: true, force: true });
  });
  const original = registryPaths.map(path => read(root, path));
  chmodSync(directory, 0o555);
  assert.throws(() => createGame('rollback-game', root), { code: 'EACCES' });
  assert.deepEqual(registryPaths.map(path => read(root, path)), original);
  assert.equal(existsSync(join(root, 'src/game/rollback-game')), false);
  assert.deepEqual(readdirSync(root), ['src']);
  chmodSync(directory, 0o755);
  assert.equal(createGame('rollback-game', root).length, 4);
});

test('出力先がリポジトリの外へのシンボリックリンクなら生成しない', t => {
  if (process.platform === 'win32') {
    t.skip('シンボリックリンクの作成権限が必要');
    return;
  }
  const root = fixture();
  const outside = mkdtempSync(join(tmpdir(), 'gambler-create-outside-'));
  t.after(() => {
    rmSync(root, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  });
  rmSync(join(root, 'src/game'), { recursive: true });
  symlinkSync(outside, join(root, 'src/game'), 'dir');
  assert.throws(() => createGame('outside-game', root), /シンボリックリンク/);
  assert.deepEqual(readdirSync(outside), []);
});
