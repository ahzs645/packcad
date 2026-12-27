// What the printed instructions show, read from the project: its folding steps, the wording and
// view each one carries, and, where it carries none, its own geometry.

import type { FoldModel, PackagingProject, StepInstruction } from "@packcad/format";
import { solveRigidFoldTimeline } from "@packcad/fold-solver";
import { planFoldShots } from "../viewer/foldCamera";
import { anglesFromDirection, cameraFromAngles, type ViewAngles } from "./camera";
import { anglesAt, normalOf, sceneAt, type FoldMoment } from "./foldDrawing";

export type InstructionStep = {
  title: string;
  text: string;
  /** Where the drawing is taken, and the keyframe its arrows run to. */
  moment: FoldMoment;
  lastStep: number;
  view: ViewAngles;
  closeUp: boolean;
  glueFaces: number[];
};

export const DEFAULT_VIEW: ViewAngles = { azimuth: 30, elevation: 26 };
/** How far through a step it is drawn when it does not say. */
export const DEFAULT_POSE = 0.35;

/** The view the finished package shows most of itself from, near the usual one unless that is square-on. */
export function restingView(model: FoldModel): ViewAngles {
  const pose = sceneAt(model, { step: model.keyframes.length, ratio: 1 });
  const faces = model.facesVertices.map((loop) => {
    const [a, ...rest] = loop.map((vertex) => pose[vertex]);
    const area: [number, number, number] = [0, 0, 0];
    for (let i = 0; i + 1 < rest.length; i += 1) {
      const [u, v] = [rest[i], rest[i + 1]].map((p) => [p[0] - a[0], p[1] - a[1], p[2] - a[2]]);
      area[0] += u[1] * v[2] - u[2] * v[1];
      area[1] += u[2] * v[0] - u[0] * v[2];
      area[2] += u[0] * v[1] - u[1] * v[0];
    }
    return area;
  });
  const shown = (view: ViewAngles): number => {
    const { toward } = cameraFromAngles(view);
    // Past a point, turning a panel further toward the viewer tells no more about the shape.
    return faces.reduce((sum, area) => {
      const size = Math.hypot(...area) || 1;
      const facing = (area[0] * toward[0] + area[1] * toward[1] + area[2] * toward[2]) / size;
      return sum + size * Math.max(0, Math.min(0.35, facing));
    }, 0);
  };
  return [15, 45, 60, 330, 300].map((azimuth) => ({ ...DEFAULT_VIEW, azimuth }))
    .reduce((best, view) => (shown(view) > shown(best) * 1.25 ? view : best), DEFAULT_VIEW);
}

const count = (n: number, one: string, many = `${one}s`): string => (n === 1 ? `the ${one}` : `${n} ${many}`);

/**
 * Which sign of fold angle carries a panel away from the printed side: positive for a net whose
 * outlines run anticlockwise, but not every document's do, so it is read off the folded shape.
 */
function awaySign(model: FoldModel, keyframeIndex: number): number {
  const angles = anglesAt(model, { step: keyframeIndex + 1, ratio: 0.5 });
  const pose = sceneAt(model, { step: keyframeIndex + 1, ratio: 0.5 }, solveRigidFoldTimeline);
  const middle = (loop: readonly number[]): number[] =>
    [0, 1, 2].map((axis) => loop.reduce((sum, vertex) => sum + pose[vertex][axis], 0) / loop.length);
  let votes = 0;
  model.edgeFaces.forEach((pair, edge) => {
    if (pair.length !== 2 || Math.abs(angles[edge]) < 5) return;
    const [one, two] = pair.map((face) => model.facesVertices[face]);
    const across = middle(two).map((value, axis) => value - middle(one)[axis]);
    const normal = normalOf(one.map((vertex) => pose[vertex]));
    votes -= Math.sign(angles[edge]) * Math.sign(across.reduce((sum, value, axis) => sum + value * normal[axis], 0));
  });
  return votes < 0 ? -1 : 1;
}

/** Says in words what a keyframe does, for one that has no wording of its own. */
export function describeKeyframe(model: FoldModel, keyframeIndex: number): string {
  const keyframe = model.keyframes[keyframeIndex];
  if (!keyframe) return "";
  const before = model.keyframes.slice(0, keyframeIndex).reduce<Record<number, number>>(
    (angles, earlier) => ({ ...angles, ...earlier.creaseAnglesDeg }), {});
  const moves = Object.entries(keyframe.creaseAnglesDeg)
    .map(([edge, target]) => ({ target, from: before[Number(edge)] ?? 0 }))
    .filter(({ target, from }) => Math.abs(target - from) > 1);
  const sentences: string[] = [];
  const away = awaySign(model, keyframeIndex);
  for (const [toward, words] of [[away, "away from the printed side"], [-away, "toward the printed side"]] as const) {
    const folds = moves.filter(({ target }) => Math.sign(target) === toward);
    if (folds.length === 0) continue;
    const angles = [...new Set(folds.map(({ target }) => Math.round(Math.abs(target))))];
    sentences.push(`Fold ${count(folds.length, "crease")} ${words}${angles.length === 1 ? `, to ${angles[0]}°` : ""}.`);
  }
  const opened = moves.filter(({ target }) => Math.abs(target) < 1).length;
  if (opened > 0) sentences.push(`Open ${count(opened, "crease")} out flat.`);
  if (keyframe.connectionIDs?.length) sentences.push("Attach the piece at its matching mark.");
  const glued = keyframe.glueFaceIndices?.length ?? 0;
  if (glued > 0) sentences.push(`Glue ${count(glued, "shaded tab")}.`);
  return sentences.join(" ");
}

/** The instruction a folding step carries, by its place on the timeline; the flat sheet is 0. */
export function stepInstruction(project: PackagingProject, stepIndex: number): StepInstruction | undefined {
  const id = stepIndex > 0 ? project.foldModel?.keyframes[stepIndex - 1]?.id : undefined;
  const operation = project.design?.operations.find((candidate) => stepIndex > 0
    ? candidate.type === "OPERATION_ORIGAMI_SIMULATION" && candidate.id === id
    : candidate.type === "OPERATION_FOLDING_SETUP" && candidate.enabled);
  return (operation as { instruction?: StepInstruction } | undefined)?.instruction;
}

/** `resting` is where the finished package is seen from; finding it takes folding the package, which can be slow. */
export function planInstructions(
  project: PackagingProject,
  { resting: given }: { resting?: ViewAngles } = {},
): InstructionStep[] {
  const model = project.foldModel;
  if (!model) return [];
  const setup = stepInstruction(project, 0);
  const resting = setup?.view ?? given ?? restingView(model);
  const steps: InstructionStep[] = [{
    title: setup?.title || "Cut and score",
    text: setup?.text || "Print at 100%. Score the dashed lines, then cut along the solid ones.",
    moment: { step: 0, ratio: 0 },
    lastStep: 0,
    view: resting,
    closeUp: false,
    // Marks every tab that will take glue later on.
    glueFaces: [...new Set(model.keyframes.flatMap((keyframe) => keyframe.glueFaceIndices ?? []))],
  }];
  const shots = planFoldShots(model, project.foldingSteps, cameraFromAngles(resting).toward);
  model.keyframes.forEach((keyframe, index) => {
    const step = index + 1;
    const own = stepInstruction(project, step);
    const glueFaces = keyframe.glueFaceIndices ?? [];
    const previous = steps[steps.length - 1];
    if (own?.combine && previous.moment.step > 0) {
      previous.lastStep = step;
      previous.glueFaces = [...new Set([...previous.glueFaces, ...glueFaces])];
      if (!stepInstruction(project, previous.moment.step)?.text) {
        previous.text = [previous.text, own.text || describeKeyframe(model, index)].filter(Boolean).join(" ");
      }
      return;
    }
    const shot = shots?.steps[step];
    steps.push({
      title: own?.title || keyframe.label || `Step ${step}`,
      text: own?.text || describeKeyframe(model, index),
      moment: { step, ratio: own?.pose ?? DEFAULT_POSE },
      lastStep: step,
      view: own?.view ?? (shot ? anglesFromDirection(shot.direction) : resting),
      closeUp: own?.closeUp ?? false,
      glueFaces: [...glueFaces],
    });
  });
  return steps;
}
