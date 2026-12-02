import type { GameState } from '../../../shared/contracts/dice';

export type DiceMainPanel = 'board' | 'operations';

export function standardTurnKey(game: GameState | null) {
  if (!game?.turnId || game.turnSequence < 1) return null;
  return `${game.boardSeed ?? 'legacy'}:${game.turnSequence}:${game.turnId}`;
}

export function shouldShowTurnAnnouncement(
  turnKey: string | null,
  announcement: { key: string; complete: boolean } | null,
  canStart: boolean,
) {
  if (!turnKey) return false;
  return announcement?.key === turnKey ? !announcement.complete : canStart;
}

export function panelForTurnChange(isLocalTurn: boolean): DiceMainPanel {
  return isLocalTurn ? 'operations' : 'board';
}

export function canSwitchDiceMainPanel(input: {
  canAct: boolean;
  automaticInitialRoll?: boolean;
  phase: GameState['phase'] | undefined;
  hasLegalPlacement: boolean;
  remainingDice: number;
  placedThisRoll: boolean;
  devReroll: boolean;
}) {
  if (!input.canAct) return false;
  if (input.phase === 'ready') return !input.automaticInitialRoll;
  if (input.phase !== 'placement') return false;
  const canPlace = input.hasLegalPlacement;
  const canUseDice = input.remainingDice > 0 && (input.placedThisRoll || input.devReroll);
  return canPlace || canUseDice;
}

export function canShowPreviewEndTurn(input: {
  preview: boolean;
  canAct: boolean;
  phase: GameState['phase'] | undefined;
  hasLegalPlacement: boolean;
  placedThisRoll: boolean;
  panelCanSwitch: boolean;
}) {
  return input.preview && input.canAct && input.phase === 'placement'
    && (!input.hasLegalPlacement || input.placedThisRoll) && !input.panelCanSwitch;
}
