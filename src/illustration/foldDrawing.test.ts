import { PerspectiveCamera, Raycaster, DoubleSide, BufferGeometry, Float32BufferAttribute, Mesh, MeshBasicMaterial, Vector3 } from "three";
import { describe, expect, it } from "vitest";
import { triangulateFace } from "@atelier/geometry";
import { createPackCadSampleProject } from "../model/sampleLibrary";
import { cameraFromAngles, cameraFromViewport, anglesFromDirection, project } from "./camera";
import { artworkPoint, drawFold, sceneAt, type FoldDrawing } from "./foldDrawing";
import type { P2 } from "./hiddenLine";

const mailbox = createPackCadSampleProject("canada-post-mailbox");
const model = mailbox.foldModel!;
const last = { step: model.keyframes.length, ratio: 1 };

const inside = (loop: readonly P2[], [x, y]: P2): boolean => loop.reduce((is, [ax, ay], i) => {
  const [bx, by] = loop[(i + 1) % loop.length];
  return (ay > y) !== (by > y) && x < ax + ((y - ay) / (by - ay)) * (bx - ax) ? !is : is;
}, false);
const topFace = (drawing: FoldDrawing, at: P2) => [...drawing.faces].reverse().find((face) => inside(face.points, at));

describe("camera", () => {
  it("round-trips view angles and turns a view from below the right way up", () => {
    for (const view of [{ azimuth: 24, elevation: 22 }, { azimuth: 205, elevation: -44 }]) {
      expect(anglesFromDirection(cameraFromAngles(view).toward)).toEqual(view);
    }
    // Seen from below, the package's floor is at the top of the picture.
    const below = cameraFromAngles({ azimuth: 0, elevation: -40 });
    expect(project(below, [0, 0, 0])[1]).toBeGreaterThan(project(below, [0, 1, 0])[1]);
  });

  it("puts points where the viewport's perspective camera does", () => {
    const camera = new PerspectiveCamera(35, 1.5, 0.1, 100);
    camera.position.set(3, 2, 5);
    const target = new Vector3(0.2, 0.8, 0);
    camera.lookAt(target);
    const drawing = cameraFromViewport(camera, target);
    const focal = 1 / Math.tan((35 / 2) * (Math.PI / 180));
    const scale = focal / drawing.distance;
    for (const point of [[0, 0, 0], [1, 1.5, -0.4], [-0.7, 0.3, 0.9]] as const) {
      const seen = new Vector3(...point).project(camera);
      const [x, y] = project(drawing, [...point]);
      expect((x * scale) / 1.5).toBeCloseTo(seen.x, 9);
      expect(y * scale).toBeCloseTo(seen.y, 9);
    }
  });
});

describe("fold drawing", () => {
  // A ray cast into the same shape says which panel is in front, with none of the drawing's code.
  it("shows at every point the panel a ray from the eye meets first", () => {
    let checked = 0;
    for (const { moment, view, distance } of [
      { moment: { step: 2, ratio: 0.35 }, view: { azimuth: 150, elevation: 32 }, distance: Infinity },
      { moment: { step: 4, ratio: 1 }, view: { azimuth: 145, elevation: 30 }, distance: Infinity },
      { moment: { step: 9, ratio: 0.55 }, view: { azimuth: 28, elevation: -44 }, distance: Infinity },
      { moment: { step: 5, ratio: 0.6 }, view: { azimuth: 145, elevation: 30 }, distance: 7 },
    ]) {
      const positions = sceneAt(model, moment);
      const camera = { ...cameraFromAngles(view), distance };
      const drawing = drawFold({ model, moment, camera, positions });
      const geometry = new BufferGeometry();
      const owner: number[] = [];
      geometry.setAttribute("position", new Float32BufferAttribute(model.facesVertices.flatMap((loop, face) =>
        triangulateFace(loop, model.verticesCoords).flatMap((triangle) => {
          owner.push(face);
          return triangle.flatMap((vertex) => positions[vertex]);
        })), 3));
      const mesh = new Mesh(geometry, new MeshBasicMaterial({ side: DoubleSide }));
      const axis = (v: readonly number[]): Vector3 => new Vector3(v[0], v[1], v[2]);
      const { bounds } = drawing;
      for (let i = 1; i < 40; i += 1) {
        for (let j = 1; j < 40; j += 1) {
          const at: P2 = [
            bounds.minX + ((bounds.maxX - bounds.minX) * i) / 40, bounds.minY + ((bounds.maxY - bounds.minY) * j) / 40,
          ];
          const spot = axis(camera.right).multiplyScalar(at[0]).addScaledVector(axis(camera.up), at[1]);
          const eye = Number.isFinite(distance)
            ? axis(camera.toward).multiplyScalar(distance)
            : spot.clone().addScaledVector(axis(camera.toward), 20);
          const hits = new Raycaster(eye, spot.clone().sub(eye).normalize()).intersectObject(mesh);
          // Where panels touch, or right at an edge, either answer is right.
          if (hits.length > 1 && hits.some((hit) => hit !== hits[0] && hit.distance - hits[0].distance < 0.02)) continue;
          const shown = topFace(drawing, at);
          const near = drawing.lines.some(({ points }) => points.some((p, k) => {
            if (k === 0) return false;
            const q = points[k - 1];
            const [dx, dy] = [q[0] - p[0], q[1] - p[1]];
            const t = Math.max(0, Math.min(1, ((at[0] - p[0]) * dx + (at[1] - p[1]) * dy) / (dx * dx + dy * dy)));
            return Math.hypot(p[0] + dx * t - at[0], p[1] + dy * t - at[1]) < 0.01;
          }));
          if (near) continue;
          checked += 1;
          expect(shown?.face, `step ${moment.step} at ${at.join(", ")}`).toBe(hits.length > 0 ? owner[hits[0].faceIndex!] : undefined);
        }
      }
    }
    expect(checked).toBeGreaterThan(1500);
  });

  it("lays the print over the panel it belongs to, in a parallel and a perspective view", () => {
    const positions = sceneAt(model, last);
    for (const distance of [Infinity, 6]) {
      const camera = { ...cameraFromAngles({ azimuth: 30, elevation: 24 }), distance };
      const drawing = drawFold({ model, moment: last, camera, positions, artwork: { front: true, back: false, placement: mailbox.artwork } });
      const front = drawing.faces.find(({ face }) => face === 0)!;
      expect(front.side).toBe("front");
      for (const vertex of model.facesVertices[0]) {
        const [x, y] = project(camera, positions[vertex]);
        const [u, v] = artworkPoint(mailbox.artwork, model.verticesUv[vertex]);
        const off = Math.min(...front.artwork.map(({ matrix: [a, b, c, d, e, f] }) =>
          Math.hypot(a * u + c * v + e - x, b * u + d * v + f - y)));
        expect(off).toBeLessThan(0.004);
      }
    }
  });

  it("draws the lock: the last flap's edge where its tongue goes under, and no tongue", () => {
    const drawing = drawFold({ model, moment: last, camera: cameraFromAngles({ azimuth: 28, elevation: -50 }) });
    expect(drawing.faces.map(({ face }) => face)).not.toContain(13);
    const camera = cameraFromAngles({ azimuth: 28, elevation: -50 });
    const root = model.edgesVertices[model.edgeFaces.findIndex((pair) => pair.includes(12) && pair.includes(13))];
    const middle = root.map((vertex) => project(camera, sceneAt(model, last)[vertex]))
      .reduce<P2>((sum, p) => [sum[0] + p[0] / 2, sum[1] + p[1] / 2], [0, 0]);
    expect(drawing.lines.some(({ kind, points }) => kind === "outline" && points.some((p, i) => {
      if (i === 0) return false;
      const q = points[i - 1];
      const length = Math.hypot(p[0] - q[0], p[1] - q[1]);
      return Math.abs(Math.hypot(p[0] - middle[0], p[1] - middle[1]) + Math.hypot(q[0] - middle[0], q[1] - middle[1]) - length) < 1e-3;
    }))).toBe(true);
  });

  it("follows the panels that move with arrows that end where they end", () => {
    const camera = cameraFromAngles({ azimuth: 145, elevation: 30 });
    const { arrows } = drawFold({ model, moment: { step: 4, ratio: 1 }, camera, arrowsTo: 6 });
    expect(arrows).toHaveLength(1);
    const roof = sceneAt(model, { step: 6, ratio: 1 });
    const ends = model.facesVertices[5].map((vertex) => project(camera, roof[vertex]));
    const [x, y] = arrows[0].at(-1)!;
    expect(inside(ends.map(([a, b]): P2 => [a, b]), [x, y])).toBe(true);
  });
});

