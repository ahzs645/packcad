import { keyframeExtent, type FoldKeyframe, type FoldModel } from "@packcad/format";
import { connectFoldedPieces } from "./pieceAssembly";
import type { FoldBranchSigns } from "./foldBranchState";
import { boundingExtent, foldNewtonStage } from "./foldNewtonSolver";
import {
  appendPriorTargets,
  measureCreaseAnglesDegrees,
  sourceStageConstraintAngles,
} from "./foldPlaybackConstraints";
import {
  creaseAnglesForTimeline,
  foldFacePositions,
  type Vec3,
} from "./foldSolver";

export type FoldTimelineSolveMethod = "flat" | "rigid-tree" | "newton-sequence" | "source-iterative";

export type FoldTimelineSolve = {
  positions: Vec3[];
  creaseAnglesDeg: Record<number, number>;
  ratio: number;
  method: FoldTimelineSolveMethod;
  maxEdgeError: number;
  maxAngleErrorDeg: number;
};

const MAX_SOLVER_ITERATIONS = 250;
const timelineCache = new WeakMap<FoldModel, Map<string, FoldTimelineSolve>>();

/** Everything a stage hands to the next one. */
type FinishedStage = {
  positions: Vec3[];
  priorTargets: Record<number, number>;
  branchSigns: FoldBranchSigns;
};
/**
 * Each model's stages, solved in full, in order. A stage always starts from the finished one before
 * it, so a later request for any moment past it need not solve up to it again.
 */
const finishedStages = new WeakMap<FoldModel, FinishedStage[]>();

function flatPositions(model: FoldModel): Vec3[] {
  return model.verticesCoords.map(([x, y]) => [x, y, 0]);
}

function targetMaxForStep(model: FoldModel, foldStepIndex: number): number {
  const keyframe = model.keyframes[foldStepIndex - 1];
  return keyframe ? keyframeExtent(keyframe) : 1;
}

function ratioForStep(model: FoldModel, foldStepIndex: number, foldAngle: number): number {
  if (foldStepIndex <= 0) return 0;
  return Math.max(0, Math.min(1, foldAngle / targetMaxForStep(model, foldStepIndex)));
}

function rigidTreePositions(model: FoldModel, creaseAnglesDeg: Record<number, number>): Vec3[] {
  // Positions only: playback calls this every frame, and triangulating every
  // face each time dominated the frame (foldFacePositions).
  const facePositions = foldFacePositions(model, creaseAnglesDeg);
  const positions = flatPositions(model);
  const assigned = new Array<boolean>(positions.length).fill(false);
  const visited = new Array<boolean>(model.facesVertices.length).fill(false);
  const faceOrder: number[] = [];
  const queue = [model.fixedFaceIndex];
  visited[model.fixedFaceIndex] = true;
  while (queue.length > 0) {
    const faceIndex = queue.shift() as number;
    faceOrder.push(faceIndex);
    for (const edgeIndex of model.facesEdges[faceIndex]) {
      for (const neighbor of model.edgeFaces[edgeIndex]) {
        if (visited[neighbor]) continue;
        visited[neighbor] = true;
        queue.push(neighbor);
      }
    }
  }
  for (let faceIndex = 0; faceIndex < model.facesVertices.length; faceIndex += 1) {
    if (!visited[faceIndex]) faceOrder.push(faceIndex);
  }
  for (const faceIndex of faceOrder) {
    const face = facePositions[faceIndex];
    if (!face) continue;
    model.facesVertices[faceIndex].forEach((vertexIndex, localIndex) => {
      if (assigned[vertexIndex]) return;
      const point = face[localIndex];
      positions[vertexIndex] = [point[0], point[1], point[2]];
      assigned[vertexIndex] = true;
    });
  }
  return positions;
}

export function solveRigidFoldTimeline(
  model: FoldModel,
  foldStepIndex: number,
  foldAngle: number,
): FoldTimelineSolve {
  const ratio = ratioForStep(model, foldStepIndex, foldAngle);
  const creaseAnglesDeg = creaseAnglesForTimeline(model, foldStepIndex, ratio);
  const positions = rigidTreePositions(model, creaseAnglesDeg);
  connectFoldedPieces(model, positions, foldStepIndex, ratio);
  return {
    positions,
    creaseAnglesDeg,
    ratio,
    method: foldStepIndex <= 0 ? "flat" : "rigid-tree",
    maxEdgeError: 0,
    maxAngleErrorDeg: 0,
  };
}

/** Evaluate the actual assembled pose for the inspector and settled-frame worker. */
export function inspectRigidFold(model: FoldModel, stepIndex: number, angle: number) {
  const { positions, creaseAnglesDeg } = solveRigidFoldTimeline(model, stepIndex, angle);
  let maxEdgeError = 0;
  for (const [a, b] of model.edgesVertices) {
    const [x, y] = model.verticesCoords[a];
    const rest = Math.hypot(x - model.verticesCoords[b][0], y - model.verticesCoords[b][1]);
    if (!rest) continue;
    const [dx, dy, dz] = positions[a].map((v, i) => v - positions[b][i]);
    maxEdgeError = Math.max(maxEdgeError, Math.abs(Math.hypot(dx, dy, dz) / rest - 1));
  }
  const measured = measureCreaseAnglesDegrees(model, positions);
  let maxAngleErrorDeg = 0;
  for (const [edge, target] of Object.entries(creaseAnglesDeg)) {
    // -180 and +180 describe the same face-to-face wheel fold.
    const error = Math.abs(((measured[Number(edge)] - target + 540) % 360) - 180);
    maxAngleErrorDeg = Math.max(maxAngleErrorDeg, error);
  }
  return { positions, maxEdgeError, maxAngleErrorDeg, isSolved: maxEdgeError < 0.001 && maxAngleErrorDeg < 0.01 * 180 / Math.PI };
}

function scaledKeyframe(keyframe: FoldKeyframe, ratio: number): FoldKeyframe {
  return {
    ...keyframe,
    creaseAnglesDeg: Object.fromEntries(
      Object.entries(keyframe.creaseAnglesDeg).map(([edge, target]) => [Number(edge), target * ratio]),
    ),
  };
}

/**
 * Resolve a paused/editor timeline position with the same sequential Newton
 * solver and merged-constraint rules as replay. Animated replay supplies its
 * persistent positions directly and therefore never re-enters this sampler.
 */
export function solveFoldTimeline(
  model: FoldModel,
  foldStepIndex: number,
  foldAngle: number,
): FoldTimelineSolve {
  if (model.rigidTimeline) {
    return solveRigidFoldTimeline(model, foldStepIndex, foldAngle);
  }
  const activeKeyframe = foldStepIndex - 1;
  const ratio = ratioForStep(model, foldStepIndex, foldAngle);
  if (activeKeyframe < 0 || !model.keyframes[activeKeyframe]) {
    return {
      positions: flatPositions(model),
      creaseAnglesDeg: {},
      ratio: 0,
      method: "flat",
      maxEdgeError: 0,
      maxAngleErrorDeg: 0,
    };
  }

  const cache = timelineCache.get(model) ?? new Map<string, FoldTimelineSolve>();
  if (!timelineCache.has(model)) timelineCache.set(model, cache);
  const cacheKey = `${foldStepIndex}:${foldAngle}`;
  const cached = cache.get(cacheKey);
  if (cached) return cached;

  let positions = flatPositions(model);
  let priorTargets: Record<number, number> = {};
  let branchSigns: FoldBranchSigns = {};
  let creaseAnglesDeg: Record<number, number> = {};
  let maxEdgeError = 0;
  let maxAngleErrorDeg = 0;

  const finished = finishedStages.get(model) ?? [];
  if (!finishedStages.has(model)) finishedStages.set(model, finished);
  const resume = Math.min(finished.length, activeKeyframe);
  if (resume > 0) ({ positions, priorTargets, branchSigns } = finished[resume - 1]);

  for (let index = resume; index <= activeKeyframe; index += 1) {
    const original = model.keyframes[index];
    if (!original) break;
    if (index === activeKeyframe && ratio <= 0.001) break;
    const keyframe = index === activeKeyframe && ratio < 0.999
      ? scaledKeyframe(original, ratio)
      : original;
    creaseAnglesDeg = sourceStageConstraintAngles(
      model,
      keyframe,
      positions,
      priorTargets,
      branchSigns,
    );
    const solved = foldNewtonStage(model, creaseAnglesDeg, {
      maxIterations: MAX_SOLVER_ITERATIONS,
      seed: positions,
      fixedFaceIndices: keyframe.fixedFaceIndices,
      fixedVertexIndices: keyframe.fixedVertexIndices,
      solvedEdgeIndices: Object.keys(keyframe.creaseAnglesDeg).map(Number),
      branchSigns,
      scale: boundingExtent(positions),
    });
    positions = solved.positions;
    branchSigns = solved.branchSigns;
    maxEdgeError = solved.maxEdgeError;
    maxAngleErrorDeg = solved.maxAngleErrorDeg;
    if (index < activeKeyframe || ratio >= 0.999) {
      priorTargets = appendPriorTargets(priorTargets, original);
      if (index === finished.length) finished.push({ positions, priorTargets, branchSigns });
    }
  }

  const result: FoldTimelineSolve = {
    positions,
    creaseAnglesDeg,
    ratio,
    method: "newton-sequence",
    maxEdgeError,
    maxAngleErrorDeg,
  };
  cache.set(cacheKey, result);
  return result;
}
