import type { PackagingProject } from "@packcad/format";
import type { PrintedSides } from "./foldDrawing";
import { layoutInstructions, type PaperSize, type ViewerLink } from "./instructionPages";
import { layoutNet } from "./netPages";
import { createTextMeasure } from "./pdf";
import type { Page } from "./shapes";

export type LayoutRequest = {
  project: PackagingProject;
  title: string;
  /** The sides the writer will have an image for. */
  artwork: PrintedSides;
  /** `booklet`: the net, then pages of steps. `sheet`: every step on one page as tall as it needs. */
  layout: { kind: "booklet"; paper: PaperSize; viewer?: ViewerLink } | { kind: "sheet" };
};

export async function layoutPages({ project, title, artwork, layout }: LayoutRequest): Promise<Page[]> {
  const measure = await createTextMeasure();
  return layout.kind === "sheet"
    ? layoutInstructions(project, { title, artwork, continuous: true, measure })
    : [
        ...layoutNet(project, { title, paper: layout.paper, artwork: artwork.front }),
        ...layoutInstructions(project, { title, paper: layout.paper, viewer: layout.viewer, artwork, measure }),
      ];
}
