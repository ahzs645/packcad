import type { Drawing } from "@atelier/io";
import type { FoldModel } from "@packcad/format";

export function millimetresPerUnit(unit: string): number {
  if (unit === "in") return 25.4;
  if (unit === "cm") return 10;
  if (unit === "px") return 25.4 / 72;
  return 1;
}

export function foldModelToDrawing(model: FoldModel): Drawing {
  const scale = millimetresPerUnit(model.coordinateUnit);
  const points = model.verticesCoords.map(([x, y]) => ({
    x: x * scale,
    y: y * scale,
  }));
  const xs = points.map((point) => point.x);
  const ys = points.map((point) => point.y);
  const foldLayers = model.assembly ? [
    { id: "mountain", name: "Mountain fold", style: { color: "#9b4428", width: 0.2, dashed: true } },
    { id: "valley", name: "Valley fold", style: { color: "#296681", width: 0.2, dashed: true } },
  ] : [];
  return {
    layers: [
      ...(model.seamLabels?.length ? [{ id: "seams", name: "Seam numbers", style: { color: "#235e55", width: 0.2 } }] : []),
      ...foldLayers,
      { id: "cut", name: "Cut", style: { color: "#111111", width: 0.3 } },
      {
        id: "crease",
        name: "Crease",
        style: { color: "#c83f36", width: 0.25, dashed: true },
      },
    ],
    // A flat ("F") crease is a soft bend the net leaves unscored, such as a locking tongue's.
    polys: model.edgesVertices.flatMap(([a, b], edgeIndex) => (
      model.edgesAssignment[edgeIndex] === "F" && model.edgeFaces[edgeIndex]?.length === 2 ? [] : [{
      pts: [points[a], points[b]],
      closed: false,
      layer: model.edgeFaces[edgeIndex]?.length === 1 ? "cut"
        : model.assembly && model.edgesAssignment[edgeIndex] === "M" ? "mountain"
        : model.assembly && model.edgesAssignment[edgeIndex] === "V" ? "valley" : "crease",
    }])),
    texts: (model.seamLabels ?? []).map(({ seam, label, x, y }) => ({
      text: label ?? String(seam), at: { x: x * scale, y: y * scale }, sizeMm: 2.8, layer: "seams",
    })),
    boundsMm: {
      minX: Math.min(...xs),
      minY: Math.min(...ys),
      maxX: Math.max(...xs),
      maxY: Math.max(...ys),
    },
  };
}
