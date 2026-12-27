// The marks a drawing or a printed page is made of, in millimetres with y down, and how a fold
// drawing becomes marks at a given size. svg.ts and pdf.ts each write the same list.

import type { Affine, Bounds, FoldDrawing, LineKind } from "./foldDrawing";
import { clipBy, type P2 } from "./hiddenLine";

export type Shape =
  | { kind: "polygon"; points: P2[]; fill: string; stroke?: string; width?: number; group?: string }
  | { kind: "line"; points: P2[]; stroke: string; width: number; dash?: [number, number]; group?: string }
  | { kind: "circle"; at: P2; radius: number; fill: string; group?: string }
  | { kind: "image"; side: "front" | "back"; matrix: Affine; clip: P2[] | null; group?: string }
  | { kind: "text"; at: P2; text: string; size: number; bold?: boolean; align?: "left" | "center" | "right"; fill: string; /** A web address the text opens. */ href?: string; group?: string };

export type Page = { width: number; height: number; shapes: Shape[]; /** Everything is cut off outside this. */ crop?: Box };

export const INK = "#1f2226";
export const PAPER = "#ffffff";
export const PAPER_BACK = "#e3e6e9";
export const GLUE = "#f8c1b4";
export const ARROW = "#f2836b";

const LINE: Record<LineKind, { width: number; dash?: [number, number]; stroke: string }> = {
  outline: { width: 0.4, stroke: INK },
  fold: { width: 0.22, stroke: INK },
  score: { width: 0.2, dash: [1.1, 0.8], stroke: "#6b7178" },
};

export type Box = { x: number; y: number; width: number; height: number };
export type Placement = { scale: number; x: number; y: number };

/** The largest placement of a drawing centred in a box, no larger than `maxScale`. */
export function fitDrawing(
  bounds: Bounds,
  box: Box,
  maxScale = Infinity,
): Placement {
  const [width, height] = [bounds.maxX - bounds.minX, bounds.maxY - bounds.minY];
  const scale = Math.min(maxScale, box.width / Math.max(width, 1e-9), box.height / Math.max(height, 1e-9));
  return {
    scale,
    x: box.x + box.width / 2 - ((bounds.minX + bounds.maxX) / 2) * scale,
    y: box.y + box.height / 2 + ((bounds.minY + bounds.maxY) / 2) * scale,
  };
}

/** Marks for a fold drawing. Line weights stay the same however large it is placed. */
export function drawingShapes(
  drawing: FoldDrawing,
  { scale, x, y }: Placement,
  { weight = 1, plain = "#ffffff" }: { weight?: number; plain?: string } = {},
): Shape[] {
  const at = ([px, py]: P2): P2 => [x + px * scale, y - py * scale];
  const shapes: Shape[] = drawing.faces.flatMap((face): Shape[] => {
    const points = face.points.map(at);
    const fill = face.glue ? GLUE : face.side === "front" ? plain : PAPER_BACK;
    return [
      // A hairline of the same colour closes the seam between two panels drawn edge to edge.
      { kind: "polygon", points, fill, stroke: fill, width: 0.05 * weight, group: "panels" },
      ...face.artwork.map(({ matrix: [a, b, c, d, e, f], clip }): Shape => ({
        kind: "image",
        side: face.side,
        matrix: [a * scale, -b * scale, c * scale, -d * scale, x + e * scale, y - f * scale],
        clip: clip.map(at),
        group: "panels",
      })),
    ];
  });
  for (const kind of ["score", "fold", "outline"] as const) {
    const style = LINE[kind];
    for (const line of drawing.lines) {
      if (line.kind !== kind) continue;
      shapes.push({
        kind: "line", points: line.points.map(at), stroke: style.stroke, width: style.width * weight,
        ...(style.dash ? { dash: [style.dash[0] * weight, style.dash[1] * weight] as [number, number] } : {}),
        group: `${kind}s`,
      });
    }
  }
  for (const path of drawing.arrows) shapes.push(...arrowShapes(path.map(at), weight));
  return shapes;
}

/** An arrow that swells from its tail to its head along a path, edged in white to lift it off the lines beneath. */
export function arrowShapes(path: readonly P2[], weight = 1): Shape[] {
  const lengths = [0];
  for (let i = 1; i < path.length; i += 1) {
    lengths.push(lengths[i - 1] + Math.hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1]));
  }
  const total = lengths[lengths.length - 1];
  if (total < 1.5 * weight) return [];
  const along = (distance: number): P2 => {
    const index = Math.min(path.length - 1, Math.max(1, lengths.findIndex((length) => length >= distance)));
    const span = lengths[index] - lengths[index - 1] || 1;
    const t = Math.max(0, Math.min(1, (distance - lengths[index - 1]) / span));
    return [
      path[index - 1][0] + (path[index][0] - path[index - 1][0]) * t,
      path[index - 1][1] + (path[index][1] - path[index - 1][1]) * t,
    ];
  };
  const head = Math.min(3.4 * weight, total * 0.5);
  const half = head * 0.52;
  const neck = total - head;
  const count = 20;
  const left: P2[] = [];
  const right: P2[] = [];
  for (let i = 0; i <= count; i += 1) {
    const distance = (neck * i) / count;
    const [a, b] = [along(Math.max(0, distance - total * 0.02)), along(Math.min(total, distance + total * 0.02))];
    const size = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const normal: P2 = [-(b[1] - a[1]) / size, (b[0] - a[0]) / size];
    const width = half * (0.12 + 0.4 * (i / count));
    const [x, y] = along(distance);
    left.push([x + normal[0] * width, y + normal[1] * width]);
    right.unshift([x - normal[0] * width, y - normal[1] * width]);
  }
  const [base, tip] = [along(neck), along(total)];
  const size = Math.hypot(tip[0] - base[0], tip[1] - base[1]) || 1;
  const normal: P2 = [-(tip[1] - base[1]) / size, (tip[0] - base[0]) / size];
  const points: P2[] = [
    ...left,
    [base[0] + normal[0] * half, base[1] + normal[1] * half],
    tip,
    [base[0] - normal[0] * half, base[1] - normal[1] * half],
    ...right,
  ];
  return [
    { kind: "polygon", points, fill: PAPER, stroke: PAPER, width: 0.9 * weight, group: "arrows" },
    { kind: "polygon", points, fill: ARROW, group: "arrows" },
  ];
}

/** Cuts marks off at the sides of a box. Text and circles are kept whole when their centre is inside. */
export function cropShapes(shapes: readonly Shape[], box: Box): Shape[] {
  const sides = [
    ([x]: P2) => x - box.x,
    ([x]: P2) => box.x + box.width - x,
    ([, y]: P2) => y - box.y,
    ([, y]: P2) => box.y + box.height - y,
  ];
  const polygon = (points: readonly P2[]): P2[] => sides.reduce<P2[]>((left, side) => clipBy(left, side), [...points]);
  return shapes.flatMap((shape): Shape[] => {
    if (shape.kind === "polygon") {
      const points = polygon(shape.points);
      return points.length > 2 ? [{ ...shape, points }] : [];
    }
    if (shape.kind === "image") {
      const clip = polygon(shape.clip ?? [[box.x, box.y], [box.x + box.width, box.y], [box.x + box.width, box.y + box.height], [box.x, box.y + box.height]]);
      return clip.length > 2 ? [{ ...shape, clip }] : [];
    }
    if (shape.kind !== "line") return sides.every((side) => side(shape.at) >= 0) ? [shape] : [];
    const runs: P2[][] = [];
    for (let i = 1; i < shape.points.length; i += 1) {
      const [a, b] = [shape.points[i - 1], shape.points[i]];
      let [from, to] = [0, 1];
      for (const side of sides) {
        const [d0, d1] = [side(a), side(b)];
        if (d0 < 0 && d1 < 0) to = -1;
        else if (d0 < 0) from = Math.max(from, d0 / (d0 - d1));
        else if (d1 < 0) to = Math.min(to, d0 / (d0 - d1));
      }
      if (to <= from) continue;
      const at = (t: number): P2 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
      if (from === 0 && runs.length > 0 && runs[runs.length - 1].at(-1) === a) runs[runs.length - 1].push(to === 1 ? b : at(to));
      else runs.push([from === 0 ? a : at(from), to === 1 ? b : at(to)]);
    }
    return runs.map((points) => ({ ...shape, points }));
  });
}
