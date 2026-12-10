import type { FoldModel } from "./foldGeometry";

/** A registration point on a panel, in flat FOLD coordinates. Heading is
 * counter-clockwise from the sheet's x axis, in degrees. */
export type FaceMount = { faceID: string; point: [number, number]; heading: number };
export type PieceConnection = {
  id: string;
  name: string;
  moving: FaceMount;
  target: FaceMount;
  opposed: boolean;
  /** Clearance waypoints relative to the target mount, in the sheet's units. */
  approach?: Array<[number, number, number]>;
};
export type PieceAssembly = {
  pieces: Array<{ name: string; rootFaceID: string }>;
  connections: PieceConnection[];
};
export type FoldAssembly = {
  pieces: Array<{ name: string; root: number; vertices: number[] }>;
  connections: Array<PieceConnection & { movingPiece: number; targetPiece: number }>;
};

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function mount(value: unknown): FaceMount {
  if (!record(value) || typeof value.faceID !== "string" || !Array.isArray(value.point)
    || value.point.length !== 2 || !value.point.every(Number.isFinite) || !Number.isFinite(value.heading)) {
    throw new Error("Invalid assembly registration point.");
  }
  return { faceID: value.faceID, point: [value.point[0], value.point[1]], heading: Number(value.heading) };
}

export function parsePieceAssembly(raw: unknown): PieceAssembly {
  if (!record(raw) || !Array.isArray(raw.pieces) || !Array.isArray(raw.connections)) {
    throw new Error("Invalid PackCAD piece assembly.");
  }
  const pieces = raw.pieces.map((piece: unknown) => {
    if (!record(piece) || typeof piece.name !== "string" || typeof piece.rootFaceID !== "string") {
      throw new Error("Each assembly piece needs a name and root panel.");
    }
    return { name: piece.name, rootFaceID: piece.rootFaceID };
  });
  const connections = raw.connections.map((item: unknown) => {
    if (!record(item) || typeof item.id !== "string" || typeof item.name !== "string"
      || typeof item.opposed !== "boolean") throw new Error("Invalid piece connection.");
    let approach: PieceConnection["approach"];
    if (item.approach !== undefined) {
      if (!Array.isArray(item.approach)) throw new Error("Invalid assembly approach path.");
      approach = item.approach.map((p: unknown) => {
        if (!Array.isArray(p) || p.length !== 3 || !p.every(Number.isFinite)) throw new Error("Invalid assembly waypoint.");
        return [p[0], p[1], p[2]];
      });
    }
    return { id: item.id, name: item.name, moving: mount(item.moving), target: mount(item.target),
      opposed: item.opposed, ...(approach ? { approach } : {}) };
  });
  return { pieces, connections };
}

/** One rigid hinge tree per cutout. Reject ambiguous ownership and mounts while
 * opening the file, before a worker or playback starts moving vertices. */
export function resolvePieceAssembly(model: FoldModel, assembly: PieceAssembly): FoldAssembly {
  const owner = new Map<number, number>();
  const vertexOwner = new Map<number, number>();
  const pieces = assembly.pieces.map(({ name, rootFaceID }, index) => {
    const root = model.facesIDs.indexOf(rootFaceID);
    if (root < 0 || owner.has(root)) throw new Error(`Invalid root panel for ${name}.`);
    const faces = [root];
    const vertices = new Set<number>();
    owner.set(root, index);
    for (const face of faces) {
      for (const vertex of model.facesVertices[face]) {
        if (vertexOwner.has(vertex) && vertexOwner.get(vertex) !== index) throw new Error("Cutouts share a vertex.");
        vertices.add(vertex);
        vertexOwner.set(vertex, index);
      }
      for (const edge of model.facesEdges[face]) {
        for (const neighbor of model.edgeFaces[edge]) {
          if (owner.has(neighbor)) continue;
          owner.set(neighbor, index);
          faces.push(neighbor);
        }
      }
    }
    return { name, root, vertices: [...vertices] };
  });
  if (owner.size !== model.facesVertices.length) throw new Error("Every cutout needs a root panel.");
  const parents = new Map<number, number>();
  const ids = new Set<string>();
  const connections = assembly.connections.map((item) => {
    const movingPiece = owner.get(model.facesIDs.indexOf(item.moving.faceID));
    const targetPiece = owner.get(model.facesIDs.indexOf(item.target.faceID));
    if (movingPiece === undefined || targetPiece === undefined || parents.has(movingPiece) || ids.has(item.id)) {
      throw new Error(`Invalid or duplicate connection: ${item.name}.`);
    }
    for (let ancestor: number | undefined = targetPiece; ancestor !== undefined; ancestor = parents.get(ancestor)) {
      if (ancestor === movingPiece) throw new Error(`Connection would create a cycle: ${item.name}.`);
    }
    parents.set(movingPiece, targetPiece);
    ids.add(item.id);
    return { ...item, movingPiece, targetPiece };
  });
  if (model.keyframes.some((step) => step.connectionIDs?.some((id) => !ids.has(id)))) {
    throw new Error("A folding chapter refers to an unknown connection.");
  }
  return { pieces, connections };
}
