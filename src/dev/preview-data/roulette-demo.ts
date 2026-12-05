import { betTable } from '../../game/roulette/bets';
import type { Phase, RouletteState } from '../../game/roulette/model';
import { projectRoulette } from '../../game/roulette/server/definition';
import { advanceRoulette, applyCommand, createRoulette } from '../../game/roulette/server/rules';
import { rouletteSettings as settings } from '../../game/roulette/settings';
import { readRouletteView } from '../../game/roulette/ui/match-view';

export const rouletteScenarios = [
  { id: 'chips', label: 'BETと取消' },
  { id: 'turn', label: '1ターン再生' },
  { id: 'big-win', label: '大勝利' },
  { id: 'expulsion', label: '追放' },
  { id: 'victory', label: '陣営勝利' },
  { id: 'dealer', label: 'ディーラー画面' },
  { id: 'discussion', label: '議論画面' },
  { id: 'voting', label: '投票・告発画面' },
] as const;

export type RouletteScenario = typeof rouletteScenarios[number]['id'];
type RouletteDemo = {
  scenario: RouletteScenario;
  state: RouletteState;
  viewer: string;
  chipCue: number;
  running: boolean;
  pausedAt: number;
};

const seats = [
  { id: 'wolf', name: 'レン', slot: 0 },
  { id: 'dealer', name: 'ミオ', slot: 1 },
  { id: 'guest', name: 'アオイ', slot: 2 },
  { id: 'friend', name: 'ユイ', slot: 3 },
  { id: 'other', name: 'ソラ', slot: 4 },
];

const samplePocket = 7;
const drawSamplePocket = () => (samplePocket + 0.5) / 37;

function placeBet(state: RouletteState, playerId: string, kind: string, coins: string, now: number) {
  const position = betTable.find(entry => entry.kind === kind && (
    kind === 'black' || entry.pockets.includes(samplePocket)
  ));
  if (!position) throw new Error('プレビュー用のBET箇所が見つかりません。');
  const next = applyCommand(state, playerId, { type: 'set-bet', position: position.id, coins, turn: state.turn }, now, drawSamplePocket);
  if (!next) throw new Error('プレビュー用のBETを適用できません。');
  return next;
}

function advance(state: RouletteState) {
  return state.deadline === null ? state : advanceRoulette(state, state.deadline, drawSamplePocket);
}

function setup(scenario: RouletteScenario) {
  let state = createRoulette(seats, 0, () => 0);
  if (scenario === 'chips') return state;
  state = placeBet(state, 'guest', scenario === 'big-win' ? 'street' : 'red', '100', 0);
  state = placeBet(state, 'wolf', 'black', '100', 0);
  if (scenario === 'turn') return state;
  state = advance(state);
  if (scenario === 'dealer') return state;

  if (scenario === 'victory' || scenario === 'voting') {
    const spin = applyCommand(state, 'dealer', { type: 'set-pocket', pocket: samplePocket, turn: state.turn },
      state.phaseStartedAt + settings.cameraMs, drawSamplePocket);
    if (!spin) throw new Error('プレビュー用の出目を指定できません。');
    state = spin;
  } else {
    state = advance(state);
  }
  if (scenario === 'big-win') return state;
  state = advance(advance(advance(state)));
  if (scenario === 'discussion') return state;
  state = advance(state);
  if (scenario === 'voting') return state;
  const ballot = scenario === 'victory' ? { type: 'accuse' } : { type: 'vote', target: 'friend' };
  for (const id of scenario === 'victory' ? ['guest'] : ['wolf', 'guest', 'other']) {
    state = applyCommand(state, id, { ...ballot, turn: state.turn }, state.phaseStartedAt, drawSamplePocket) ?? state;
  }
  return advance(state);
}

export function createRouletteDemo(scenario: RouletteScenario, start: number, running: boolean): RouletteDemo {
  const state = setup(scenario);
  return {
    scenario, viewer: scenario === 'dealer' ? 'dealer' : 'guest', chipCue: 0, running, pausedAt: start,
    state: { ...state, phaseStartedAt: start,
      deadline: state.deadline === null ? null : start + state.deadline - state.phaseStartedAt },
  };
}

const chipDelays = [250, settings.chipMs + 550, settings.chipMs * 2 + 800];
const holds: Partial<Record<RouletteScenario, readonly Phase[]>> = {
  turn: ['settlement'],
  'big-win': ['settlement'],
  expulsion: ['expulsion'],
  victory: ['finished'],
  dealer: ['settlement'],
  discussion: ['discussion'],
  voting: ['expulsion', 'betting', 'finished'],
};

export function nextDemoTime(demo: RouletteDemo): number | null {
  if (!demo.running) return null;
  if (demo.scenario === 'chips') {
    const delay = chipDelays[demo.chipCue];
    return delay === undefined ? null : demo.state.phaseStartedAt + delay;
  }
  if (demo.state.phase === 'finished') return demo.state.phaseStartedAt + settings.victoryMs;
  return demo.state.deadline;
}

export function advanceDemo(demo: RouletteDemo, now: number): RouletteDemo {
  const due = nextDemoTime(demo);
  if (due === null || now < due) return demo;
  if (demo.scenario === 'chips') {
    if (demo.chipCue === 2) return { ...demo, running: false, pausedAt: due };
    const state = placeBet(demo.state, demo.viewer, 'straight', demo.chipCue === 0 ? '100' : '0', due);
    return { ...demo, state, chipCue: demo.chipCue + 1 };
  }
  if (holds[demo.scenario]?.includes(demo.state.phase) || demo.state.phase === 'finished') {
    return { ...demo, running: false, pausedAt: due };
  }
  return { ...demo, state: advance(demo.state) };
}

export function skipDemo(demo: RouletteDemo, now: number): RouletteDemo {
  const due = nextDemoTime(demo);
  if (due === null) return demo;
  const next = advanceDemo(demo, due);
  if (next.state.phase === demo.state.phase) return next;
  const { state } = next;
  return { ...next, state: { ...state, phaseStartedAt: now,
    deadline: state.deadline === null ? null : now + state.deadline - state.phaseStartedAt } };
}

export function commandDemo(demo: RouletteDemo, command: unknown, now: number): RouletteDemo {
  if (!demo.running || demo.scenario === 'chips') return demo;
  const state = applyCommand(demo.state, demo.viewer, command, now, drawSamplePocket);
  return state ? { ...demo, state } : demo;
}

export function viewRouletteDemo(demo: RouletteDemo) {
  const view = readRouletteView(projectRoulette(demo.state, demo.viewer, demo.state.phaseStartedAt));
  if (!view) throw new Error('ルーレットプレビューの状態を読み込めませんでした。');
  return view;
}
