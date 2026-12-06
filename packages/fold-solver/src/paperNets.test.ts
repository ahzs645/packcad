import {
  advanceFoldingPlayer,
  createFoldingPlayer,
  measureCreaseAnglesDegrees,
  solveFoldTimeline,
  type Vec3,
} from "./index";
import { Vector3 } from "three";
import { describe, expect, it } from "vitest";
import nets from "./fixtures/paperNets.json";
import { createPaperNetProject } from "./paperNets";

const tolerance = 1e-5;

function distance(a: Vec3, b: Vec3): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

function normal([a, b, c]: Vector3[]): Vector3 {
  return b.clone().sub(a).cross(c.clone().sub(a)).normalize();
}

function intervalsOverlap(a: number[], b: number[]): boolean {
  return Math.min(Math.max(...a), Math.max(...b)) - Math.max(Math.min(...a), Math.min(...b)) > tolerance;
}

function planeSection(points: Vector3[], heights: number[], direction: Vector3): number[] {
  if (Math.min(...heights) >= -tolerance || Math.max(...heights) <= tolerance) return [];
  return points.flatMap((point, i) => {
    const next = (i + 1) % points.length;
    const a = heights[i];
    const b = heights[next];
    if (Math.abs(a) <= tolerance) return [point.dot(direction)];
    return a * b < 0 ? [point.clone().lerp(points[next], a / (a - b)).dot(direction)] : [];
  });
}

// Strict face-interior intersections allow the intended shared hinges and
// touching cut boundaries. These models have planar convex panels.
function interiorsIntersect(a: Vector3[], b: Vector3[]): boolean {
  const normalA = normal(a);
  const normalB = normal(b);
  const line = normalA.clone().cross(normalB);
  const aToB = a.map((point) => point.clone().sub(b[0]).dot(normalB));
  const bToA = b.map((point) => point.clone().sub(a[0]).dot(normalA));
  if (line.lengthSq() > 1e-16) {
    line.normalize();
    const intervalA = planeSection(a, aToB, line);
    const intervalB = planeSection(b, bToA, line);
    return intervalA.length > 0 && intervalB.length > 0 && intervalsOverlap(intervalA, intervalB);
  }
  if (aToB.some((height) => Math.abs(height) > tolerance)) return false;
  return [a, b].every((face) => face.every((point, i) => {
    const axis = face[(i + 1) % face.length].clone().sub(point).cross(normalA).normalize();
    return intervalsOverlap(a.map((p) => p.dot(axis)), b.map((p) => p.dot(axis)));
  }));
}

describe("paper and tray sample assembly", () => {
  it.each(nets)("$name folds rigidly and closes the intended cut seams", ({ id, faces, targetVertices }) => {
    const project = createPaperNetProject(id);
    const model = project.foldModel!;
    const target = project.foldingSteps[1].angle;
    const flat = solveFoldTimeline(model, 0, 0).positions;
    let solved = solveFoldTimeline(model, 1, target);

    expect(model.facesVertices).toEqual(faces);
    expect(model.edgeFaces.filter((pair) => pair.length === 2)).toHaveLength(faces.length - 1);
    expect(Object.keys(solved.creaseAnglesDeg)).toHaveLength(faces.length - 1);
    expect(solved.method).toBe("rigid-tree");
    expect(solved.positions.flat().every(Number.isFinite)).toBe(true);
    const measured = measureCreaseAnglesDegrees(model, solved.positions);
    for (const [edge, angle] of Object.entries(solved.creaseAnglesDeg)) {
      expect(measured[Number(edge)]).toBeCloseTo(angle, 5);
    }

    // Every occurrence of a vertex on the target solid should meet in 3D.
    // Distinct target vertices must stay separate so a collapsed net cannot pass.
    const unique = new Map<number, Vec3>();
    targetVertices.forEach((vertex, i) => {
      const position = solved.positions[i];
      const match = unique.get(vertex);
      if (match) expect(distance(match, position)).toBeLessThan(tolerance);
      else unique.set(vertex, position);
    });
    expect(unique.size).toBeLessThan(model.verticesCoords.length);
    const distinct = [...unique.values()];
    distinct.forEach((point, i) => {
      for (const other of distinct.slice(i + 1)) expect(distance(point, other)).toBeGreaterThan(1);
    });

    // Check actual panel motion, including diagonals, and sampled collisions.
    for (let step = 0; step <= 20; step += 1) {
      solved = solveFoldTimeline(model, 1, target * step / 20);
      const panels = model.facesVertices.map((face) => face.map((i) => new Vector3(...solved.positions[i])));
      model.facesVertices.forEach((face, faceIndex) => {
        face.forEach((a, i) => {
          for (const b of face.slice(i + 1)) {
            expect(distance(solved.positions[a], solved.positions[b])).toBeCloseTo(distance(flat[a], flat[b]), 5);
          }
        });
        for (let j = faceIndex + 1; j < panels.length; j += 1) {
          expect(interiorsIntersect(panels[faceIndex], panels[j]),
            `panels ${faceIndex} and ${j} at ${step * 5}%`).toBe(false);
        }
      });
    }

    let player = createFoldingPlayer(project, { playing: true });
    for (let frame = 0; frame < 32 && !player.finished; frame += 1) {
      player = advanceFoldingPlayer(project, player, 240);
    }
    expect(player.finished).toBe(true);
    expect(player.positions).toEqual(solved.positions);
  });
});

describe("glue-stick assembly", () => {
  it.each(nets)("$name has one usable, folding tab per closing seam", (net) => {
    const project = createPaperNetProject(`${net.id}-glue`);
    const model = project.foldModel!;
    const bodyCount = net.faces.length;
    const tabs = net.glueTabs;
    expect(model.keyframes).toHaveLength(3);
    expect(model.keyframes[2].glueFaceIndices).toEqual(tabs.map((_, i) => bodyCount + i));
    const key = ([a, b]: number[]) => [net.targetVertices[a], net.targetVertices[b]].sort((x, y) => x - y).join(":");
    const counts = new Map<string, number>();
    const source = createPaperNetProject(net.id).foldModel!;
    source.edgesVertices.forEach((pair, i) => {
      if (source.edgeFaces[i].length === 1) counts.set(key(pair), (counts.get(key(pair)) ?? 0) + 1);
    });
    expect(tabs.map((tab) => key(tab.edge)).sort()).toEqual(
      [...counts].filter(([, count]) => count === 2).map(([edge]) => edge).sort(),
    );
    const receivers = tabs.map(({ mate: [a, b] }) => net.faces.findIndex((face) =>
      face.some((v, i) => v === a && face[(i + 1) % face.length] === b)));
    for (const stage of [1, 2, 3]) {
      for (let k = 0; k <= 20; k += 1) {
        const solved = solveFoldTimeline(model, stage, project.foldingSteps[stage].angle * k / 20);
        const panels = model.facesVertices.map((face) => face.map((i) => new Vector3(...solved.positions[i])));
        // Interior contact is intentional only between a tab and its assigned
        // receiving panel at closure. Boundary contact is allowed throughout.
        for (let t = 0; t < tabs.length; t += 1) {
          const tab = panels[bodyCount + t];
          for (let j = 0; j < bodyCount + t; j += 1) {
            if (stage === 3 && k === 20 && receivers[t] === j) continue;
            expect(interiorsIntersect(panels[j], tab),
              `tab ${t + 1}, panel ${j}, stage ${stage} at ${k * 5}%`).toBe(false);
          }
          if (stage !== 3 || k !== 20) continue;
          expect(key(tabs[t].edge)).toBe(key(tabs[t].mate));
          expect(tabs[t].depth).toBeGreaterThanOrEqual(7);
          const receiver = panels[receivers[t]];
          const n = normal(receiver);
          for (const v of tab) {
            expect(Math.abs(v.clone().sub(receiver[0]).dot(n))).toBeLessThan(tolerance);
            receiver.forEach((a, i) => {
              const side = receiver[(i + 1) % receiver.length].clone().sub(a).cross(v.clone().sub(a)).dot(n);
              expect(side).toBeGreaterThanOrEqual(-tolerance);
            });
          }
        }
      }
    }
  });
});
