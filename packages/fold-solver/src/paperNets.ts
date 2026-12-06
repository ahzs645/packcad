import {
  packCadProjectToProject,
  type OrigamiSimulationOperation,
  type PackCadProjectFile,
  type PackagingProject,
  type ParsedFold,
  type ThicknessModifier,
} from "@packcad/format";
import paperNets from "./fixtures/paperNets.json";

function edgeKey(a: number, b: number): string {
  return a < b ? `${a}:${b}` : `${b}:${a}`;
}

function uuid(kind: number, index: number): string {
  return `${String(kind).padStart(8, "0")}-0000-4000-8000-${String(index).padStart(12, "0")}`;
}

export const paperNetSamples = paperNets.map(({ id, name, category, faces }) => ({
  id,
  name,
  category: category === "packaging" ? "packaging" as const : "paper-solids" as const,
  panelCount: faces.length,
}));

export function createPaperNetProject(sampleId: string): PackagingProject {
  const sampleIndex = paperNets.findIndex((item) => item.id === sampleId);
  const net = paperNets[sampleIndex];
  if (!net) throw new Error(`Unknown PackCAD paper net: ${sampleId}`);

  const edges: number[][] = [];
  const indexByEdge = new Map<string, number>();
  const facesEdges = net.faces.map((face) => face.map((a, index) => {
    const b = face[(index + 1) % face.length];
    const key = edgeKey(a, b);
    const existing = indexByEdge.get(key);
    if (existing !== undefined) return existing;
    const edge = edges.length;
    edges.push([a, b]);
    indexByEdge.set(key, edge);
    return edge;
  }));
  const hingeKeys = new Set(net.hinges.flatMap(({ edges }) => edges.map(([a, b]) => edgeKey(a, b))));
  const verticesAdded = net.points.map((_, index) => uuid(30, index));
  const facesAdded = net.faces.map((_, index) => uuid(31, index));
  const width = Math.max(...net.points.map(([x]) => x));
  const height = Math.max(...net.points.map(([, y]) => y));
  const margin = 5;
  const cut = "#222222";
  const crease = "#cc2222";
  const lines = edges.map(([a, b]) => {
    const [x1, y1] = net.points[a];
    const [x2, y2] = net.points[b];
    const fold = hingeKeys.has(edgeKey(a, b));
    return `  <line x1="${x1 + margin}" y1="${height - y1 + margin}" x2="${x2 + margin}" y2="${height - y2 + margin}" stroke="${fold ? crease : cut}"${fold ? ' stroke-dasharray="2 1"' : ""}/>`;
  });
  const pageWidth = width + margin * 2;
  const pageHeight = height + margin * 2;
  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${pageWidth}mm" height="${pageHeight}mm" viewBox="0 0 ${pageWidth} ${pageHeight}" stroke-width="0.28">`,
    `  <title>${net.name}</title>`,
    ...lines,
    "</svg>",
  ].join("\n");

  const parsedFOLD: ParsedFold = {
    file_spec: 1.2,
    file_creator: "PackCAD",
    file_classes: ["singleModel"],
    frame_classes: ["creasePattern"],
    frame_attributes: ["2D"],
    frame_unit: "mm",
    vertices_coords: net.points,
    edges_vertices: edges,
    edges_assignment: edges.map(([a, b]) => hingeKeys.has(edgeKey(a, b)) ? "U" : "B"),
    faces_edges: facesEdges,
    faces_edges_orientation: net.faces.map((face, faceIndex) =>
      face.map((vertex, local) => edges[facesEdges[faceIndex][local]][0] === vertex)),
    vertices_uv: net.points.map(([x, y]) => [x / width, y / height]),
  };
  const foldingOp: OrigamiSimulationOperation = {
    id: uuid(32, 2),
    name: "Fold panels",
    type: "OPERATION_ORIGAMI_SIMULATION",
    enabled: true,
    foldingEdgeGroups: net.hinges.map(({ angle, edges }) => ({
      targetAngleDegrees: angle,
      edgeIDs: edges.map(([a, b]) => `${verticesAdded[a]}-${verticesAdded[b]}`),
      enabled: true,
    })),
    fixedFaceIDs: [facesAdded[0]],
    fixedVertexIDs: [],
    enforcePriorConstraints: true,
  };
  const thickness: ThicknessModifier = {
    id: uuid(32, 3),
    name: "Material Thickness",
    type: "OPERATION_THICKNESS",
    enabled: true,
    materialType: "MATERIAL_KRAFT_PAPERBOARD",
    thickness: 0.2,
    thicknessOffsetDirection: "THICKNESS_OFFSET_DIRECTION_BACK",
    materialRotationDegrees: 0,
  };
  const file: PackCadProjectFile = {
    app_version: "0.1.0",
    app_id: "PACKCAD_MOCKUP",
    design: {
      id: uuid(33, sampleIndex),
      name: net.name,
      units: "mm",
      operations: [
        {
          id: uuid(32, 0),
          type: "OPERATION_IMPORT_SVG",
          name: "Import dieline",
          enabled: true,
          filename: `${net.id}.svg`,
          svgString: svg,
          preferredUnits: "mm",
          filters: [
            { style: { key: "stroke", value: crease, tolerance: 0.05 }, assignment: "U" },
            { style: { key: "stroke", value: cut, tolerance: 0.05 }, assignment: "B" },
          ],
          parsedFOLD,
          verticesAdded,
          facesAdded,
        },
        {
          id: uuid(32, 1),
          type: "OPERATION_FOLDING_SETUP",
          name: "Folding Setup",
          enabled: true,
          fixedFaceID: facesAdded[0],
        },
        foldingOp,
      ],
      modifiers: { OPERATION_THICKNESS: thickness },
    },
  };
  const project = packCadProjectToProject(file);
  if (project.foldModel) project.foldModel.rigidTimeline = true;
  return project;
}
