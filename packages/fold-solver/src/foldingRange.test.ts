import type { PackagingProject } from "@packcad/format";
import { describe, expect, it } from "vitest";
import {
  advanceFoldingPlayer,
  createFoldingPlayer,
  startFoldingPlayer,
  startFoldingRange,
  type FoldingPlayerState,
} from "./foldingPlayer";
import { createCanadaPostMailboxProject, createMailerBoxProject } from "./sample";

function play(project: PackagingProject, player: FoldingPlayerState): FoldingPlayerState {
  let state = player;
  let guard = 0;
  while (state.playing && (guard += 1) < 5000) state = advanceFoldingPlayer(project, state, 1000 / 60);
  return state;
}

describe("playing part of the timeline", () => {
  it("folds a rigid model from any stage and stops where it is told", () => {
    const project = createCanadaPostMailboxProject();
    const start = startFoldingRange(project, 4, 6)!;
    expect(start.stepIndex).toBe(4);
    const end = play(project, start);
    expect(end).toMatchObject({ playing: false, finished: true, stepIndex: 6 });
    expect(startFoldingRange(project, 4, 99)).toBeNull();
    expect(startFoldingRange(project, 0, 0)).toBeNull();
  });

  it("folds a softly solved model stage by stage into the shape one run gives", () => {
    const project = createMailerBoxProject();
    const last = project.foldingSteps.length - 1;
    const whole = play(project, startFoldingPlayer(project, createFoldingPlayer(project)));
    let from: FoldingPlayerState | undefined;
    for (let stage = 1; stage <= last; stage += 1) {
      from = play(project, startFoldingRange(project, stage, stage, { from })!);
      expect(from).toMatchObject({ playing: false, finished: true, stepIndex: stage });
    }
    expect(from!.positions).toEqual(whole.positions);
    // Told nothing of the stage before, it cannot start in the middle.
    expect(startFoldingRange(project, 2, 2)).toBeNull();
    expect(startFoldingRange(project, 2, 2, { from })).toBeNull();
  });
});
