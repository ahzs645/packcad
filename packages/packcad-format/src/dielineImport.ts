import { bounds, boundsUnion, cubicBounds } from "@atelier/geometry";
import { fromDXF, toSVG } from "@atelier/io";
import { buildFoldFromSegments, parseSvgSegments } from "./svgFold";
import { deriveFromDesign, type PackCadDesign, type ParsedFold, type OrigamiSimulationOperation, type ThicknessModifier } from "./packcadProject";
import { createProject, type PackagingProject } from "./packaging";

export type CreaseRole = "auto" | "M" | "V" | "ignore";
export type StrokeRoles = Record<string, CreaseRole>;
export interface DielinePlan {
  fold: ParsedFold;
  svg: string;
  strokes: string[];
  discarded: number;
  cuts: number;
  creases: number;
  minX: number;
  minY: number;
  width: number;
  height: number;
  fixed: number;
}

function netBounds(fold: ParsedFold) {
  const vec = ([x, y]: number[]) => ({ x, y });
  const points = fold.vertices_coords.map(vec);
  let box = bounds(points);
  const controls = fold.controlPoints_coords ?? [];
  for (const [a, b, first, second] of fold.edges_vertices) {
    if (first === undefined || second === undefined) continue;
    box = boundsUnion(box, cubicBounds({
      p0: points[a], c0: vec(controls[first]), c1: vec(controls[second]), p1: points[b],
    }));
  }
  const { minX, minY, maxX, maxY } = box;
  return { minX, minY, width: maxX - minX, height: maxY - minY };
}

/** Build and validate the candidate independently of the editor. Native
 * operation history and artwork cannot leak in from the previous net. */
export function planDieline(fileName: string, text: string, roles: StrokeRoles = {}): DielinePlan {
  let svg = text;
  if (/\.dxf$/i.test(fileName)) {
    const drawing = fromDXF(text);
    if (!drawing.polys.length) throw new Error("This DXF contains no usable outline.");
    svg = toSVG(drawing, { paddingMm: 0, precision: 6 });
  }
  if (!/<svg\b/i.test(svg) || !/<\/svg\s*>/i.test(svg)) {
    throw new Error("Choose an SVG or DXF containing a closed outline. Use Open Project for project files.");
  }
  const segments = parseSvgSegments(svg, true);
  if (segments.some(s => [s.a, s.b, ...(s.controls ?? [])].some(p => !Number.isFinite(p.x) || !Number.isFinite(p.y)))) {
    throw new Error("Some path coordinates are invalid.");
  }
  const strokes = [...new Set(segments.map(s => s.stroke || "unspecified"))];
  const included = segments.filter(s => roles[s.stroke || "unspecified"] !== "ignore");
  let discarded = 0;
  const fold = buildFoldFromSegments(included, [], {
    joinEnds: true,
    onDiscard: count => { discarded = count; },
    assign(stroke) {
      const role = roles[stroke || "unspecified"];
      return role === "M" || role === "V" ? role : "U";
    },
  });
  if (!fold.faces_edges.length) throw new Error("No closed panels found. Join the outline and check the stroke filters.");
  const counts = new Uint16Array(fold.edges_vertices.length);
  for (const face of fold.faces_edges) for (const index of face) ++counts[index];
  if (counts.some(count => count > 2 || count === 0)) throw new Error("Overlapping or disconnected edges need cleanup.");
  let cuts = 0;
  fold.edges_assignment = fold.edges_assignment.map((assignment, i) => {
    if (counts[i] === 1) { ++cuts; return "B"; }
    return assignment;
  });
  // Topology was welded in the importer's 72 dpi frame. Store the physical
  // coordinates, including all Bezier handles, in millimetres for editing.
  const mm = (point: number[]) => point.map(value => value === 0 ? 0 : value * 25.4 / 72);
  fold.vertices_coords = fold.vertices_coords.map(mm);
  fold.controlPoints_coords = fold.controlPoints_coords?.map(mm);
  fold.frame_unit = "mm";
  const { minX, minY, width, height } = netBounds(fold);
  if (!(width > 0 && height > 0 && Number.isFinite(width + height))) throw new Error("The outline has no usable area.");
  fold.vertices_uv = fold.vertices_coords.map(([x, y]) => [(x - minX) / width, (y - minY) / height]);
  // The largest panel is usually the base. Choose by polygon area, not the
  // number of edges (a small rounded tab can have many edges).
  let largest = -1, fixed = 0;
  for (const [index, edges] of fold.faces_edges.entries()) {
    const shared = (a: number, b: number) => fold.edges_vertices[a].slice(0, 2)
      .find(vertex => fold.edges_vertices[b].slice(0, 2).includes(vertex));
    const points = edges.map((edge, i) => {
      const vertex = shared(edge, edges[(i + 1) % edges.length]);
      if (vertex === undefined) throw new Error("A panel has an open edge.");
      return fold.vertices_coords[vertex];
    });
    const area = Math.abs(points.reduce((sum, [x, y], i) => {
      const [u, v] = points[(i + 1) % points.length];
      return sum + x * v - y * u;
    }, 0));
    if (area > largest) { fixed = index; largest = area; }
  }
  return { fold, svg, strokes, minX, minY, width, height, discarded, cuts, creases: counts.length - cuts, fixed };
}

function elementId(kind: number, index: number) {
  // Stable per-design ids match the paired vertex ids used by crease edits.
  return String(kind).padStart(8, "0") + "-0000-4000-8000-" + String(index).padStart(12, "0");
}

export function replaceDieline(
  project: PackagingProject,
  fileName: string,
  plan: DielinePlan,
  angle = 0,
): PackagingProject {
  if (!Number.isFinite(angle) || Math.abs(angle) > 180) throw new Error("Choose an initial angle from −180° to 180°.");
  const { fold, fixed, svg } = plan;
  const verticesAdded = fold.vertices_coords.map((_, i) => elementId(71, i));
  const facesAdded = fold.faces_edges.map((_, i) => elementId(72, i));
  const foldOp: OrigamiSimulationOperation = {
    id: elementId(73, 2), name: "Folding Keyframe 1", type: "OPERATION_ORIGAMI_SIMULATION",
    enabled: true, fixedVertexIDs: [], fixedFaceIDs: [facesAdded[fixed]], enforcePriorConstraints: true,
    foldingEdgeGroups: fold.edges_vertices.flatMap(([a, b], i) => fold.edges_assignment[i] === "B" ? [] : [{
      edgeIDs: [verticesAdded[a] + "-" + verticesAdded[b]], enabled: true,
      targetAngleDegrees: fold.edges_assignment[i] === "V" ? -angle : angle,
    }]),
  };
  const originalThickness = project.design?.modifiers.OPERATION_THICKNESS;
  const thickness: ThicknessModifier = {
    type: "OPERATION_THICKNESS", name: "Material thickness", id: elementId(73, 3), enabled: true,
    thickness: project.thicknessMm, materialType: project.materialSpec,
    thicknessOffsetDirection: originalThickness?.thicknessOffsetDirection ?? "THICKNESS_OFFSET_DIRECTION_BACK",
    materialRotationDegrees: originalThickness?.materialRotationDegrees ?? 0,
  };
  const design: PackCadDesign = {
    id: elementId(73, 0), name: fileName, units: "mm",
    operations: [
      { type: "OPERATION_IMPORT_SVG", id: elementId(73, 1), name: "Import dieline", filename: fileName,
        enabled: true, svgString: svg, preferredUnits: "mm", parsedFOLD: fold, verticesAdded, facesAdded },
      { type: "OPERATION_FOLDING_SETUP", id: "setup", name: "Folding Setup", enabled: true, fixedFaceID: facesAdded[fixed] },
      ...(plan.creases ? [foldOp] : []),
    ],
    modifiers: { OPERATION_THICKNESS: thickness },
  };
  const derived = deriveFromDesign(design);
  if (!derived.foldModel || !derived.foldModel.facesVertices.length) throw new Error("Cannot build a fold model for this outline.");
  return {
    ...project, ...derived,
    material: project.material, materialSpec: project.materialSpec, thicknessMm: project.thicknessMm,
    selectedPanelId: null, fixedPanelId: null, activeStepId: plan.creases && angle ? foldOp.id : "setup",
    artwork: createProject().artwork,
  };
}
