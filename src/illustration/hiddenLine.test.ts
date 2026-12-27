import { describe, expect, it } from "vitest";
import { clipBy, paintOrder, projectedArea, visibleEdges, withoutRepeats, type P3, type SolidFace } from "./hiddenLine";

const square = (x: number, y: number, size: number, z: (x: number, y: number) => number): SolidFace => ({
  loop: ([[x, y], [x + size, y], [x + size, y + size], [x, y + size]] as const).map(([a, b]): P3 => [a, b, z(a, b)]),
  triangles: [[0, 1, 2], [0, 2, 3]],
});
const EPS = 1e-3;
const none = (): number => 0;

describe("hidden lines", () => {
  it("cuts a line exactly where a nearer panel covers it, even across that panel's own diagonal", () => {
    const [runs] = visibleEdges([square(2, 2, 4, () => 5)], [{ faces: [], points: [[0, 4, 0], [10, 4, 0]] }], none, EPS);
    expect(runs).toHaveLength(2);
    expect(runs[0][1][0]).toBeCloseTo(2, 3);
    expect(runs[1][0][0]).toBeCloseTo(6, 3);
  });

  it("shows a line in front of a panel, and stops it where it passes through", () => {
    const panel = square(0, 0, 10, () => 0);
    const [front, through] = visibleEdges([panel], [
      { faces: [], points: [[1, 5, 1], [9, 5, 1]] },
      { faces: [], points: [[1, 5, 4], [9, 5, -4]] },
    ], none, EPS);
    expect(front).toEqual([[[1, 5, 1], [9, 5, 1]]]);
    expect(through).toHaveLength(1);
    expect(through[0][1][0]).toBeCloseTo(5, 3);
  });

  it("settles panels in one plane by their layers", () => {
    const faces = [square(0, 0, 10, () => 0), square(2, 2, 3, () => 0)];
    const edge = { faces: [1], points: [faces[1].loop[0], faces[1].loop[1]] };
    expect(visibleEdges(faces, [edge], (a) => (a === 0 ? 1 : -1), EPS)[0]).toHaveLength(0);
    expect(visibleEdges(faces, [edge], (a) => (a === 1 ? 1 : -1), EPS)[0]).toHaveLength(1);
    expect(paintOrder(faces, (a) => (a === 1 ? 1 : -1), EPS).map(({ face }) => face)).toEqual([0, 1]);
    expect(paintOrder(faces, (a) => (a === 0 ? 1 : -1), EPS).map(({ face }) => face)).toEqual([0]);
  });

  it("keeps the shared corner of two panels that both turn away behind it", () => {
    const front: SolidFace = { loop: [[0, 0, -1], [4, 0, -1], [4, 3, 0], [0, 3, 0]], triangles: [[0, 1, 2], [0, 2, 3]] };
    const top: SolidFace = { loop: [[0, 3, 0], [4, 3, 0], [4, 5, -2], [0, 5, -2]], triangles: [[0, 1, 2], [0, 2, 3]] };
    const seam: P3[] = [[0, 3, 0], [4, 3, 0]];
    const runs = visibleEdges([front, top], [{ faces: [0], points: seam }, { faces: [1], points: seam }], none, EPS);
    expect(runs.map((run) => run.length)).toEqual([1, 1]);
    expect(withoutRepeats(runs.flat().map((points) => ({ points })), EPS)).toHaveLength(1);
  });
});

describe("paint order", () => {
  it("puts the nearer panel last whatever order they come in", () => {
    const [near, far] = [square(0, 0, 4, (x) => 5 + x), square(2, 2, 4, (x) => x)];
    expect(paintOrder([near, far], none, EPS).map(({ face }) => face)).toEqual([1, 0]);
    expect(paintOrder([far, near], none, EPS).map(({ face }) => face)).toEqual([0, 1]);
  });

  it("splits a panel that passes through another, and paints each side of it in its place", () => {
    const pieces = paintOrder([square(0, 0, 10, () => 0), square(2, 2, 4, (x) => x - 4)], none, EPS);
    // The left half of the small panel is behind the large one, and all covered.
    expect(pieces.map(({ face }) => face)).toEqual([0, 1]);
    expect(Math.abs(projectedArea(pieces[1].loop))).toBeCloseTo(8, 6);
  });

  it("clips a polygon by a line", () => {
    expect(projectedArea(clipBy(square(0, 0, 2, () => 0).loop, ([x]) => x - 0.5))).toBeCloseTo(3, 9);
  });
});
