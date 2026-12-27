// Lays the numbered steps out as printed pages.

import type { PackagingProject } from "@packcad/format";
import { cameraFromAngles, type DrawingCamera } from "./camera";
import { drawFold, type Bounds, type FoldDrawing, type PrintedSides } from "./foldDrawing";
import { planInstructions, type InstructionStep } from "./instructionSteps";
import { cropShapes, drawingShapes, fitDrawing, INK, type Box, type Page, type Shape } from "./shapes";

/** Width in millimetres of a line of text set at `size` millimetres. */
export type MeasureText = (text: string, size: number, bold: boolean) => number;
/** The page's own address as printed, and the one a click on it opens. */
export type ViewerLink = { shown: string; url: string };
export type PaperSize = "Letter" | "A4";
export const PAPER_SIZES: Record<PaperSize, { width: number; height: number }> = {
  Letter: { width: 215.9, height: 279.4 },
  A4: { width: 210, height: 297 },
};

const MARGIN = 11;
const HEADER = 13;
const FOOTER = 6;
const COLUMNS = 2;
const MAX_ROWS = 4;
const MAX_CELL = 88;
const GUTTER = 7;
const BODY = 3.05;
const LEADING = 4.1;
const MUTED = "#6b7178";
const RULE = "#d4d8dc";

/** The flat sheet seen from its printed side, the way it is drawn in the 2D view. */
export const SHEET_CAMERA: DrawingCamera = {
  right: [1, 0, 0], up: [0, 1, 0], toward: [0, 0, 1], target: [0, 0, 0], distance: Infinity,
};

type Figure = { title: string; text: string; number: number | null; drawing: FoldDrawing; window: Bounds; cropped: boolean };

function wrap(text: string, width: number, size: number, bold: boolean, measure: MeasureText): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split(/\n+/)) {
    let line = "";
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      const longer = line ? `${line} ${word}` : word;
      if (line && measure(longer, size, bold) > width) {
        lines.push(line);
        line = word;
      } else line = longer;
    }
    if (line) lines.push(line);
  }
  return lines;
}

/** The working area and some of what is round it. A side close to the package's own edge runs out to it. */
function closeUpWindow(bounds: Bounds, focus: Bounds): Bounds {
  const [width, height] = [focus.maxX - focus.minX, focus.maxY - focus.minY];
  const pad = Math.max(width, height) * 0.16;
  const side = (edge: number, limit: number, reach: number): number =>
    Math.abs(limit - edge) < pad + reach * 0.35 ? limit : edge + Math.sign(limit - edge) * pad;
  return {
    minX: side(focus.minX, bounds.minX, width), maxX: side(focus.maxX, bounds.maxX, width),
    minY: side(focus.minY, bounds.minY, height), maxY: side(focus.maxY, bounds.maxY, height),
  };
}

function figureFor(project: PackagingProject, step: InstructionStep, number: number): Figure {
  const model = project.foldModel!;
  const sheet = step.moment.step === 0;
  const still = step.moment.ratio > 0.999 && step.lastStep === step.moment.step;
  const drawing = drawFold({
    model,
    moment: step.moment,
    camera: sheet ? SHEET_CAMERA : cameraFromAngles(step.view),
    ...(sheet ? { positions: model.verticesCoords.map(([x, y]) => [x, y, 0] as [number, number, number]) } : {}),
    ...(sheet || still ? {} : { arrowsTo: step.lastStep }),
    glueFaces: step.glueFaces,
  });
  // The sheet is drawn from the side it is cut from, whichever side its outlines were wound for.
  if (sheet) for (const face of drawing.faces) face.side = "front";
  const { bounds, focus } = drawing;
  const window = step.closeUp && focus ? closeUpWindow(bounds, focus) : bounds;
  return { title: step.title, text: step.text, number, drawing, window, cropped: window !== bounds };
}

function figureShapes({ drawing, window, cropped }: Figure, box: Box, maxScale: number): Shape[] {
  const placement = fitDrawing(window, box, maxScale);
  const shapes = drawingShapes(drawing, placement);
  if (!cropped) return shapes;
  // A hair of room keeps the outline's own thickness at the sides that are not cut.
  const room = 0.3;
  return cropShapes(shapes, {
    x: placement.x + window.minX * placement.scale - room,
    y: placement.y - window.maxY * placement.scale - room,
    width: (window.maxX - window.minX) * placement.scale + room * 2,
    height: (window.maxY - window.minY) * placement.scale + room * 2,
  });
}

/** One step's drawing on its own, or null for a keyframe drawn as part of the step before it. */
export function stepPage(project: PackagingProject, stepIndex: number, { width, height }: { width: number; height: number }): Page | null {
  const step = planInstructions(project).find(({ moment }) => moment.step === stepIndex);
  if (!step) return null;
  return { width, height, shapes: figureShapes(figureFor(project, step, 0), { x: 2, y: 2, width: width - 4, height: height - 4 }, Infinity) };
}

/**
 * The instruction pages: a numbered drawing for each step and the finished package last. A
 * `continuous` layout is one page as tall as it needs to be, for a picture and not for paper.
 */
export function layoutInstructions(
  project: PackagingProject,
  { title, paper = "Letter", artwork, continuous = false, viewer, measure }: {
    title: string;
    paper?: PaperSize;
    /** Whether the finished package shows its print; the writer has to hold the image. */
    artwork?: PrintedSides;
    continuous?: boolean;
    /** Where the reader can follow the steps in 3D. */
    viewer?: ViewerLink;
    measure: MeasureText;
  },
): Page[] {
  const model = project.foldModel;
  if (!model) return [];
  const steps = planInstructions(project);
  const figures = steps.map((step, index) => figureFor(project, step, index + 1));
  if (model.keyframes.length > 0) {
    const drawing = drawFold({
      model,
      moment: { step: model.keyframes.length, ratio: 1 },
      camera: cameraFromAngles(steps[0].view),
      artwork: artwork ? { ...artwork, placement: project.artwork } : null,
    });
    figures.push({ title: "Finished", text: "", number: null, drawing, window: drawing.bounds, cropped: false });
  }

  const { width, height } = PAPER_SIZES[paper];
  const rows = Math.ceil(figures.length / COLUMNS);
  const usable = height - MARGIN * 2 - HEADER - FOOTER;
  const perPage = continuous ? rows : Math.min(MAX_ROWS, rows);
  const cell = {
    width: (width - MARGIN * 2 - GUTTER) / COLUMNS,
    height: continuous ? 62 : Math.min(MAX_CELL, usable / perPage),
  };
  const textWidth = cell.width * 0.42;
  const box = (x: number, y: number): Box => ({
    x: x + textWidth + 4, y: y + 3, width: cell.width - textWidth - 5, height: cell.height - 7,
  });
  // The folded steps share one scale, so the package does not shrink and grow from step to step;
  // the opened-out ones are drawn smaller where they have to be.
  const finished = figures[figures.length - 1];
  const inner = box(0, 0);
  const common = fitDrawing(finished.window, inner).scale;

  const pageCount = Math.max(1, Math.ceil(rows / perPage));
  return Array.from({ length: pageCount }, (_, pageIndex): Page => {
    const mine = figures.slice(pageIndex * perPage * COLUMNS, (pageIndex + 1) * perPage * COLUMNS);
    const used = Math.ceil(mine.length / COLUMNS);
    const pageHeight = continuous ? MARGIN * 2 + HEADER + FOOTER + used * cell.height : height;
    const shapes: Shape[] = [
      { kind: "polygon", points: [[0, 0], [width, 0], [width, pageHeight], [0, pageHeight]], fill: "#ffffff" },
      { kind: "text", at: [MARGIN, MARGIN + 5], text: title, size: 6, bold: true, fill: INK },
      { kind: "text", at: [width - MARGIN, MARGIN + 5], text: "Folding instructions", size: 3.4, align: "right", fill: MUTED },
      ...(viewer ? [{
        kind: "text" as const, at: [width - MARGIN, MARGIN + 9] as [number, number], size: 2.8, align: "right" as const, fill: MUTED,
        text: `To see the steps in 3D, open this PDF at ${viewer.shown}`, href: viewer.url,
      }] : []),
    ];
    mine.forEach((figure, index) => {
      const column = index % COLUMNS;
      const row = Math.floor(index / COLUMNS);
      const x = MARGIN + column * (cell.width + GUTTER);
      const y = MARGIN + HEADER + row * cell.height;
      if (column === 0) shapes.push({ kind: "line", points: [[MARGIN, y - 2], [width - MARGIN, y - 2]], stroke: RULE, width: 0.2 });
      const heading = figure.number === null ? x : x + 9;
      if (figure.number !== null) {
        shapes.push(
          { kind: "circle", at: [x + 3.4, y + 5], radius: 3.4, fill: INK },
          { kind: "text", at: [x + 3.4, y + 6.35], text: String(figure.number), size: 3.9, bold: true, align: "center", fill: "#ffffff" },
        );
      }
      const titles = wrap(figure.title, textWidth - (heading - x), 3.9, true, measure);
      titles.forEach((line, i) => shapes.push({ kind: "text", at: [heading, y + 6.35 + i * 4.8], text: line, size: 3.9, bold: true, fill: INK }));
      wrap(figure.text, textWidth, BODY, false, measure).forEach((line, i) =>
        shapes.push({ kind: "text", at: [x, y + 13 + (titles.length - 1) * 4.8 + i * LEADING], text: line, size: BODY, fill: INK }));
      shapes.push(...figureShapes(figure, box(x, y), figure.cropped || figure.number === 1 ? Infinity : common));
    });
    shapes.push({
      kind: "text", at: [MARGIN, pageHeight - MARGIN], size: 2.6, fill: MUTED,
      text: "Shaded tabs take glue. Arrows show where each panel goes next. Grey is the inside.",
    });
    if (pageCount > 1) {
      shapes.push({ kind: "text", at: [width - MARGIN, pageHeight - MARGIN], text: `${pageIndex + 1} / ${pageCount}`, size: 2.6, align: "right", fill: MUTED });
    }
    return { width, height: pageHeight, shapes };
  });
}
