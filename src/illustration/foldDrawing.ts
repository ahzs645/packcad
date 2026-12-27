// A vector drawing of a folded package at any moment of its folding, from any side.

import { triangulateFace } from "@atelier/geometry";
import { keyframeExtent, type ArtworkPlacement, type FoldModel } from "@packcad/format";
import { solveFoldTimeline, solveRigidFoldTimeline } from "@packcad/fold-solver";
import { Matrix3 } from "three";
import { facePointWeights, foldScenePositions, type FacePointWeights, type V3 } from "../render/foldSceneBuilder";
import { nearness, project, type DrawingCamera } from "./camera";
import {
  clipBy,
  paintOrder,
  projectedArea,
  visibleEdges,
  withoutRepeats,
  type LayerOrder,
  type P2,
  type P3,
  type SolidEdge,
  type SolidFace,
} from "./hiddenLine";

/** outline: where a panel ends against the background or another panel. fold: a bent crease with both its panels in view. score: a crease still flat. */
export type LineKind = "outline" | "fold" | "score";
export type Affine = readonly [number, number, number, number, number, number];

export type FoldDrawing = {
  /** Painted in order, back to front. `artwork` maps the image's unit square, y down, into the drawing. */
  faces: Array<{
    face: number;
    side: "front" | "back";
    points: P2[];
    glue: boolean;
    artwork: Array<{ matrix: Affine; clip: P2[] }>;
  }>;
  lines: Array<{ kind: LineKind; points: P2[] }>;
  /** Where panels go from here, each a path from tail to tip. */
  arrows: P2[][];
  bounds: Bounds;
  /** The part where the panels move, when arrows were asked for. */
  focus: Bounds | null;
};
export type Bounds = { minX: number; minY: number; maxX: number; maxY: number };

export const boundsOf = (points: readonly P2[]): Bounds => ({
  minX: Math.min(...points.map(([x]) => x)), minY: Math.min(...points.map(([, y]) => y)),
  maxX: Math.max(...points.map(([x]) => x)), maxY: Math.max(...points.map(([, y]) => y)),
});

/** A moment of the folding: `step` counts the flat sheet as 0, and `ratio` is how far through it. */
export type FoldMoment = { step: number; ratio: number };

/** Which sides of the sheet carry an image. */
export type PrintedSides = { front: boolean; back: boolean };

export type FoldDrawingOptions = {
  model: FoldModel;
  moment: FoldMoment;
  camera: DrawingCamera;
  /** Solved positions to draw, when the caller already has them (the viewport's own). */
  positions?: V3[];
  /** Draw arrows from this moment to the end of this step. */
  arrowsTo?: number;
  /** Faces to mark as taking glue. */
  glueFaces?: readonly number[];
  artwork?: (PrintedSides & { placement: ArtworkPlacement }) | null;
};

const MAX_ARROWS = 3;

type FaceMesh = {
  points: FacePointWeights[];
  flat: P2[];
  triangles: Array<[number, number, number]>;
};
type EdgeMesh = { edge: number; points: FacePointWeights[]; faces: number[] };
type Mesh = { faces: FaceMesh[]; edges: EdgeMesh[] };

const meshes = new WeakMap<FoldModel, Mesh>();

const onVertex = (vertex: number): FacePointWeights => ({ vertexIndices: [vertex, vertex, vertex], weights: [1, 0, 0] });

function curvePoint(points: ReadonlyArray<readonly number[]>, t: number): [number, number] {
  let level = points.map((point) => [point[0], point[1]] as [number, number]);
  while (level.length > 1) {
    level = level.slice(1).map((point, index) => [
      level[index][0] + (point[0] - level[index][0]) * t,
      level[index][1] + (point[1] - level[index][1]) * t,
    ]);
  }
  return level[0];
}

/** Points along a cut or crease, both ends included: as many as its bend needs, one apiece for a straight one. */
export function sampledEdge(model: FoldModel, edge: number): P2[] {
  const [a, b] = model.edgesVertices[edge].map((vertex) => model.verticesCoords[vertex]);
  const controls = model.edgeControlPoints?.[edge] ?? [];
  const all = [a, ...controls, b];
  const span = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
  const bow = Math.max(0, ...controls.map((point) =>
    Math.abs((b[0] - a[0]) * (point[1] - a[1]) - (b[1] - a[1]) * (point[0] - a[0])) / span));
  const xs = model.verticesCoords.map(([x]) => x);
  const extent = Math.max(...xs) - Math.min(...xs) || 1;
  const count = Math.max(1, Math.min(16, Math.ceil(Math.sqrt(bow / (extent * 3e-4)))));
  return Array.from({ length: count + 1 }, (_, i): P2 => curvePoint(all, i / count));
}

/** Every outline and triangle in terms of the solved vertices, with curved cuts sampled. */
function meshOf(model: FoldModel): Mesh {
  const known = meshes.get(model);
  if (known) return known;
  const keyOf = (a: number, b: number): string => (a < b ? `${a}:${b}` : `${b}:${a}`);
  const edgeAt = new Map(model.edgesVertices.map(([a, b], edge) => [keyOf(a, b), edge]));
  const curves = model.edgesVertices.map((_, edge) => sampledEdge(model, edge).slice(1, -1));
  const faces = model.facesVertices.map((loop, face): FaceMesh => {
    const points: FacePointWeights[] = [];
    const flat: P2[] = [];
    loop.forEach((vertex, index) => {
      points.push(onVertex(vertex));
      flat.push([model.verticesCoords[vertex][0], model.verticesCoords[vertex][1]]);
      const next = loop[(index + 1) % loop.length];
      const edge = edgeAt.get(keyOf(vertex, next));
      if (edge === undefined) return;
      const between = model.edgesVertices[edge][0] === vertex ? curves[edge] : [...curves[edge]].reverse();
      for (const point of between) {
        points.push(facePointWeights(model, face, point, [vertex, next]));
        flat.push(point);
      }
    });
    return { points, flat, triangles: triangulateFace(flat.map((_, i) => i), flat) as FaceMesh["triangles"] };
  });
  const edges = model.edgesVertices.map(([a, b], edge): EdgeMesh => {
    const own = model.edgeFaces[edge] ?? [];
    return {
      edge,
      faces: own,
      points: [
        onVertex(a),
        ...(own.length > 0 ? curves[edge].map((point) => facePointWeights(model, own[0], point, [a, b])) : []),
        onVertex(b),
      ],
    };
  });
  const mesh = { faces, edges };
  meshes.set(model, mesh);
  return mesh;
}

const place = (positions: readonly V3[], { vertexIndices, weights }: FacePointWeights): V3 =>
  [0, 1, 2].map((axis) => vertexIndices.reduce((sum, vertex, i) =>
    sum + (weights[i] === 0 ? 0 : positions[vertex][axis] * weights[i]), 0)) as V3;

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const normalOf = (loop: readonly V3[]): V3 => {
  const sum: [number, number, number] = [0, 0, 0];
  for (let i = 1; i + 1 < loop.length; i += 1) {
    const [a, b] = [sub(loop[i], loop[0]), sub(loop[i + 1], loop[0])];
    sum[0] += a[1] * b[2] - a[2] * b[1];
    sum[1] += a[2] * b[0] - a[0] * b[2];
    sum[2] += a[0] * b[1] - a[1] * b[0];
  }
  const size = Math.hypot(...sum) || 1;
  return [sum[0] / size, sum[1] / size, sum[2] / size];
};

export function anglesAt(model: FoldModel, { step, ratio }: FoldMoment): number[] {
  const angles = model.edgesVertices.map(() => 0);
  model.keyframes.slice(0, step).forEach((keyframe, index) => {
    const share = index === step - 1 ? ratio : 1;
    for (const [edge, target] of Object.entries(keyframe.creaseAnglesDeg)) {
      angles[Number(edge)] += (target - angles[Number(edge)]) * share;
    }
  });
  return angles;
}

/** The package at a moment, in the scene, not stood on the ground: a panel that is held stays put. */
export function sceneAt(model: FoldModel, moment: FoldMoment, solve = solveFoldTimeline): V3[] {
  const keyframe = model.keyframes[moment.step - 1];
  const angle = keyframe ? keyframeExtent(keyframe) * moment.ratio : 0;
  return foldScenePositions(model, solve(model, moment.step, angle).positions, { grounded: false });
}

const rigidSceneAt = (model: FoldModel, moment: FoldMoment): V3[] => sceneAt(model, moment, solveRigidFoldTimeline);

/**
 * Whether plain hinges give the same shape as the iterative solver across this motion, which they
 * do for most cartons. They cost next to nothing, where the solver takes a tenth of a second a pose.
 */
function rigidlyKnown(model: FoldModel, from: FoldMoment, toStep: number): boolean {
  return Boolean(model.rigidTimeline) || [from, { step: toStep, ratio: 1 }].every((moment) => {
    const [solved, hinged] = [sceneAt(model, moment), rigidSceneAt(model, moment)];
    return solved.every((point, vertex) => Math.hypot(...sub(point, hinged[vertex])) < 0.02);
  });
}

/**
 * Which of two panels pressed flat together is nearer. The document's own layers decide; where it
 * has none, the folding does, since the panel that came down last came down on that side.
 */
function layerOrderFor(
  model: FoldModel,
  mesh: Mesh,
  moment: FoldMoment,
  positions: readonly V3[],
  faces: readonly SolidFace[],
): LayerOrder {
  const showsFront = faces.map((face) => Math.sign(projectedArea(face.loop)));
  const interior = new Set(model.interiorFaceIndices ?? []);
  const middle = positions.reduce<V3>((sum, point) => [
    sum[0] + point[0] / positions.length, sum[1] + point[1] / positions.length, sum[2] + point[2] / positions.length,
  ], [0, 0, 0]);
  const layers = model.facesVertices.map((loop, face) => {
    const authored = model.faceSurfaceLayers?.[face];
    if (typeof authored === "number" && Number.isFinite(authored)) return authored * showsFront[face];
    if (!interior.has(face)) return 0;
    const points = loop.map((vertex) => positions[vertex]);
    const normal = normalOf(points);
    const inward = Math.sign(dot(normal, sub(middle, points[0]))) || 1;
    return inward * showsFront[face];
  });
  let earlier: V3[][] | null = null;
  const history = (): V3[][] => {
    // Only a rigid timeline can be solved at any moment without playing up to it.
    earlier ??= !model.rigidTimeline ? [] : [
      ...(moment.step > 0 ? [0.97, 0.7].map((share) => sceneAt(model, { step: moment.step, ratio: moment.ratio * share })) : []),
      ...Array.from({ length: Math.max(0, moment.step - 1) }, (_, i) =>
        sceneAt(model, { step: moment.step - 1 - i, ratio: 0.9 })),
    ];
    return earlier;
  };
  const known = new Map<string, number>();

  const locate = (face: number, at: P2): FacePointWeights[] | null => {
    const loop = faces[face].loop;
    let best: { slack: number; weights: number[]; triangle: number[] } | null = null;
    for (const triangle of mesh.faces[face].triangles) {
      const [a, b, c] = triangle.map((index) => loop[index]);
      const area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
      if (Math.abs(area) < 1e-12) continue;
      const u = ((b[0] - at[0]) * (c[1] - at[1]) - (b[1] - at[1]) * (c[0] - at[0])) / area;
      const v = ((c[0] - at[0]) * (a[1] - at[1]) - (c[1] - at[1]) * (a[0] - at[0])) / area;
      const weights = [u, v, 1 - u - v];
      const slack = Math.min(...weights);
      if (!best || slack > best.slack) best = { slack, weights, triangle };
    }
    if (!best) return null;
    const { weights, triangle } = best;
    return triangle.map((index, i) => {
      const point = mesh.faces[face].points[index];
      return { ...point, weights: point.weights.map((w) => w * weights[i]) as [number, number, number] };
    });
  };

  return (a, b, at) => {
    if (layers[a] !== layers[b]) return layers[a] - layers[b];
    if (a === b) return 0;
    const key = a < b ? `${a}:${b}` : `${b}:${a}`;
    const sign = a < b ? 1 : -1;
    const settled = known.get(key);
    if (settled !== undefined) return settled * sign;
    let order = 0;
    const [low, high] = a < b ? [a, b] : [b, a];
    const point = locate(low, at);
    if (point) {
      for (const pose of history()) {
        const where = point.map((part) => place(pose, part))
          .reduce((sum, p) => [sum[0] + p[0], sum[1] + p[1], sum[2] + p[2]] as V3);
        const plane = model.facesVertices[high].map((vertex) => pose[vertex]);
        const height = dot(normalOf(plane), sub(where, plane[0]));
        if (Math.abs(height) > 2e-3) {
          order = Math.sign(height) * showsFront[high];
          break;
        }
      }
    }
    known.set(key, order);
    return order * sign;
  };
}

/** Solves p → (x, y) = m·(p, 1) through three points. */
function affineThrough(from: readonly P2[], to: readonly P2[]): Affine | null {
  const [[x0, y0], [x1, y1], [x2, y2]] = from;
  const area = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0);
  if (Math.abs(area) < 1e-14) return null;
  const row = (axis: 0 | 1): [number, number, number] => {
    const [v0, v1, v2] = to.map((point) => point[axis]);
    const a = ((v1 - v0) * (y2 - y0) - (v2 - v0) * (y1 - y0)) / area;
    const c = ((v2 - v0) * (x1 - x0) - (v1 - v0) * (x2 - x0)) / area;
    return [a, c, v0 - a * x0 - c * y0];
  };
  const [a, c, e] = row(0);
  const [b, d, f] = row(1);
  return [a, b, c, d, e, f];
}

/** Where a point of the sheet falls on the image: its unit square, y down. */
export function artworkPoint(placement: ArtworkPlacement, uv: readonly number[]): [number, number] {
  const scale = Math.max(0.0001, placement.scale);
  const matrix = new Matrix3().setUvTransform(
    -placement.x / scale, -placement.y / scale, 1 / scale, 1 / scale, (placement.rotation * Math.PI) / 180, 0.5, 0.5,
  ).elements;
  const [u, v] = uv;
  return [matrix[0] * u + matrix[3] * v + matrix[6], 1 - (matrix[1] * u + matrix[4] * v + matrix[7])];
}

function clipToBox(polygon: readonly P2[], minX: number, maxX: number, minY: number, maxY: number): P2[] {
  return [
    ([x]: P2) => x - minX, ([x]: P2) => maxX - x, ([, y]: P2) => y - minY, ([, y]: P2) => maxY - y,
  ].reduce<P2[]>((points, side) => clipBy(points, side), [...polygon]);
}

/** The image over one painted face. A perspective view bends it, so there it is laid in small tiles. */
export function artworkOver(
  model: FoldModel,
  face: number,
  positions: readonly V3[],
  camera: DrawingCamera,
  points: readonly P2[],
  placement: ArtworkPlacement,
): Array<{ matrix: Affine; clip: P2[] }> {
  const loop = model.facesVertices[face];
  if (loop.some((vertex) => (model.verticesUv[vertex]?.length ?? 0) < 2)) return [];
  // The widest triangle of the outline, to fit the panel's own plane to the image.
  let corners: number[] = [];
  let widest = 0;
  for (let j = 1; j + 1 < loop.length; j += 1) {
    for (let k = j + 1; k < loop.length; k += 1) {
      const [a, b, c] = [loop[0], loop[j], loop[k]].map((vertex) => model.verticesCoords[vertex]);
      const area = Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]));
      if (area > widest) [widest, corners] = [area, [loop[0], loop[j], loop[k]]];
    }
  }
  if (corners.length < 3) return [];
  const seen = corners.map((vertex) => project(camera, positions[vertex]));
  const near = corners.map((vertex) => nearness(camera, positions[vertex]));
  const image = corners.map((vertex) => artworkPoint(placement, model.verticesUv[vertex]));
  const screen = seen.map(([x, y]): P2 => [x, y]);

  if (Math.max(...near) / Math.min(...near) < 1.0005) {
    const matrix = affineThrough(image, screen);
    return matrix ? [{ matrix, clip: [...points] }] : [];
  }
  // image × nearness, and nearness itself, are both linear across the drawing.
  const top = affineThrough(screen, image.map(([x, y], i): P2 => [x * near[i], y * near[i]]));
  const bottom = affineThrough(screen, near.map((value): P2 => [value, 0]));
  if (!top || !bottom) return [];
  const imageAt = ([x, y]: P2): P2 => {
    const w = bottom[0] * x + bottom[2] * y + bottom[4];
    return [(top[0] * x + top[2] * y + top[4]) / w, (top[1] * x + top[3] * y + top[5]) / w];
  };
  const xs = points.map(([x]) => x);
  const ys = points.map(([, y]) => y);
  const [minX, maxX, minY, maxY] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const count = Math.max(2, Math.min(10, Math.ceil(Math.sqrt((Math.max(...near) / Math.min(...near) - 1) * 160))));
  const [w, h] = [(maxX - minX) / count, (maxY - minY) / count];
  // Two triangles to a cell: neighbours agree along the side they share, so the print stays unbroken.
  return Array.from({ length: count * count * 2 }, (_, index) => {
    const cell = index >> 1;
    const upper = index % 2 === 1;
    const x = minX + (cell % count) * w;
    const y = minY + Math.floor(cell / count) * h;
    const corners: P2[] = upper ? [[x + w, y + h], [x, y + h], [x + w, y]] : [[x, y], [x + w, y], [x, y + h]];
    const matrix = affineThrough(corners.map(imageAt), corners);
    // A sliver of overlap keeps the paper from showing between tiles.
    const [px, py] = [w * 0.03, h * 0.03];
    const clip = clipToBox(points, x - px, x + w + px, y - py, y + h + py);
    const beyond = ([cx, cy]: P2): number => ((cx - x) / w + (cy - y) / h - 1) * (upper ? 1 : -1) + 0.03;
    const half = clipBy(clip, beyond);
    return matrix && half.length > 2 ? { matrix, clip: half } : null;
  }).filter((tile) => tile !== null);
}

/** Draws a smooth curve through a path known at only a few points. */
function filled(path: readonly P2[]): P2[] {
  if (path.length >= 12) return [...path];
  const at = (index: number): P2 => {
    if (index >= 0 && index < path.length) return path[index];
    // Past either end, carry the bend on as it was.
    const [a, b, c] = index < 0 ? [path[0], path[1], path[2]] : [path.at(-1)!, path.at(-2)!, path.at(-3)!];
    return [3 * a[0] - 3 * b[0] + c[0], 3 * a[1] - 3 * b[1] + c[1]];
  };
  const parts = Math.ceil(18 / (path.length - 1));
  return Array.from({ length: (path.length - 1) * parts + 1 }, (_, i): P2 => {
    const index = Math.min(path.length - 2, Math.floor(i / parts));
    const t = i / parts - index;
    const [p, q, r, u] = [at(index - 1), at(index), at(index + 1), at(index + 2)];
    const value = (axis: 0 | 1): number => 0.5 * (2 * q[axis] + (r[axis] - p[axis]) * t
      + (2 * p[axis] - 5 * q[axis] + 4 * r[axis] - u[axis]) * t * t
      + (3 * q[axis] - p[axis] - 3 * r[axis] + u[axis]) * t * t * t);
    return [value(0), value(1)];
  });
}

/** Rounds off the corners where one step's motion gives way to the next. */
function eased(path: readonly P2[]): P2[] {
  let points = [...path];
  for (let pass = 0; pass < 6; pass += 1) {
    points = points.map((point, i) => i === 0 || i === points.length - 1 ? point : [
      (points[i - 1][0] + point[0] * 2 + points[i + 1][0]) / 4, (points[i - 1][1] + point[1] * 2 + points[i + 1][1]) / 4,
    ]);
  }
  return points;
}

/** Paths of the panels that move between a moment and the end of a step. */
export function motionPaths(
  model: FoldModel,
  from: FoldMoment,
  toStep: number,
  camera: DrawingCamera,
  start: V3[] = sceneAt(model, from),
  visible?: ReadonlySet<number>,
): P2[][] {
  const steps = Array.from({ length: Math.max(0, toStep - from.step + 1) }, (_, i) => from.step + i)
    .filter((step) => step > 0);
  const quick = rigidlyKnown(model, from, toStep);
  const samples = Math.max(2, quick ? Math.ceil(24 / Math.max(1, steps.length)) : 0);
  const moments = steps.flatMap((step) => {
    const begin = step === from.step ? from.ratio : 0;
    return begin > 0.999 ? [] : Array.from({ length: samples }, (_, i): FoldMoment =>
      ({ step, ratio: begin + ((1 - begin) * (i + 1)) / samples }));
  });
  if (moments.length === 0) return [];
  const poses = [start, ...moments.map((moment) => (quick ? rigidSceneAt : sceneAt)(model, moment))];
  const size = Math.max(...[0, 1, 2].map((axis) =>
    Math.max(...start.map((p) => p[axis])) - Math.min(...start.map((p) => p[axis]))));

  // Panels joined by creases that hold still travel as one.
  const before = anglesAt(model, from);
  const bends = model.edgesVertices.map(() => false);
  for (const moment of moments) {
    anglesAt(model, moment).forEach((angle, edge) => { if (Math.abs(angle - before[edge]) > 0.5) bends[edge] = true; });
  }
  const group = model.facesVertices.map((_, face) => face);
  const root = (face: number): number => (group[face] === face ? face : (group[face] = root(group[face])));
  model.edgeFaces.forEach((pair, edge) => { if (pair.length === 2 && !bends[edge]) group[root(pair[0])] = root(pair[1]); });

  const candidates = [...new Set(group.map((_, face) => root(face)))].flatMap((id) => {
    const members = group.flatMap((_, face) => (root(face) === id ? [face] : []));
    if (visible && !members.some((face) => visible.has(face))) return [];
    // Follow the outermost part of the largest panel, a little in from its edge.
    const areaOf = (face: number): number =>
      Math.abs(projectedArea(model.facesVertices[face].map((v) => model.verticesCoords[v] as unknown as P2)));
    const face = members.reduce((a, b) => (areaOf(a) >= areaOf(b) ? a : b));
    const loop = model.facesVertices[face];
    const travel = (vertex: number): number => {
      let sum = 0;
      for (let i = 1; i < poses.length; i += 1) sum += Math.hypot(...sub(poses[i][vertex], poses[i - 1][vertex]));
      return sum;
    };
    const travels = loop.map(travel);
    const far = Math.max(...travels);
    if (far < size * 0.04) return [];
    const outer = loop.filter((_, i) => travels[i] > far * 0.9);
    const mean = (vertices: readonly number[], pose: readonly V3[]): V3 =>
      [0, 1, 2].map((axis) => vertices.reduce((sum, v) => sum + pose[v][axis], 0) / vertices.length) as V3;
    const path = poses.map((pose): P2 => {
      const [edge, middle] = [mean(outer, pose), mean(loop, pose)];
      const [x, y] = project(camera, [0, 1, 2].map((axis) => edge[axis] * 0.75 + middle[axis] * 0.25) as V3);
      return [x, y];
    });
    let length = 0;
    for (let i = 1; i < path.length; i += 1) length += Math.hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1]);
    return [{ id, path: eased(filled(path)), length, weight: length * Math.sqrt(areaOf(face)) }];
  }).sort((a, b) => b.weight - a.weight);

  const longest = Math.max(0, ...candidates.map(({ length }) => length));
  const neighbours = (a: number, b: number): boolean => model.edgeFaces.some((pair) =>
    pair.length === 2 && [root(pair[0]), root(pair[1])].includes(a) && [root(pair[0]), root(pair[1])].includes(b));
  const chosen: typeof candidates = [];
  for (const candidate of candidates) {
    if (chosen.length >= MAX_ARROWS) break;
    // Panels hinged to one already followed are carried along with it.
    if (candidate.length < Math.max(size * 0.08, longest * 0.35) || chosen.some(({ id }) => neighbours(id, candidate.id))) continue;
    chosen.push(candidate);
  }
  return chosen.map(({ path }) => path);
}

export function drawFold(options: FoldDrawingOptions): FoldDrawing {
  const { model, moment, camera } = options;
  const mesh = meshOf(model);
  const positions = options.positions ?? sceneAt(model, moment);
  const solids: SolidFace[] = mesh.faces.map((face) => ({
    loop: face.points.map((point) => project(camera, place(positions, point))),
    triangles: face.triangles,
  }));
  const extent = Math.max(...[0, 1].map((axis) => {
    const values = solids.flatMap((face) => face.loop.map((point) => point[axis]));
    return Math.max(...values) - Math.min(...values);
  }));
  const eps = extent * 3e-4;
  const layerOrder = layerOrderFor(model, mesh, moment, positions, solids);
  const angles = anglesAt(model, moment);
  const showing = solids.map((face) => Math.sign(projectedArea(face.loop)));

  /** Whether one of the two panels at a crease goes under something there, as a tongue in its slot does. */
  const dives = (pair: readonly number[], points: readonly FacePointWeights[]): boolean => {
    if (pair.length !== 2 || moment.step === 0) return false;
    const [from, to] = [points[0], points[points.length - 1]].map((point) => project(camera, place(positions, point)));
    const beside = pair.map((face): SolidEdge => {
      const middle = solids[face].loop.reduce<P3>((sum, p) => [sum[0] + p[0], sum[1] + p[1], sum[2] + p[2]], [0, 0, 0])
        .map((value) => value / solids[face].loop.length);
      const reach = Math.hypot(middle[0] - (from[0] + to[0]) / 2, middle[1] - (from[1] + to[1]) / 2);
      const inset = (t: number): P3 => [0, 1, 2].map((axis) => {
        const at = from[axis] + (to[axis] - from[axis]) * t;
        return at + (middle[axis] - at) * Math.min(0.5, (eps * 6) / Math.max(reach, eps));
      }) as unknown as P3;
      return { faces: [face], points: [inset(0.4), inset(0.6)] };
    });
    const [a, b] = visibleEdges(solids, beside, layerOrder, eps).map((runs) => runs.length > 0);
    return a !== b;
  };

  const edges = mesh.edges.flatMap(({ edge, points, faces }): Array<SolidEdge & { kind: LineKind }> => {
    const pair = faces.length > 1;
    const bent = Math.abs(angles[edge]) > 1;
    // A soft bend has no score line; until it bends there is nothing there to draw.
    if (pair && !bent && model.edgesAssignment[edge] === "F" && !dives(faces, points)) return [];
    const kind: LineKind = !pair || (bent && showing[faces[0]] !== showing[faces[1]]) || dives(faces, points)
      ? "outline" : bent ? "fold" : "score";
    return [{ kind, faces, points: points.map((point) => project(camera, place(positions, point))) }];
  });
  // A panel that bows turns away from the viewer partway across: its horizon is an outline too.
  mesh.faces.forEach(({ triangles }, face) => {
    const loop = solids[face].loop;
    const facing = triangles.map((triangle) => Math.sign(projectedArea(triangle.map((i) => loop[i]))));
    if (new Set(facing).size < 2) return;
    const sides = new Map<string, number>();
    triangles.forEach((triangle, index) => triangle.forEach((from, i) => {
      const to = triangle[(i + 1) % 3];
      const key = from < to ? `${from}:${to}` : `${to}:${from}`;
      const other = sides.get(key);
      if (other === undefined) sides.set(key, index);
      else if (facing[other] !== facing[index]) edges.push({ kind: "outline", faces: [face], points: [loop[from], loop[to]] });
    }));
  });

  const order: LineKind[] = ["outline", "fold", "score"];
  edges.sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind));
  const runs = visibleEdges(solids, edges, layerOrder, eps)
    .flatMap((lines, index) => lines.map((points) => ({ kind: edges[index].kind, points })))
    .filter(({ points }) => lengthOf(points) > eps * 3);

  const glue = new Set(options.glueFaces ?? []);
  const artwork = options.artwork;
  const faces = paintOrder(solids, layerOrder, eps).map(({ face, loop }) => {
    const side = showing[face] >= 0 ? "front" as const : "back" as const;
    const points = loop.map(([x, y]): P2 => [x, y]);
    // A tab on the inside takes glue on its printed side; one wrapped outside, on its reverse.
    const glued = (model.faceSurfaceLayers?.[face] ?? -1) > 0 ? "back" : "front";
    return {
      face,
      side,
      points,
      glue: glue.has(face) && side === glued,
      artwork: artwork?.[side] ? artworkOver(model, face, positions, camera, points, artwork.placement) : [],
    };
  });

  const lines = joinRuns(withoutRepeats(runs, eps), eps).map(({ kind, points }) =>
    ({ kind, points: points.map(([x, y]): P2 => [x, y]) }));
  const arrows = options.arrowsTo === undefined ? [] : motionPaths(
    model, moment, options.arrowsTo, camera, positions, new Set(faces.map(({ face }) => face)));
  const all = [...faces.flatMap((face) => face.points), ...lines.flatMap((line) => line.points), ...arrows.flat()];
  return {
    faces,
    lines,
    arrows,
    bounds: boundsOf(all),
    focus: options.arrowsTo === undefined ? null : focusOf(model, moment, options.arrowsTo, camera, positions),
  };
}

/** The bounds of every panel that moves from a moment to the end of a step, where it is and where it goes. */
function focusOf(
  model: FoldModel,
  from: FoldMoment,
  toStep: number,
  camera: DrawingCamera,
  start: readonly V3[],
): Bounds | null {
  const poses = [start];
  for (let step = Math.max(1, from.step); step <= toStep; step += 1) poses.push(sceneAt(model, { step, ratio: 1 }));
  const size = Math.max(...start.flatMap((point) => sub(point, start[0]).map(Math.abs)));
  const moves = (vertex: number): boolean =>
    poses.some((pose) => Math.hypot(...sub(pose[vertex], start[vertex])) > size * 0.02);
  const points = model.facesVertices.filter((loop) => loop.some(moves)).flatMap((loop) =>
    loop.flatMap((vertex) => poses.map((pose): P2 => {
      const [x, y] = project(camera, pose[vertex]);
      return [x, y];
    })));
  return points.length > 0 ? boundsOf(points) : null;
}

const lengthOf = (points: readonly P3[]): number =>
  points.slice(1).reduce((sum, p, i) => sum + Math.hypot(p[0] - points[i][0], p[1] - points[i][1]), 0);

/** Joins lines of one kind end to end, so an outline is one path to pick up in a drawing program. */
function joinRuns<T extends { kind: LineKind; points: P3[] }>(runs: readonly T[], eps: number): T[] {
  const meets = (a: P3, b: P3): boolean => Math.hypot(a[0] - b[0], a[1] - b[1]) < eps * 2;
  const left = [...runs];
  const joined: T[] = [];
  while (left.length > 0) {
    const first = left.shift()!;
    let points = [...first.points];
    for (let index = 0; index < left.length;) {
      const { kind, points: next } = left[index];
      const [head, tail] = [points[0], points[points.length - 1]];
      const [start, end] = [next[0], next[next.length - 1]];
      if (kind !== first.kind || (points.length > 2 && meets(head, tail))) { index += 1; continue; }
      if (meets(tail, start)) points = [...points, ...next.slice(1)];
      else if (meets(tail, end)) points = [...points, ...next.slice(0, -1).reverse()];
      else if (meets(head, end)) points = [...next.slice(0, -1), ...points];
      else if (meets(head, start)) points = [...next.slice(1).reverse(), ...points];
      else { index += 1; continue; }
      left.splice(index, 1);
      index = 0;
    }
    joined.push({ ...first, points });
  }
  return joined;
}
