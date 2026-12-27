// The flat net at its true size, with its print, ready to cut out.

import type { ArtworkPlacement, FoldModel, PackagingProject } from "@packcad/format";
import { millimetresPerUnit } from "../model/drawing";
import type { V3 } from "../render/foldSceneBuilder";
import { artworkOver, artworkPoint, sampledEdge } from "./foldDrawing";
import { PAPER_SIZES, SHEET_CAMERA, type PaperSize } from "./instructionPages";
import { cropShapes, type Page, type Shape } from "./shapes";
import type { Affine } from "./foldDrawing";
import type { P2 } from "./hiddenLine";

const EDGE = 6;
const FOOT = 13;
const TILE_MARGIN = 10;
const OVERLAP = 10;
const RULER = 50;
const MUTED = "#4c5258";

/** The one placement of the image that puts every vertex on its own print, or null if none does. */
function imageOverSheet(model: FoldModel, at: (vertex: number) => P2, placement: ArtworkPlacement): Affine | null {
  const rows = model.verticesUv.flatMap((uv, vertex) => uv?.length >= 2
    ? [{ image: artworkPoint(placement, uv), sheet: at(vertex) }] : []);
  if (rows.length < 3) return null;
  // Least squares over all the vertices: sheet = matrix · (image, 1).
  const m = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  const r = [[0, 0], [0, 0], [0, 0]];
  for (const { image, sheet } of rows) {
    const v = [image[0], image[1], 1];
    for (let i = 0; i < 3; i += 1) {
      for (let j = 0; j < 3; j += 1) m[i][j] += v[i] * v[j];
      for (let k = 0; k < 2; k += 1) r[i][k] += v[i] * sheet[k];
    }
  }
  for (let i = 0; i < 3; i += 1) {
    const pivot = m[i][i];
    if (Math.abs(pivot) < 1e-12) return null;
    for (let j = 0; j < 3; j += 1) {
      if (j === i) continue;
      const share = m[j][i] / pivot;
      for (let k = 0; k < 3; k += 1) m[j][k] -= share * m[i][k];
      for (let k = 0; k < 2; k += 1) r[j][k] -= share * r[i][k];
    }
  }
  const solved = r.map((row, i) => row.map((value) => value / m[i][i]));
  const matrix: Affine = [solved[0][0], solved[0][1], solved[1][0], solved[1][1], solved[2][0], solved[2][1]];
  const off = Math.max(...rows.map(({ image: [u, v], sheet }) => Math.hypot(
    matrix[0] * u + matrix[2] * v + matrix[4] - sheet[0], matrix[1] * u + matrix[3] * v + matrix[5] - sheet[1])));
  return off < 0.25 ? matrix : null;
}

/** Print, score lines, cut lines and seam numbers, in millimetres, the sheet's top left at (0, 0). */
export function netShapes(project: PackagingProject, artwork: boolean): { width: number; height: number; shapes: Shape[] } | null {
  const model = project.foldModel;
  if (!model || model.verticesCoords.length === 0) return null;
  const scale = millimetresPerUnit(model.coordinateUnit);
  const curves = model.edgesVertices.map((_, edge) => sampledEdge(model, edge));
  const points = curves.flat();
  const [minX, maxX] = [Math.min(...points.map(([x]) => x)), Math.max(...points.map(([x]) => x))];
  const [minY, maxY] = [Math.min(...points.map(([, y]) => y)), Math.max(...points.map(([, y]) => y))];
  const at = ([x, y]: readonly number[]): P2 => [(x - minX) * scale, (maxY - y) * scale];

  const shapes: Shape[] = [];
  const matrix = artwork ? imageOverSheet(model, (vertex) => at(model.verticesCoords[vertex]), project.artwork) : null;
  if (matrix) shapes.push({ kind: "image", side: "front", matrix, clip: null, group: "print" });
  else if (artwork) {
    // Pieces printed from different parts of the image: each panel takes its own.
    const sheet = model.verticesCoords.map(([x, y]): V3 => [x, y, 0]);
    model.facesVertices.forEach((loop, face) => {
      const outline = loop.map((vertex): P2 => [model.verticesCoords[vertex][0], model.verticesCoords[vertex][1]]);
      for (const { matrix: [a, b, c, d, e, f], clip } of artworkOver(model, face, sheet, SHEET_CAMERA, outline, project.artwork)) {
        const [x, y] = at([e, f]);
        shapes.push({ kind: "image", side: "front", matrix: [a * scale, -b * scale, c * scale, -d * scale, x, y], clip: clip.map(at), group: "print" });
      }
    });
  }
  const cut = (edge: number): boolean => (model.edgeFaces[edge]?.length ?? 0) < 2;
  curves.forEach((curve, edge) => {
    // A soft bend is not scored, so it is not marked.
    if (cut(edge) || model.edgesAssignment[edge] === "F") return;
    shapes.push({ kind: "line", points: curve.map(at), stroke: "#565c63", width: 0.18, dash: [1.6, 1.2], group: "scores" });
  });
  curves.forEach((curve, edge) => {
    if (cut(edge)) shapes.push({ kind: "line", points: curve.map(at), stroke: "#111111", width: 0.2, group: "cuts" });
  });
  for (const { seam, label, x, y } of model.seamLabels ?? []) {
    shapes.push({ kind: "text", at: at([x, y]), text: label ?? String(seam), size: 2.8, align: "center", fill: "#235e55", group: "seams" });
  }
  return { width: (maxX - minX) * scale, height: (maxY - minY) * scale, shapes };
}

const moved = (shape: Shape, dx: number, dy: number): Shape => {
  const by = ([x, y]: P2): P2 => [x + dx, y + dy];
  if (shape.kind === "polygon" || shape.kind === "line") return { ...shape, points: shape.points.map(by) };
  if (shape.kind === "image") {
    const [a, b, c, d, e, f] = shape.matrix;
    return { ...shape, matrix: [a, b, c, d, e + dx, f + dy], clip: shape.clip?.map(by) ?? null };
  }
  return { ...shape, at: by(shape.at) };
};

const ruler = (x: number, y: number): Shape[] => [
  { kind: "line", points: [[x, y - 2], [x, y], [x + RULER, y], [x + RULER, y - 2]], stroke: "#111111", width: 0.25 },
  ...[10, 20, 30, 40].map((mark): Shape => ({ kind: "line", points: [[x + mark, y - 1.2], [x + mark, y]], stroke: "#111111", width: 0.2 })),
  { kind: "text", at: [x + RULER + 3, y], text: `Print at 100%. This line measures ${RULER} mm.`, size: 2.8, fill: MUTED },
];

/** The net on one sheet where it fits, turned if that helps, or tiled across several to tape together. */
export function layoutNet(project: PackagingProject, { title, paper = "Letter", artwork = false }: {
  title: string;
  paper?: PaperSize;
  artwork?: boolean;
}): Page[] {
  const net = netShapes(project, artwork);
  if (!net) return [];
  const size = PAPER_SIZES[paper];
  const legend = "Cut the solid lines. Score the dashed ones.";
  const fits = [size, { width: size.height, height: size.width }]
    .find(({ width, height }) => net.width <= width - EDGE * 2 && net.height <= height - EDGE * 2 - FOOT);
  if (fits) {
    const { width, height } = fits;
    const x = (width - net.width) / 2;
    const y = EDGE + (height - EDGE * 2 - FOOT - net.height) / 2;
    return [{
      width, height,
      shapes: [
        ...net.shapes.map((shape) => moved(shape, x, y)),
        ...ruler(EDGE + 6, height - EDGE - 2),
        { kind: "text", at: [width - EDGE - 6, height - EDGE - 6.5], text: title, size: 3.2, bold: true, align: "right", fill: MUTED },
        { kind: "text", at: [width - EDGE - 6, height - EDGE - 2], text: legend, size: 2.8, align: "right", fill: MUTED },
      ],
    }];
  }
  const landscape = net.width > net.height;
  const [width, height] = landscape ? [size.height, size.width] : [size.width, size.height];
  const [w, h] = [width - TILE_MARGIN * 2, height - TILE_MARGIN * 2];
  const columns = Math.max(1, Math.ceil((net.width - OVERLAP) / (w - OVERLAP)));
  const rows = Math.max(1, Math.ceil((net.height - OVERLAP) / (h - OVERLAP)));
  return Array.from({ length: columns * rows }, (_, index): Page => {
    const [column, row] = [index % columns, Math.floor(index / columns)];
    const window = { x: TILE_MARGIN, y: TILE_MARGIN, width: w, height: h };
    const corners: P2[] = [[TILE_MARGIN, TILE_MARGIN], [width - TILE_MARGIN, TILE_MARGIN], [width - TILE_MARGIN, height - TILE_MARGIN], [TILE_MARGIN, height - TILE_MARGIN]];
    return {
      width, height,
      shapes: [
        ...cropShapes(net.shapes.map((shape) =>
          moved(shape, TILE_MARGIN - column * (w - OVERLAP), TILE_MARGIN - row * (h - OVERLAP))), window),
        ...corners.map(([x, y], i): Shape => {
          const [dx, dy] = [i === 0 || i === 3 ? 4 : -4, i < 2 ? 4 : -4];
          return { kind: "line", points: [[x + dx, y], [x, y], [x, y + dy]], stroke: "#9aa1a8", width: 0.2 };
        }),
        { kind: "text", at: [width - TILE_MARGIN, height - 4], align: "right", size: 2.8, fill: MUTED,
          text: `Row ${row + 1} of ${rows}, column ${column + 1} of ${columns}. Overlap ${OVERLAP} mm.` },
        ...ruler(TILE_MARGIN, height - 4),
      ],
    };
  });
}
