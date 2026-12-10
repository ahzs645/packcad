import { describe, expect, it } from "vitest";
import { advanceFoldingPlayer, createFoldingPlayer, foldedMount, solveFoldTimeline, startFoldingChapter } from "@packcad/fold-solver";
import { createPackCadSampleProject } from "./sampleLibrary";
import { foldModelToDrawing } from "./drawing";
import { projectFromFileText } from "./projectImport";
import { toggleKeyframeConnection } from "./operationPipeline";

const car = createPackCadSampleProject("jjaemu-paper-car");
const model = car.foldModel!;
const assembly = model.assembly!;
const distance = (a: number[], b: number[]) => Math.hypot(...a.map((v, i) => v - b[i]));
const stepNamed = (label: string) => car.foldingSteps.findIndex((step) => step.label === label);
const wheelStart = stepNamed("Fold W1–W4 in half");
const wheelEnd = stepNamed("Spread the wheel feet");
const attachRump = stepNamed("Attach the rump");
const attachNose = stepNamed("Attach the nose");
const last = car.foldingSteps.length - 1;
const pose = (step: number, ratio = 1) => solveFoldTimeline(model, step, car.foldingSteps[step].angle * ratio).positions;

describe("Jjaemu multi-piece assembly", () => {
  it("opens as seven independent cutouts and five selectable chapters", () => {
    expect(assembly.pieces.map((p) => p.name)).toEqual(["Body strip", "Nose shell", "Rump shell", "W1", "W2", "W3", "W4"]);
    expect(new Set(car.foldingSteps.flatMap((step) => step.chapter ? [step.chapter] : [])).size).toBe(5);
    const start = pose(0);
    const folded = pose(wheelEnd);
    const afterRump = pose(attachRump);
    for (const [i, piece] of assembly.pieces.entries()) {
      expect(piece.vertices.some((v) => distance(start[v], folded[v]) > 1)).toBe(true);
      if (i === 2) expect(piece.vertices.some((v) => distance(folded[v], afterRump[v]) > 1)).toBe(true);
      else for (const v of piece.vertices) expect(afterRump[v]).toEqual(folded[v]);
    }
  });

  it("plays a chapter from its preceding pose and stops at its last stage", () => {
    let chapter = startFoldingChapter(car, wheelStart);
    expect(chapter.positions).toEqual(pose(wheelStart - 1));
    for (let i = 0; chapter.playing && i < 100; i++) chapter = advanceFoldingPlayer(car, chapter, 50);
    expect(chapter.stepIndex).toBe(wheelEnd);
    expect(chapter.playing).toBe(false);
    expect(chapter.positions).toEqual(pose(wheelEnd));
  });

  it("keeps the panels rigid during a join and closes every cut seam on the shell", () => {
    const halfway = pose(attachRump, 0.5);
    for (const [a, b] of model.edgesVertices) {
      expect(distance(halfway[a], halfway[b])).toBeCloseTo(distance(model.verticesCoords[a], model.verticesCoords[b]), 6);
    }
    const complete = pose(last);
    const tabs = new Set(model.keyframes.flatMap((kf) => kf.glueFaceIndices ?? []));
    const shellVertices = new Set(assembly.pieces.slice(0, 3).flatMap((p) => p.vertices));
    const seams = model.edgesVertices.filter(([a], edge) =>
      shellVertices.has(a) && model.edgeFaces[edge].filter((face) => !tabs.has(face)).length === 1);
    expect(seams.length).toBeGreaterThan(50);
    for (const [i, [a, b]] of seams.entries()) {
      const matches = seams.filter(([c, d], j) => j !== i && (
        (distance(complete[a], complete[c]) < 0.0001 && distance(complete[b], complete[d]) < 0.0001)
        || (distance(complete[a], complete[d]) < 0.0001 && distance(complete[b], complete[c]) < 0.0001)));
      expect(matches).toHaveLength(1);
    }
    for (const joint of assembly.connections) {
      const from = foldedMount(model, joint.moving, complete);
      const to = foldedMount(model, joint.target, complete, joint.opposed);
      expect(from.origin.distanceTo(to.origin)).toBeLessThan(1e-6);
      expect(from.orientation.angleTo(to.orientation)).toBeLessThan(1e-6);
    }
  });

  it("carries the rump clear of the body before seating it, and prints paired mount marks", () => {
    for (const t of [0.35, 0.45, 0.55]) {
      const flight = pose(attachRump, t);
      const body = assembly.pieces[0].vertices.map((v) => flight[v][2]);
      const rump = assembly.pieces[2].vertices.map((v) => flight[v][2]);
      expect(Math.max(...rump)).toBeLessThan(Math.min(...body));
    }
    const drawing = foldModelToDrawing(model);
    for (const mark of ["W1", "W2", "W3", "W4", ...Array.from({ length: 29 }, (_, i) => String(i + 1))]) {
      expect(drawing.texts.filter((label) => label.text === mark)).toHaveLength(2);
    }
    expect(new Set(drawing.polys.map((line) => line.layer))).toEqual(new Set(["cut", "mountain", "valley"]));
  });

  it("replays the same joined poses after a save, and moves a connection between stages", () => {
    const reopened = projectFromFileText(JSON.stringify(car));
    let player = createFoldingPlayer(reopened, { playing: true });
    for (let i = 0; player.playing && i < 500; i++) player = advanceFoldingPlayer(reopened, player, 50);
    expect(player.finished).toBe(true);
    expect(player.positions).toEqual(pose(last));

    const edited = toggleKeyframeConnection(reopened, car.foldingSteps[attachNose].id, "rump");
    expect(edited.foldModel!.keyframes[attachRump - 1].connectionIDs).toBeUndefined();
    expect(edited.foldModel!.keyframes[attachNose - 1].connectionIDs).toEqual(["nose", "rump"]);
    expect(solveFoldTimeline(edited.foldModel!, attachRump, 100).positions).toEqual(pose(wheelEnd));
    expect(solveFoldTimeline(edited.foldModel!, attachNose, 100).positions).toEqual(pose(attachNose));
  });
});
