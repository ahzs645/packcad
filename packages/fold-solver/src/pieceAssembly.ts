import type { FaceMount, FoldModel, PieceConnection } from "@packcad/format";
import { Matrix4, Quaternion, Vector2, Vector3 } from "three";
import type { Vec3 } from "./foldSolver";

/** Lift a printed registration mark and its oriented tangent into a folded panel. */
export function foldedMount(model: FoldModel, mount: FaceMount, positions: Vec3[], opposed = false) {
  const loop = model.facesVertices[model.facesIDs.indexOf(mount.faceID)];
  const [a, b] = loop;
  const flatA = new Vector2().fromArray(model.verticesCoords[a]);
  const flatU = new Vector2().fromArray(model.verticesCoords[b]).sub(flatA).normalize();
  const c = loop.find((vertex) =>
    Math.abs(flatU.cross(new Vector2().fromArray(model.verticesCoords[vertex]).sub(flatA))) > 1e-8);
  if (c === undefined) throw new Error("A connection needs a panel with positive area.");
  const start = new Vector3().fromArray(positions[a]);
  const u = new Vector3().fromArray(positions[b]).sub(start).normalize();
  const normal = u.clone().cross(new Vector3().fromArray(positions[c]).sub(start)).normalize();
  if (flatU.cross(new Vector2().fromArray(model.verticesCoords[c]).sub(flatA)) < 0) normal.negate();
  const v = normal.clone().cross(u);
  const offset = new Vector2().fromArray(mount.point).sub(flatA);
  const origin = start.addScaledVector(u, flatU.dot(offset)).addScaledVector(v, flatU.cross(offset));
  const heading = mount.heading * Math.PI / 180 - Math.atan2(flatU.y, flatU.x);
  const x = u.multiplyScalar(Math.cos(heading)).addScaledVector(v, Math.sin(heading));
  if (opposed) normal.negate();
  const orientation = new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(x, normal.clone().cross(x), normal));
  return { origin, orientation };
}

/** The last leg presses a fully oriented part onto its glue mount. */
function approachPose(from: Vector3, to: ReturnType<typeof foldedMount>, path: PieceConnection["approach"], t: number) {
  if (!path?.length || t === 1) return { point: from.clone().lerp(to.origin, t), turn: t };
  const points = [from, ...path.map((p) => new Vector3(...p).applyQuaternion(to.orientation).add(to.origin)), to.origin];
  const lengths = points.slice(1).map((p, i) => p.distanceTo(points[i]));
  const total = lengths.reduce((sum, length) => sum + length, 0);
  const travel = t * total;
  // Orient while lifting clear, then carry the aligned part along the approach.
  const turn = Math.min(1, travel / (lengths.find((length) => length > 0) ?? 1));
  let remaining = travel;
  for (const [i, length] of lengths.entries()) {
    if (length && remaining <= length) return { point: points[i].clone().lerp(points[i + 1], remaining / length), turn };
    remaining -= length;
  }
  return { point: to.origin, turn: 1 };
}

/** Fold each cutout in place first, then seat its mount against the current
 * pose of its parent. A previously attached child follows all later folds. */
export function connectFoldedPieces(model: FoldModel, positions: Vec3[], stepIndex: number, ratio: number): void {
  const assembly = model.assembly;
  if (!assembly || stepIndex <= 0) return;
  const { pieces } = assembly;
  const progress = new Map<string, number>();
  model.keyframes.slice(0, stepIndex).forEach((step, index) => {
    for (const id of step.connectionIDs ?? []) {
      if (!progress.has(id)) progress.set(id, index === stepIndex - 1 ? ratio : 1);
    }
  });
  const joins = new Map(assembly.connections.map((join) => [join.movingPiece, join]));
  const placed = new Set<number>();
  function place(piece: number): void {
    if (placed.has(piece)) return;
    placed.add(piece);
    const join = joins.get(piece);
    if (!join) return;
    const t = progress.get(join.id);
    if (!t) return;
    place(join.targetPiece);
    const from = foldedMount(model, join.moving, positions);
    const to = foldedMount(model, join.target, positions, join.opposed);
    const { point, turn } = approachPose(from.origin, to, join.approach, t);
    const rotation = new Quaternion().slerp(to.orientation.multiply(from.orientation.invert()), turn);
    for (const vertex of pieces[piece].vertices) {
      new Vector3().fromArray(positions[vertex]).sub(from.origin).applyQuaternion(rotation)
        .add(point).toArray(positions[vertex]);
    }
  }
  pieces.forEach((_, index) => place(index));
}
