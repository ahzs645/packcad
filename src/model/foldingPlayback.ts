import {
  advanceFoldingPlayer,
  createFoldingPlayer,
  getFoldingPlayerFrame,
  pauseFoldingPlayer,
  startFoldingPlayer,
  startFoldingChapter,
  startFoldingRange,
  type FoldingPlayerFrame,
  type FoldingPlayerState,
} from "@packcad/fold-solver";
import type { PackagingProject } from "@packcad/format";
import { useCallback, useEffect, useRef, useState } from "react";

export function projectForFoldingFrame(
  project: PackagingProject,
  frame: FoldingPlayerFrame,
): PackagingProject {
  return {
    ...project,
    activeStepId: frame.activeStepId,
    foldingSteps: project.foldingSteps.map((step) =>
      step.id === frame.activeStepId ? frame.step : step),
  };
}

export function foldingPlaybackProgress(
  project: PackagingProject,
  frame: FoldingPlayerFrame,
): number {
  const playableSteps = Math.max(0, project.foldingSteps.length - 1);
  if (playableSteps === 0 || frame.stepIndex === 0) return 0;
  return Math.min(1, ((frame.stepIndex - 1) + frame.progress) / playableSteps);
}

export type FoldingPlayback = {
  player: FoldingPlayerState;
  frame: FoldingPlayerFrame;
  displayedProject: PackagingProject;
  progress: number;
  play: () => void;
  playChapter: (firstIndex: number) => void;
  /** Fold stages `first` to `last` and stop; goes straight to the end of `last` where it cannot play them. */
  playRange: (first: number, last: number) => void;
  pause: () => void;
  seek: (stepId: string) => void;
};

export function useFoldingPlayback(
  project: PackagingProject,
  { speed = 1 }: { speed?: number } = {},
): FoldingPlayback {
  const [player, setPlayer] = useState<FoldingPlayerState>(() =>
    createFoldingPlayer(project, { speed }));
  const playerRef = useRef(player);
  const projectRef = useRef(project);
  const foldInputsRef = useRef({
    model: project.foldModel,
    steps: project.foldingSteps,
    activeStepId: project.activeStepId,
  });
  projectRef.current = project;
  // Where each stage played so far ended, for the solver that can only fold on from there.
  const endsRef = useRef<{ model: unknown; at: Map<number, FoldingPlayerState> }>({ model: null, at: new Map() });

  const replacePlayer = useCallback((next: FoldingPlayerState): void => {
    playerRef.current = next;
    setPlayer(next);
  }, []);

  useEffect(() => {
    const previous = foldInputsRef.current;
    const changed = previous.model !== project.foldModel
      || previous.steps !== project.foldingSteps
      || previous.activeStepId !== project.activeStepId;
    foldInputsRef.current = {
      model: project.foldModel,
      steps: project.foldingSteps,
      activeStepId: project.activeStepId,
    };
    if (changed) replacePlayer(createFoldingPlayer(project, { speed }));
  }, [project, replacePlayer, speed]);

  useEffect(() => {
    if (!player.playing) return;

    let frameId = 0;
    let cancelled = false;
    let lastTick = performance.now();
    const tick = (now: number): void => {
      if (cancelled) return;
      const deltaMs = Math.min(1000, now - lastTick);
      lastTick = now;
      const next = advanceFoldingPlayer(
        projectRef.current,
        playerRef.current,
        deltaMs,
      );
      replacePlayer(next);
      const model = projectRef.current.foldModel;
      if (next.finished && model) {
        if (endsRef.current.model !== model) endsRef.current = { model, at: new Map() };
        endsRef.current.at.set(next.stepIndex, next);
      }
      if (next.playing) frameId = window.requestAnimationFrame(tick);
    };
    frameId = window.requestAnimationFrame(tick);
    return () => {
      cancelled = true;
      window.cancelAnimationFrame(frameId);
      playerRef.current = pauseFoldingPlayer(playerRef.current);
    };
  }, [player.playing, replacePlayer]);

  const play = useCallback((): void => {
    replacePlayer(startFoldingPlayer(projectRef.current, playerRef.current));
  }, [replacePlayer]);
  const playChapter = useCallback((firstIndex: number): void => {
    replacePlayer(startFoldingChapter(projectRef.current, firstIndex, speed));
  }, [replacePlayer, speed]);
  const pause = useCallback((): void => {
    replacePlayer(pauseFoldingPlayer(playerRef.current));
  }, [replacePlayer]);
  const seek = useCallback((stepId: string): void => {
    replacePlayer(createFoldingPlayer({
      ...projectRef.current,
      activeStepId: stepId,
    }, { speed }));
  }, [replacePlayer, speed]);
  const playRange = useCallback((first: number, last: number): void => {
    const current = projectRef.current;
    const from = endsRef.current.model === current.foldModel ? endsRef.current.at.get(first - 1) : undefined;
    const next = startFoldingRange(current, first, last, { speed, from });
    if (next) replacePlayer(next);
    else if (current.foldingSteps[last]) seek(current.foldingSteps[last].id);
  }, [replacePlayer, seek, speed]);
  const frame = getFoldingPlayerFrame(project, player);

  return {
    player,
    frame,
    displayedProject: projectForFoldingFrame(project, frame),
    progress: foldingPlaybackProgress(project, frame),
    play,
    playChapter,
    playRange,
    pause,
    seek,
  };
}
