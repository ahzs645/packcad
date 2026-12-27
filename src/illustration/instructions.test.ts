import { createDoc, Editor } from "@atelier/core";
import { readFileSync } from "node:fs";
import { PDFDocument } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { createCommandRegistry } from "../model/commands";
import { embedProjectInPdf, projectFromPdfBytes } from "../model/projectPdf";
import { createPackCadSampleProject } from "../model/sampleLibrary";
import { cameraFromAngles } from "./camera";
import { instructionsPdf, instructionsSvg, paperForLocale, shownViewSvg, viewerLink } from "./exports";
import { describeKeyframe, planInstructions, stepInstruction } from "./instructionSteps";
import { layoutNet } from "./netPages";
import type { P2 } from "./hiddenLine";

const mailbox = createPackCadSampleProject("canada-post-mailbox");

describe("instruction steps", () => {
  it("numbers the mailbox's steps as authored, drawing each run of keyframes once", () => {
    const steps = planInstructions(mailbox);
    expect(steps.map(({ title, moment, lastStep }) => [title, moment.step, lastStep])).toEqual([
      ["Cut and score", 0, 0], ["Crease every fold", 1, 1], ["Wrap the side and back", 2, 2], ["Glue the left wall", 3, 3],
      ["Close the roof", 4, 6], ["Fold the floor", 7, 8], ["Lock the floor", 9, 11],
    ]);
    expect(steps[4].glueFaces).toHaveLength(3);
    expect(steps[0].glueFaces).toHaveLength(4);
  });

  it("writes and aims the steps itself for a project that says nothing about them", () => {
    const project = createPackCadSampleProject("card-deck-box");
    const steps = planInstructions(project);
    expect(steps).toHaveLength(project.foldModel!.keyframes.length + 1);
    expect(steps[1].text).toBe("Fold 3 creases away from the printed side, to 90°.");
    expect(steps[2].text).toContain("Glue the shaded tab.");
    expect(steps.every(({ view }) => Number.isFinite(view.azimuth) && Number.isFinite(view.elevation))).toBe(true);
  });

  it("describes a keyframe that opens a crease again", () => {
    expect(describeKeyframe(mailbox.foldModel!, 10)).toBe("Open the crease out flat.");
  });

  it("edits a step's instruction as one undoable command, and an emptied field goes back to automatic", () => {
    const editor = new Editor(createDoc(mailbox), { registry: createCommandRegistry() });
    const operationId = mailbox.foldModel!.keyframes[1].id;
    editor.execute("pipeline.setInstruction", { operationId, patch: { title: "Bring it round", text: "", view: undefined } });
    const [step] = planInstructions(editor.content).filter(({ moment }) => moment.step === 2);
    expect(step.title).toBe("Bring it round");
    expect(step.text).toBe(describeKeyframe(mailbox.foldModel!, 1));
    expect(step.moment.ratio).toBe(0.35);
    expect(stepInstruction(editor.content, 2)?.view).toBeUndefined();
    editor.undo();
    expect(stepInstruction(editor.content, 2)).toEqual(stepInstruction(mailbox, 2));
    editor.dispose();
  });
});

describe("exports", () => {
  it("prints the net at true size", () => {
    const [page, ...more] = layoutNet(mailbox, { title: "Mailbox", artwork: true });
    expect(more).toHaveLength(0);
    const cuts = page.shapes.flatMap((shape) => (shape.kind === "line" && shape.group === "cuts" ? shape.points : []));
    const span = (axis: 0 | 1): number => Math.max(...cuts.map((p: P2) => p[axis])) - Math.min(...cuts.map((p: P2) => p[axis]));
    expect(span(0)).toBeCloseTo(185, 0);
    expect(span(1)).toBeCloseTo(194.8, 0);
    // The tongue's soft bend is not marked as a score.
    const model = mailbox.foldModel!;
    const inner = model.edgeFaces.filter((pair) => pair.length === 2).length;
    expect(page.shapes.filter((shape) => shape.group === "scores")).toHaveLength(inner - 1);
  });

  it("tiles a net too large for the paper, covering all of it", () => {
    const pages = layoutNet(createPackCadSampleProject("milk-carton"), { title: "Milk", paper: "A4" });
    expect(pages.length).toBeGreaterThan(1);
    for (const page of pages) {
      for (const shape of page.shapes) {
        if (shape.kind !== "line" || shape.group !== "cuts") continue;
        for (const [x, y] of shape.points) {
          expect(Math.min(x, y, page.width - x, page.height - y)).toBeGreaterThanOrEqual(10 - 1e-6);
        }
      }
    }
  });

  it("writes a PDF that opens again as the same project", async () => {
    const pages = await instructionsPdf(mailbox, "Letter");
    const document = await PDFDocument.load(pages);
    expect(document.getPageCount()).toBe(2);
    expect(document.getPage(0).getWidth()).toBeCloseTo(612, 0);
    const reopened = await projectFromPdfBytes(await embedProjectInPdf(pages, mailbox));
    expect(reopened.foldingSteps).toEqual(mailbox.foldingSteps);
    expect(planInstructions(reopened)).toEqual(planInstructions(mailbox));
  });

  it("ships a sample PDF that still matches the sample", async () => {
    const shipped = await projectFromPdfBytes(readFileSync("public/examples/canada-post-mailbox.packcad.pdf"));
    expect(shipped.foldModel?.verticesCoords).toEqual(mailbox.foldModel!.verticesCoords);
    expect(planInstructions(shipped)).toEqual(planInstructions(mailbox));
  });

  it("prints where to follow the steps in 3D, as a link, and still opens again", async () => {
    const link = viewerLink("https://example.org/packcad/")!;
    expect(link).toEqual({ shown: "example.org/packcad/viewer.html", url: "https://example.org/packcad/viewer.html" });
    const bytes = await embedProjectInPdf(await instructionsPdf(mailbox, "A4", link), mailbox);
    const document = await PDFDocument.load(bytes);
    const links = document.getPages().map((page) => page.node.Annots()?.size() ?? 0);
    expect(links).toEqual([0, 1]);
    expect(planInstructions(await projectFromPdfBytes(bytes))).toEqual(planInstructions(mailbox));
    // Nobody else can reach an app running on this machine.
    expect(viewerLink("http://127.0.0.1:5199/")).toBeUndefined();
  });

  it("writes the steps as one SVG of lines and text", async () => {
    const svg = await instructionsSvg(mailbox);
    expect(svg).toContain(">Lock the floor</text>");
    expect(svg).toContain('data-part="outlines"');
    expect(svg).toContain('data-part="arrows"');
    expect(svg.replace(/href="data[^"]*"/g, "")).not.toMatch(/NaN|undefined/);
  });

  it("writes the 3D view as a vector, with or without its print", async () => {
    const project = { ...mailbox, activeStepId: mailbox.foldingSteps.at(-1)!.id };
    const camera = { ...cameraFromAngles({ azimuth: 30, elevation: 40 }), distance: 6 };
    const printed = await shownViewSvg(project, { camera, solved: null, artwork: true });
    expect(printed.match(/<image /g)?.length).toBe(1);
    const plain = await shownViewSvg(project, { camera, solved: null, artwork: false });
    expect(plain).not.toContain("<image");
    // A closed box from above one corner: three panels in view, nothing behind them.
    expect(plain.match(/fill="#ffffff"/g)?.length).toBe(3);
  });

  it("picks paper by where the reader is", () => {
    expect([paperForLocale("en-CA"), paperForLocale("en-US"), paperForLocale("de-DE"), paperForLocale("en")])
      .toEqual(["Letter", "Letter", "A4", "A4"]);
  });
});
