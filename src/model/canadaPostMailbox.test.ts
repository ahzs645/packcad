import { describe, expect, it } from "vitest";
import { Vector3 } from "three";
import { solveFoldTimeline } from "@packcad/fold-solver";
import { foldScenePositions, foldSceneFrame, type V3 } from "../render/foldSceneBuilder";
import { createPackCadSampleProject } from "./sampleLibrary";

const project = createPackCadSampleProject("canada-post-mailbox");
const model = project.foldModel!;
const last = project.foldingSteps.length - 1;
const pose = (step: number, ratio = 1): V3[] =>
  solveFoldTimeline(model, step, project.foldingSteps[step].angle * ratio).positions;
const distance = (a: V3, b: V3): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** The eight corners stored in the SketchUp file, in inches: x across, y back, z up. */
const solid: V3[] = [
  [0, 0, 0], [23.622047, 0, 0], [23.622047, 21.338583, 0], [0, 21.338583, 0],
  [0, 0, 57.480315], [23.622047, 0, 57.480315], [23.622047, 21.338583, 49.656168], [0, 21.338583, 49.656168],
];

const names = [
  "front", "left", "right", "back", "side tab", "roof", "rear tab", "left tab", "right tab",
  "left flap", "right flap", "notched floor", "locking floor", "tongue",
];
const inches = (point: V3): V3 => point.map((v) => (v * 25.4) / 13) as V3;

/** Folded millimetres with the SketchUp file's axes: x across, y back, z up. */
const finished = ((): V3[] => {
  const scale = foldSceneFrame(model).scale;
  const scene = foldScenePositions(model, pose(last)).map((p) => p.map((v) => v / scale) as V3);
  const front = model.facesVertices[0].map((v) => scene[v]);
  const left = Math.min(...front.map((p) => p[0]));
  return scene.map(([x, y, z]) => [x - left, front[0][2] - z, y]);
})();

const panelsAt = (corner: V3): string[] => names.filter((_, face) =>
  model.facesVertices[face].some((v) => distance(finished[v], inches(corner)) < 1e-3));

const crossings = (loop: Vector3[], normal: Vector3, at: Vector3, along: Vector3): number[] =>
  loop.flatMap((a, i) => {
    const b = loop[(i + 1) % loop.length];
    const [da, db] = [a, b].map((p) => p.clone().sub(at).dot(normal));
    return (da > 0) === (db > 0) ? [] : [a.clone().lerp(b, da / (da - db)).dot(along)];
  }).sort((a, b) => a - b);

/** How far the shallower of two panels reaches past the other, where they cross; 0 when clear. */
function crossingDepth(a: Vector3[], b: Vector3[]): number {
  const normal = (loop: Vector3[]): Vector3 => loop.reduce((sum, p, i) =>
    sum.add(p.clone().sub(loop[0]).cross(loop[(i + 1) % loop.length].clone().sub(loop[0]))), new Vector3()).normalize();
  const [na, nb] = [normal(a), normal(b)];
  const along = na.clone().cross(nb);
  if (along.length() < 1e-3) return 0;
  along.normalize();
  const [ca, cb] = [crossings(a, nb, b[0], along), crossings(b, na, a[0], along)];
  let shared = 0;
  for (let i = 0; i + 1 < ca.length; i += 2) {
    for (let j = 0; j + 1 < cb.length; j += 2) {
      shared = Math.max(shared, Math.min(ca[i + 1], cb[j + 1]) - Math.max(ca[i], cb[j]));
    }
  }
  if (shared < 0.01) return 0;
  const past = (loop: Vector3[], n: Vector3, at: Vector3): number => {
    const heights = loop.map((p) => p.clone().sub(at).dot(n));
    return Math.min(Math.max(...heights), -Math.min(...heights));
  };
  return Math.min(past(a, nb, b[0]), past(b, na, a[0]));
}

describe("Canada Post mailbox", () => {
  it("folds into the SketchUp solid, standing upright, with every wall and roof seam closed", () => {
    expect(solid.map(panelsAt).map((panels) => panels.filter((name) => !/tab|flap|floor/.test(name)))).toEqual([
      ["front", "left"], ["front", "right"], ["right", "back"], ["left", "back"],
      ["front", "left", "roof"], ["front", "right", "roof"], ["right", "back", "roof"], ["left", "back", "roof"],
    ]);
  });

  it("closes the floor flat, with the tongue past the notch and under the notched flap", () => {
    const floor = ["left flap", "right flap", "notched floor", "locking floor", "tongue"];
    for (const name of floor) {
      for (const v of model.facesVertices[names.indexOf(name)]) expect(finished[v][2]).toBeCloseTo(0, 6);
    }
    const depth = (name: string): number[] => model.facesVertices[names.indexOf(name)].map((v) => finished[v][1]);
    // From the front: the notch's edge, then the tongue's root just short of it, then its tip.
    const notch = [...new Set(depth("notched floor").map((y) => Number(y.toFixed(3))))].sort((a, b) => a - b)[1];
    expect(Math.max(...depth("tongue"))).toBeLessThan(notch);
    expect(Math.max(...depth("tongue"))).toBeGreaterThan(notch - 1.5);
    expect(notch - Math.min(...depth("tongue"))).toBeGreaterThan(6);
  });

  it("keeps every panel rigid all the way through", () => {
    for (let step = 1; step <= last; step += 1) {
      const middle = pose(step, 0.5);
      for (const [a, b] of model.edgesVertices) {
        const [ax, ay] = model.verticesCoords[a];
        const [bx, by] = model.verticesCoords[b];
        expect(distance(middle[a], middle[b])).toBeCloseTo(Math.hypot(ax - bx, ay - by), 6);
      }
    }
  });

  it("never passes one panel through another", () => {
    for (let step = 1; step <= last; step += 1) {
      for (let k = 0; k <= 20; k += 1) {
        const positions = pose(step, k / 20).map((p) => new Vector3(...p));
        const panels = model.facesVertices.map((loop) => loop.map((v) => positions[v]));
        for (let a = 0; a < panels.length; a += 1) {
          for (let b = a + 1; b < panels.length; b += 1) {
            // The tongue goes through the notched floor on purpose; the next test follows it.
            if (names[a] === "notched floor" && names[b] === "tongue") continue;
            expect(crossingDepth(panels[a], panels[b]), `${project.foldingSteps[step].label} ${k * 5}%: ${names[a]} × ${names[b]}`)
              .toBeLessThan(0.05);
          }
        }
      }
    }
  });

  it("passes the tongue through the notch, with no more than the card's own give at the lip", () => {
    const step = project.foldingSteps.findIndex(({ label }) => label === "Push the tongue through the notch");
    const floor = model.facesVertices[names.indexOf("notched floor")];
    const tongue = model.facesVertices[names.indexOf("tongue")];
    const levels = [...new Set(floor.map((v) => model.verticesCoords[v][1]))].sort((a, b) => a - b);
    const lip = floor.find((v) => model.verticesCoords[v][1] === levels[1])!;
    const hinge = floor.find((v) => model.verticesCoords[v][1] === levels[2])!;
    let through = 0;
    for (let k = 0; k <= 40; k += 1) {
      const at = pose(step, k / 40).map((p) => new Vector3(...p));
      // The notched floor is shut by now, flat in the plane its hinge and lip share.
      const inward = at[lip].clone().sub(at[hinge]);
      inward.x = 0;
      const plane = new Vector3(1, 0, 0).cross(inward).normalize();
      const heights = tongue.map((v) => at[v].clone().sub(at[hinge]).dot(plane));
      const outside = Math.min(Math.max(...heights), -Math.min(...heights));
      if (outside <= 0) continue;
      through += 1;
      const cross = tongue.flatMap((v, i) => {
        const [ha, hb] = [heights[i], heights[(i + 1) % tongue.length]];
        return (ha > 0) === (hb > 0) ? []
          : [at[v].clone().lerp(at[tongue[(i + 1) % tongue.length]], ha / (ha - hb))];
      });
      const past = Math.max(...cross.map((p) => at[lip].clone().sub(p).dot(inward.clone().normalize())));
      expect(Math.min(past, outside), `${k * 2.5}%`).toBeLessThan(0.9);
    }
    expect(through).toBeGreaterThan(10);
  });
});
