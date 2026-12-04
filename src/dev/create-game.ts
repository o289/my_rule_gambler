import { lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { GAMBLER_GAME_ID } from '../game/gambler/game-id';
import { isGameId } from '../game-core/server-game';

const project = fileURLToPath(new URL('../../', import.meta.url));
const templates = new URL('./game-template/', import.meta.url);
const registrations = {
  browser: 'src/app/games.ts',
  server: 'src/platform/server/games.ts',
  availability: 'src/game-core/game-availability.ts',
};
const outputs = [
  ['game-id.ts', 'game-id.ts.template'],
  ['model.ts', 'model.ts.template'],
  ['server/definition.ts', 'definition.ts.template'],
  ['ui/Game.tsx', 'Game.tsx.template'],
] as const;

function insert(source: string, marker: string, entry: string) {
  const lines = source.split('\n');
  const matches = lines.flatMap((line, index) => line.trim() === marker ? [index] : []);
  const index = matches[0];
  if (matches.length !== 1 || index === undefined) throw new Error(`登録箇所を確認できません: ${marker}`);
  lines.splice(index, 0, entry);
  return lines.join('\n');
}

function registeredPaths(id: string, sources: Record<keyof typeof registrations, string>) {
  const browserId = new RegExp(`\\bid\\s*:\\s*(['"])${id}\\1`);
  const serverId = new RegExp(`\\[\\s*(['"])${id}\\1\\s*,`);
  if (browserId.test(sources.browser) || serverId.test(sources.server)) {
    throw new Error(`登録済みのゲームIDです: ${id}`);
  }
  const config = [...sources.availability.matchAll(new RegExp(`^[ \\t]*(?:'${id}'|"${id}"|${id})\\s*:\\s*([^,\\r\\n}]+)`, 'gm'))];
  if (config.length > 1 || config.some(match => match[1]?.trim() !== 'false')) {
    throw new Error(`無効化されていない既存の公開設定と重複しています: ${id}`);
  }
  const alias = `scaffold_${id.replaceAll('-', '_')}`;
  const browserEntry = `  { id: '${id}', name: '${id}', screen: lazy(() => import('../game/${id}/ui/Game')) },`;
  const serverImport = `import { serverGame as ${alias} } from '../../game/${id}/server/definition';`;
  return {
    browser: insert(sources.browser, '// game:create browser entries', browserEntry),
    server: insert(insert(sources.server, '// game:create server imports', serverImport),
      '// game:create server entries', `  ['${id}', ${alias}],`),
    availability: config.length ? sources.availability
      : insert(sources.availability, '// game:create availability entries', `  '${id}': false,`),
  };
}

function checkedPath(root: string, path: string) {
  const absolute = join(root, path);
  if (realpathSync(absolute) !== absolute) throw new Error(`シンボリックリンクの先は変更できません: ${path}`);
  return absolute;
}

export function createGame(id: string, root = project) {
  if (!isGameId(id) || id === GAMBLER_GAME_ID) throw new Error('未使用のゲームIDを小文字英数字とハイフンで指定してください（最大80文字）。');
  root = realpathSync(root);
  const destination = checkedPath(root, 'src/game');
  const gameDirectory = join(destination, id);
  const lock = join(root, '.game-create.lock');
  mkdirSync(lock);
  try {
    const paths = {
      browser: checkedPath(root, registrations.browser),
      server: checkedPath(root, registrations.server),
      availability: checkedPath(root, registrations.availability),
    };
    const sources = {
      browser: readFileSync(paths.browser, 'utf8'),
      server: readFileSync(paths.server, 'utf8'),
      availability: readFileSync(paths.availability, 'utf8'),
    };
    const updated = registeredPaths(id, sources);
    const stage = mkdtempSync(join(root, '.game-create-'));
    const written: { file: string; backup: string; text: string }[] = [];
    let created = false;
    let keepStage = false;
    try {
      const changes = (['browser', 'server', 'availability'] as const).filter(key => sources[key] !== updated[key]).map(key => {
        const file = paths[key];
        const backup = join(stage, `${key}.original`);
        const prepared = join(stage, key);
        const mode = lstatSync(file).mode & 0o777;
        writeFileSync(backup, sources[key], { mode });
        writeFileSync(prepared, updated[key], { mode });
        return { file, backup, prepared, original: sources[key], text: updated[key] };
      });
      mkdirSync(gameDirectory);
      created = true;
      for (const [path, template] of outputs) {
        const target = join(gameDirectory, path);
        mkdirSync(dirname(target), { recursive: true });
        writeFileSync(target, readFileSync(new URL(template, templates), 'utf8').replaceAll('__GAME_ID__', id), { flag: 'wx' });
      }
      for (const change of changes) {
        if (readFileSync(change.file, 'utf8') !== change.original) throw new Error(`作業中に変更された登録ファイル: ${change.file}`);
        renameSync(change.prepared, change.file);
        written.push(change);
      }
    } catch (error) {
      try {
        for (const change of written.reverse()) {
          if (readFileSync(change.file, 'utf8') !== change.text) throw new Error(`作業中に変更された登録ファイル: ${change.file}`);
          renameSync(change.backup, change.file);
        }
        if (created) rmSync(gameDirectory, { recursive: true });
      } catch (rollbackError) {
        keepStage = true;
        throw new AggregateError([error, rollbackError], `復旧用ファイルを保存しました: ${stage}`);
      }
      throw error;
    } finally {
      if (!keepStage) rmSync(stage, { recursive: true });
    }
  } finally {
    rmSync(lock, { recursive: true });
  }
  return outputs.map(([path]) => `src/game/${id}/${path}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const id = process.argv[2];
    if (process.argv.length !== 3 || !id) throw new Error('使い方: npm run game:create -- <game-name>');
    const files = createGame(id);
    process.stdout.write(`生成・登録しました:\n${files.join('\n')}\n公開の設定: ${registrations.availability}\n`);
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  }
}
