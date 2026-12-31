import type { FoldModel, PackagingProject } from "@packcad/format";
import { getEnabledSourceArtwork } from "@packcad/format";

export type PanelArtworkPlacement = Pick<
  PackagingProject["artwork"],
  "panelIndex" | "x" | "y"
>;

/**
 * Resolve the uploaded override first, then fall back to source-backed PackCAD
 * artwork. Both are serializable strings (normally data URLs).
 */
export type ArtworkImageSources = {
  front: string | null;
  back: string | null;
  frontName: string | null;
  backName: string | null;
};

export function artworkImageSources(project: PackagingProject): ArtworkImageSources {
  const { imageDataUrl, imageName, backImageDataUrl, backImageName, sourceSides } = project.artwork;
  const legacyOverride = !sourceSides && (imageDataUrl || backImageDataUrl);
  const source = legacyOverride ? undefined : getEnabledSourceArtwork(project.design);
  const flipped = sourceSides === "flipped";
  const exterior = flipped ? source?.backArtwork : source?.frontArtwork;
  const interior = flipped ? source?.frontArtwork : source?.backArtwork;
  const exteriorName = flipped ? source?.backArtworkFilename : source?.frontArtworkFilename;
  const interiorName = flipped ? source?.frontArtworkFilename : source?.backArtworkFilename;
  const front = imageDataUrl || exterior;
  const back = backImageDataUrl || interior;
  const frontName = imageDataUrl ? imageName : exteriorName;
  const backName = backImageDataUrl ? backImageName : interiorName;
  return {
    front: front || back || null, back: back || front || null,
    frontName: (front ? frontName : backName) ?? null,
    backName: (back ? backName : frontName) ?? null,
  };
}

export function artworkImageSource(project: PackagingProject): string | null {
  return artworkImageSources(project).front;
}

/**
 * Convert a face selection into the legacy global UV-placement coordinates.
 *
 * Legacy applies offset `(-x / scale, -y / scale)` around texture centre
 * `(0.5, 0.5)`, so centring the image on a face means x/y are the face's UV
 * centroid relative to the atlas centre.
 */
export function artworkPlacementForFace(
  model: FoldModel,
  panelIndex: number,
): PanelArtworkPlacement | null {
  const loop = model.facesVertices[panelIndex];
  if (!loop?.length) return null;
  const uv = loop
    .map((vertexIndex) => model.verticesUv[vertexIndex])
    .filter((value): value is number[] => Boolean(value && value.length >= 2));
  if (uv.length === 0) return null;
  const centroid = uv.reduce(
    (sum, value) => [sum[0] + value[0], sum[1] + value[1]] as [number, number],
    [0, 0] as [number, number],
  );
  return {
    panelIndex,
    x: Math.max(-1, Math.min(1, centroid[0] / uv.length - 0.5)),
    y: Math.max(-1, Math.min(1, centroid[1] / uv.length - 0.5)),
  };
}

/** Keep the design's two large source images in a single place. Only the
 * overrides and a small source orientation flag belong on the placement. */
export function replaceArtwork(
  project: PackagingProject, side: "front" | "back", dataUrl: string | null, fileName: string | null,
): PackagingProject {
  const { artwork } = project;
  const legacy = !artwork.sourceSides && (artwork.imageDataUrl || artwork.backImageDataUrl);
  const update = side === "front"
    ? { imageDataUrl: dataUrl, imageName: fileName }
    : { backImageDataUrl: dataUrl, backImageName: fileName };
  return {
    ...project,
    artwork: {
      ...artwork,
      // A legacy single override supplied both sides. Keep its untouched side.
      ...(legacy ? {
        imageDataUrl: artwork.imageDataUrl || artwork.backImageDataUrl,
        imageName: artwork.imageDataUrl ? artwork.imageName : artwork.backImageName,
        backImageDataUrl: artwork.backImageDataUrl || artwork.imageDataUrl,
        backImageName: artwork.backImageDataUrl ? artwork.backImageName : artwork.imageName,
      } : {}),
      sourceSides: artwork.sourceSides ?? "normal",
      ...update,
    },
  };
}

export function flipArtwork(project: PackagingProject): PackagingProject {
  const { finishes, sourceSides, imageDataUrl, imageName, backImageDataUrl, backImageName } = project.artwork;
  const legacy = !sourceSides && (imageDataUrl || backImageDataUrl);
  return {
    ...project,
    artwork: {
      ...project.artwork,
      sourceSides: legacy ? undefined : sourceSides === "flipped" ? "normal" : "flipped",
      imageDataUrl: backImageDataUrl, imageName: backImageName,
      backImageDataUrl: imageDataUrl, backImageName: imageName,
      finishes: finishes && { front: finishes.back, back: finishes.front },
    },
  };
}
