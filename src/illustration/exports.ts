// The three things the app saves from here: the net with its instructions as a PDF, the
// instructions as one SVG, and the view on screen as an SVG.

import { solveFoldTimeline } from "@packcad/fold-solver";
import { keyframeExtent, type PackagingProject } from "@packcad/format";
import { artworkImageSources } from "../model/artworkPlacement";
import { foldScenePositions, type V3 } from "../render/foldSceneBuilder";
import type { DrawingCamera } from "./camera";
import { drawFold, type FoldMoment, type PrintedSides } from "./foldDrawing";
import type { PaperSize, ViewerLink } from "./instructionPages";
import { layoutPages, type LayoutRequest } from "./layoutPages";
import { pagesToPdf } from "./pdf";
import { drawingShapes, fitDrawing, type Page } from "./shapes";
import { pageToSvg, type ArtworkHrefs } from "./svg";

export const projectTitle = (project: PackagingProject): string => project.design?.name?.trim() || "Paper model";

/** Letter where people print on it, A4 everywhere else. */
export const paperForLocale = (locale: string): PaperSize => (/-(US|CA|MX|PH|CL|CO)\b/i.test(locale) ? "Letter" : "A4");

/** The print as an image a PDF can hold. Anything but PNG and JPEG is redrawn as a PNG first. */
async function printableImage(href: string | null): Promise<string | null> {
  if (!href || /^data:image\/(png|jpe?g)[;,]/.test(href)) return href;
  if (typeof document === "undefined") return null;
  const image = new Image();
  image.crossOrigin = "anonymous";
  image.src = href;
  await image.decode();
  const canvas = document.createElement("canvas");
  const longest = Math.max(image.naturalWidth, image.naturalHeight) || 1;
  // A vector print has no pixels of its own, so it is given enough for paper.
  const scale = /^data:image\/svg/.test(href) ? 3000 / longest : Math.min(1, 6000 / longest);
  canvas.width = Math.max(1, Math.round((image.naturalWidth || 1) * scale));
  canvas.height = Math.max(1, Math.round((image.naturalHeight || 1) * scale));
  canvas.getContext("2d")?.drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/png");
}

/** Both sides' images, as the PDF and SVG hold them. */
async function printOf(project: PackagingProject): Promise<ArtworkHrefs> {
  const { front, back } = artworkImageSources(project);
  // A project with one image gives it as both; it is only printed on the outside.
  const [outside, inside] = await Promise.all([printableImage(front), back === front ? null : printableImage(back)]);
  return { front: outside, back: inside };
}

const sidesOf = ({ front, back }: ArtworkHrefs): PrintedSides => ({ front: front !== null, back: back !== null });

/**
 * Lays the pages out away from the page's own thread: a carton that only the iterative solver can
 * fold takes many seconds, and the app stays usable meanwhile.
 */
function layOut(request: LayoutRequest): Promise<Page[]> {
  if (typeof Worker === "undefined") return layoutPages(request);
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("./layoutWorker.ts", import.meta.url), { type: "module" });
    const finish = (settle: () => void): void => { worker.terminate(); settle(); };
    worker.onmessage = ({ data }: MessageEvent<{ pages?: Page[]; error?: string }>) =>
      finish(() => (data.pages ? resolve(data.pages) : reject(new Error(data.error))));
    worker.onerror = (event) => finish(() => reject(new Error(event.message || "The drawing worker failed.")));
    worker.postMessage(request);
  });
}

/** The viewer beside this app, as a link to print. Null where a reader could not reach it. */
export function viewerLink(appUrl: string): ViewerLink | undefined {
  const url = new URL("viewer.html", appUrl);
  if (url.protocol !== "https:") return undefined;
  return { shown: `${url.host}${url.pathname}`, url: url.href };
}

/** The net at true size, then the numbered instructions. */
export async function instructionsPdf(project: PackagingProject, paper: PaperSize, viewer?: ViewerLink): Promise<Uint8Array> {
  const artwork = await printOf(project);
  const title = projectTitle(project);
  const pages = await layOut({ project, title, artwork: sidesOf(artwork), layout: { kind: "booklet", paper, viewer } });
  return pagesToPdf(pages, artwork, title);
}

/** Every step on one sheet, as a drawing to edit or place in another document. */
export async function instructionsSvg(project: PackagingProject): Promise<string> {
  const artwork = await printOf(project);
  const title = projectTitle(project);
  const [page] = await layOut({ project, title, artwork: sidesOf(artwork), layout: { kind: "sheet" } });
  if (!page) throw new Error("This project has no net to draw.");
  return pageToSvg(page, artwork, title);
}

/** What the 3D view shows, as lines, panels and print. The page is cut close to the drawing. */
export async function viewSvg(project: PackagingProject, view: {
  camera: DrawingCamera;
  moment: FoldMoment;
  positions?: V3[];
  artwork: boolean;
  /** The colour of a panel with no print on it. */
  plain?: string;
}): Promise<string> {
  const model = project.foldModel;
  if (!model) throw new Error("This project has no net to draw.");
  const artwork = view.artwork ? await printOf(project) : { front: null, back: null };
  const drawing = drawFold({
    model,
    moment: view.moment,
    camera: view.camera,
    positions: view.positions,
    artwork: { ...sidesOf(artwork), placement: project.artwork },
  });
  const { bounds } = drawing;
  const [w, h] = [bounds.maxX - bounds.minX, bounds.maxY - bounds.minY];
  const margin = 4;
  const scale = 180 / Math.max(w, h, 1e-9);
  const [width, height] = [w * scale + margin * 2, h * scale + margin * 2];
  const placement = fitDrawing(bounds, { x: margin, y: margin, width: w * scale, height: h * scale });
  return pageToSvg(
    { width, height, shapes: drawingShapes(drawing, placement, { weight: 1.3, plain: view.plain }) },
    artwork,
    projectTitle(project),
  );
}

/** The view as it stands: this project at its active step, in the shape the viewport has solved. */
export function shownViewSvg(project: PackagingProject, { camera, solved, artwork }: {
  camera: DrawingCamera;
  solved: readonly V3[] | null;
  artwork: boolean;
}): Promise<string> {
  const model = project.foldModel;
  const step = Math.max(0, project.foldingSteps.findIndex(({ id }) => id === project.activeStepId));
  const angle = project.foldingSteps[step]?.angle ?? 0;
  const keyframe = model?.keyframes[step - 1];
  const positions = model && (solved?.length === model.verticesCoords.length ? solved : solveFoldTimeline(model, step, angle).positions);
  return viewSvg(project, {
    camera,
    moment: { step, ratio: keyframe ? Math.min(1, angle / keyframeExtent(keyframe)) : 0 },
    ...(model && positions ? { positions: foldScenePositions(model, positions) } : {}),
    artwork,
  });
}
