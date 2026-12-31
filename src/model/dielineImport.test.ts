import { fromSVG, toDXF } from "@atelier/io";
import { createMailerBoxProject } from "@packcad/fold-solver/mailer";
import { planDieline, replaceDieline, type OrigamiSimulationOperation } from "@packcad/format";
import { describe, expect, it } from "vitest";
import { createProjectEditor } from "../persistence/projectDocuments";
import { projectFromFileText } from "./projectImport";

const net = `<svg width="200mm" height="100mm" viewBox="0 0 400 200">
  <style>.score { stroke: #0000ff }</style>
  <g transform="translate(40, 0)"><g transform="scale(2)">
    <rect x="-20" width="200" height="100" stroke="#ff0000"/>
    <path d="M 80 0 v 100" class="score"/>
    <path d="M 40 0 v 100" stroke="#00ff00" style="display:none"/>
  </g></g></svg>`;

describe("dieline replacement", () => {
  it("welds score endpoints to unsplit edges and keeps document dimensions", () => {
    const candidate = planDieline("fixture.svg", net);
    expect(candidate.strokes).toEqual(["#ff0000", "#0000ff"]);
    expect(candidate.width).toBeCloseTo(200);
    expect(candidate.height).toBeCloseTo(100);
    expect(candidate).toMatchObject({ cuts: 6, creases: 1 });
    expect(candidate.fold.frame_unit).toBe("mm");
    expect(candidate.fold.faces_edges).toHaveLength(2);
    expect(candidate.fold.edges_assignment.filter(role => role === "U")).toHaveLength(1);
    expect(candidate.fold.vertices_uv!.flat().every(n => n >= 0 && n <= 1)).toBe(true);
  });

  it.each([["M", 90], ["V", -90]] as const)("replaces every stale panel and keyframe in one undoable %s import", (role, angle) => {
    const original = createMailerBoxProject();
    original.thicknessMm = 2.5;
    original.artwork.finishes = { front: [{ id: "old", enabled: true, type: "foil", area: "print", strength: 1 }] };
    const editor = createProjectEditor(original);
    const before = editor.content;
    const prepared = planDieline("net.svg", net, { "#0000ff": role });
    const result = editor.execute("project.importDieline", { fileName: "net.svg", prepared, text: net, angle: 90 });
    expect(result).toMatchObject({ ok: true, changed: true });
    const after = editor.content;
    expect(after.foldModel!.facesVertices).toHaveLength(2);
    expect(after.foldModel!.keyframes).toHaveLength(1);
    expect(Object.values(after.foldModel!.keyframes[0].creaseAnglesDeg)).toEqual([angle]);
    expect(after.foldModel!.edgesAssignment).toContain(role);
    expect(after.dieline.text).toBe(net);
    expect(after.design?.modifiers.OPERATION_ARTWORK).toBeUndefined();
    expect(after.artwork.finishes).toBeUndefined();
    expect(after.artwork.imageDataUrl).toBeFalsy();
    expect(after.selectedPanelId).toBeNull();
    expect(after.thicknessMm).toBe(2.5);
    expect(after.materialSpec).toBe(before.materialSpec);
    expect(projectFromFileText(JSON.stringify(after)).foldModel).toEqual(after.foldModel);
    editor.undo();
    expect(editor.content).toEqual(before);
    editor.redo();
    expect(editor.content).toEqual(after);
    const operation = after.design!.operations.find(op => op.type === "OPERATION_ORIGAMI_SIMULATION") as OrigamiSimulationOperation;
    editor.execute("material.setThickness", { thicknessMm: 1.75 });
    editor.execute("pipeline.setCreaseAngle", { operationId: operation.id, edgeId: operation.foldingEdgeGroups[0].edgeIDs[0], angleDegrees: 30 });
    expect(Object.values(editor.content.foldModel!.keyframes[0].creaseAnglesDeg)).toEqual([30]);
    expect(editor.content.thicknessMm).toBe(1.75);
    editor.dispose();
  });

  it("filters guides before building topology, leaving a usable flat single panel", () => {
    const candidate = planDieline("flat.svg", net, { "#0000ff": "ignore" });
    expect(candidate).toMatchObject({ cuts: 4, creases: 0 });
    const result = replaceDieline(createMailerBoxProject(), "flat.svg", candidate);
    expect(result.foldModel!.facesVertices).toHaveLength(1);
    expect(result.foldModel!.keyframes).toHaveLength(0);
    expect(result.activeStepId).toBe("setup");
  });

  it("reports line ends trimmed outside closed panels", () => {
    const candidate = planDieline("overhang.svg", '<svg><rect width="10" height="20"/><path d="M20 20L40 40"/></svg>');
    expect(candidate).toMatchObject({ discarded: 1, cuts: 4, creases: 0 });
  });

  it("does not replace any part of a project on a failed import", () => {
    const editor = createProjectEditor(createMailerBoxProject());
    const original = editor.content;
    for (const text of ["bad", '<svg><path d="M0 0 L50 20"/></svg>', '<svg><path d="M0 0L0 0"/></svg>']) {
      const result = editor.execute("project.importDieline", { fileName: "invalid.svg", text });
      expect(result.ok).toBe(false);
      expect(editor.content).toBe(original);
      expect(editor.canUndo).toBe(false);
    }
    editor.dispose();
  });

  it("rebuilds the DXF model through the same physical drawing path", () => {
    const dxf = toDXF(fromSVG(net, { unit: "document", resolveGroups: true }));
    const plan = planDieline("drawing.DXF", dxf);
    expect(plan.fold.faces_edges).toHaveLength(2);
    expect(plan.width).toBeCloseTo(200);
    expect(plan.height).toBeCloseTo(100);
  });
});

describe("curved dielines", () => {
  it("keeps the bulge of a tab inside the preflight and UV bounds", () => {
    const source = `<svg width="100mm" height="100mm" viewBox="0 0 100 100">
      <path d="M0 30 C0 -10 100 -10 100 30 L100 100 H0 Z"/></svg>`;
    const plan = planDieline("tab.svg", source);
    expect(plan.height).toBeCloseTo(100);
    expect(plan.width).toBeCloseTo(100);
    expect(plan.fold.controlPoints_coords).toHaveLength(2);
    expect(Math.max(...plan.fold.vertices_uv!.map(uv => uv[1]))).toBeCloseTo(.7);
    expect(replaceDieline(createMailerBoxProject(), "tab.svg", plan).foldModel?.facesVertices).toHaveLength(1);
  });

  it("keeps four rounded carton corners in the new design", () => {
    const source = `<svg width="100mm" height="80mm" viewBox="0 0 100 80">
      <rect width="100" height="80" rx="10"/></svg>`;
    const plan = planDieline("round.svg", source);
    expect(plan.fold.controlPoints_coords).toHaveLength(8);
    expect(plan.fold.faces_edges).toHaveLength(1);
    expect(plan.width).toBeCloseTo(100);
    expect(plan.height).toBeCloseTo(80);
  });
});
