import { describe, expect, it } from "vitest";
import { paperNetSamples } from "@packcad/fold-solver";
import { foldModelToDrawing } from "./drawing";
import { projectFromFileText } from "./projectImport";
import {
  createPackCadSampleProject,
  packCadSampleLibrary,
} from "./sampleLibrary";

describe("PackCAD sample library", () => {
  it("loads the live Mailer Box as a normal editable project", () => {
    expect(packCadSampleLibrary.map((sample) => sample.id)).toEqual([
      "live-mailer-box",
      "milk-carton",
      "curved-box",
      "pillow-box",
      "side-load-vhs",
      "vhs-slipcover",
      "betamax-slipcover",
      "card-deck-box",
      "canada-post-mailbox",
      "jjaemu-paper-car",
      ...paperNetSamples.map((sample) => sample.id),
    ]);
    const project = createPackCadSampleProject("live-mailer-box");
    expect(project.design?.name).toBe("MailerBox");
    expect(project.foldModel?.verticesCoords).toHaveLength(106);
    expect(project.foldModel?.facesVertices).toHaveLength(19);
    expect(project.materialSpec).toBe(
      "MATERIAL_CORRUGATED_CARDBOARD_E_FLUTE",
    );
    expect(project.thicknessMm).toBeCloseTo(0.0625 * 25.4, 10);
  });

  it.each([
    ["milk-carton", "milk_carton", 53, 25],
    ["curved-box", "curvedbox", 202, 80],
    ["pillow-box", "pillowbox", 176, 67],
    ["side-load-vhs", "Side-load VHS Slipcover", 28, 11],
    ["vhs-slipcover", "VHS Slipcover", 64, 9],
    ["betamax-slipcover", "Betamax Slipcover", 16, 7],
    ["card-deck-box", "Playing Card Tuck Box", 64, 13],
    ["canada-post-mailbox", "Canada Post Mailbox", 42, 14],
  ] as const)(
    "loads %s with its source geometry",
    (sampleId, designName, vertices, faces) => {
      const project = createPackCadSampleProject(sampleId);
      expect(project.design?.name).toBe(designName);
      expect(project.foldModel?.verticesCoords).toHaveLength(vertices);
      expect(project.foldModel?.facesVertices).toHaveLength(faces);
    },
  );

  it.each(paperNetSamples)("reopens $name with its editable folding model", ({ id, name, panelCount, tabCount }) => {
    const reopened = projectFromFileText(JSON.stringify(createPackCadSampleProject(id)));
    expect(reopened.design?.name).toBe(name);
    expect(reopened.dieline.name).toBe(`${id}.svg`);
    expect(reopened.foldModel?.facesVertices).toHaveLength(panelCount);
    expect(reopened.foldModel?.rigidTimeline).toBe(true);
    expect(reopened.foldingSteps).toHaveLength(tabCount ? 4 : 2);
    const labels = foldModelToDrawing(reopened.foldModel!).texts;
    expect(labels.map(({ text }) => text)).toEqual(
      Array.from({ length: tabCount }, (_, i) => [String(i + 1), String(i + 1)]).flat(),
    );
  });

  it.each(packCadSampleLibrary.map((sample) => [sample.id] as const))(
    "%s has no disconnected face fans welded at one vertex",
    (sampleId) => {
      const model = createPackCadSampleProject(sampleId).foldModel;
      expect(model).toBeDefined();
      for (let vertexIndex = 0; vertexIndex < model!.verticesCoords.length; vertexIndex += 1) {
        const incidentFaces = model!.facesVertices.flatMap((loop, faceIndex) =>
          loop.includes(vertexIndex) ? [faceIndex] : []);
        if (incidentFaces.length < 2) continue;

        const connectedFaces = new Set<number>([incidentFaces[0]]);
        let changed = true;
        while (changed) {
          changed = false;
          for (const faceIndex of incidentFaces) {
            if (connectedFaces.has(faceIndex)) continue;
            const connectedByEdge = model!.facesEdges[faceIndex].some((edgeIndex) =>
              model!.edgesVertices[edgeIndex].includes(vertexIndex)
              && model!.edgeFaces[edgeIndex].some((neighbor) => connectedFaces.has(neighbor)));
            if (connectedByEdge) {
              connectedFaces.add(faceIndex);
              changed = true;
            }
          }
        }
        expect(connectedFaces.size, `vertex ${vertexIndex} joins disconnected face fans`).toBe(
          incidentFaces.length,
        );
      }
    },
  );

  it("rejects sample ids that are not in the library", () => {
    expect(() => createPackCadSampleProject("missing")).toThrow(
      "Unknown PackCAD sample: missing",
    );
  });
});
