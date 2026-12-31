import {
  BackSide,
  Color,
  DoubleSide,
  FrontSide,
  MeshBasicMaterial,
  MeshStandardMaterial,
  MeshPhysicalMaterial,
  type MeshPhysicalMaterialParameters,
  type Texture,
} from "three";
import type { ViewMode } from "@packcad/format";

export type FoldSceneMaterials = [
  front: MeshStandardMaterial | MeshBasicMaterial,
  back: MeshStandardMaterial | MeshBasicMaterial,
  edge: MeshStandardMaterial | MeshBasicMaterial,
  closedSeamCap: MeshStandardMaterial | MeshBasicMaterial,
  frontBend: MeshStandardMaterial | MeshBasicMaterial,
  backBend: MeshStandardMaterial | MeshBasicMaterial,
];

export type FoldSceneMaterialLayers = {
  base: FoldSceneMaterials;
  artwork: FoldSceneMaterials | null;
};

/**
 * Packager renders the fold shell directly. GTAO's replacement render pass can
 * fully occlude a thin, upright multi-material panel even though its material
 * and texture are valid, so the port keeps the reference's direct-render path.
 */
export const FOLD_SCENE_POST_PROCESSING = false;

type FoldSceneMaterialOptions = {
  viewMode: ViewMode;
  technical: boolean;
  showArtwork: boolean;
  useFaceColors: boolean;
  faceTexture: Texture | null;
  frontArtworkTexture: Texture | null;
  backArtworkTexture: Texture | null;
  frontFinish?: MeshPhysicalMaterialParameters;
  backFinish?: MeshPhysicalMaterialParameters;
  edgeTexture: Texture | null;
  edgeFallbackColor: string;
};

export function createFoldSceneMaterials({
  viewMode,
  technical,
  showArtwork,
  useFaceColors,
  faceTexture,
  frontArtworkTexture,
  backArtworkTexture,
  frontFinish,
  backFinish,
  edgeTexture,
  edgeFallbackColor,
}: FoldSceneMaterialOptions): FoldSceneMaterialLayers {
  const faceMap = technical || useFaceColors ? null : faceTexture;
  // PackCAD composites the stock bitmap into a white albedo surface. Applying
  // the catalog's beige swatch as a second multiplier darkens the exact same
  // JPEG and is especially visible on chipboard.
  const faceColor = new Color(
    technical
      ? "#f1f1f1"
      : faceMap || useFaceColors
        ? "#ffffff"
        : edgeFallbackColor,
  );
  const baseFrontMaterial = viewMode === "2d"
    ? new MeshBasicMaterial({
        color: faceColor,
        map: faceMap,
        vertexColors: !technical && useFaceColors,
        wireframe: technical,
        side: FrontSide,
      })
    : new MeshStandardMaterial({
        color: faceColor,
        map: faceMap,
        roughness: technical ? 0.96 : 0.9,
        metalness: 0,
        vertexColors: !technical && useFaceColors,
        wireframe: technical,
        side: FrontSide,
      });
  const baseBackMaterial = baseFrontMaterial.clone();
  baseBackMaterial.side = BackSide;
  // PackCAD's GraphVisSideBand is an untinted white MeshStandardMaterial: the
  // sideband bitmap alone supplies the kraft cut-surface colour. (Its earlier
  // "dark brown seam" impression came from fold-hinge rims wrongly wearing this
  // material — rims now wrap the face sheet instead.) The source also offsets
  // the band behind the printed faces to avoid grazing-angle z-fighting; it can
  // use FrontSide because its graph windings are normalized, while FOLD cut
  // edges have no guaranteed orientation, so the band stays double-sided here.
  const cutEdgeColor = new Color(
    technical ? "#f1f1f1" : edgeTexture ? "#ffffff" : edgeFallbackColor,
  );
  // FrontSide like the source's GraphVisSideBand: with true outward normals a
  // cut face tucked inside a double-wall slot turns away from the light rig
  // and falls to ambient, reading as the source's dark cavity. DoubleSide
  // flipped the normals per fragment and lit those faces fully.
  const baseEdgeMaterial = new MeshStandardMaterial({
    color: cutEdgeColor,
    map: technical ? null : edgeTexture,
    roughness: technical ? 0.96 : 1,
    metalness: 0,
    wireframe: technical,
    side: FrontSide,
    polygonOffset: true,
    polygonOffsetFactor: 1,
    polygonOffsetUnits: 1,
  });
  const closedSeamCapMaterial = new MeshStandardMaterial({
    // A double-wall terminal rail is closed by one continuous cut face, same
    // white-times-flute treatment as the individual sidebands.
    color: cutEdgeColor.clone(),
    map: technical ? null : edgeTexture,
    roughness: technical ? 0.96 : 1,
    metalness: 0,
    wireframe: technical,
    side: DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: 1,
    polygonOffsetUnits: 1,
  });

  // PackCAD wraps the sheet itself around each fold hinge, so a bend shows the
  // adjoining face's stock and print, not the cut-edge sideband. A bend's
  // winding flips with the fold's mountain/valley direction, so unlike the
  // sheets these stay double-sided.
  const frontBendMaterial = baseFrontMaterial.clone();
  frontBendMaterial.side = DoubleSide;
  const backBendMaterial = baseBackMaterial.clone();
  backBendMaterial.side = DoubleSide;

  const base: FoldSceneMaterials = [
    baseFrontMaterial,
    baseBackMaterial,
    baseEdgeMaterial,
    closedSeamCapMaterial,
    frontBendMaterial,
    backBendMaterial,
  ];
  if (technical || !showArtwork || !frontArtworkTexture) {
    return { base, artwork: null };
  }

  // Artwork is a print layer, not the board itself. In particular, the live
  // MailerBox interior PNG has a transparent background so corrugated stock
  // must remain visible beneath it. Rendering it as the only face map turned
  // those transparent pixels into a solid navy back face and exposed that
  // colour as a false strip along every cut edge.
  const artworkOptions = {
    color: "#ffffff",
    map: frontArtworkTexture,
    transparent: true,
    alphaTest: 0.01,
    depthWrite: false,
    // The print shares its board's triangles exactly, so a constant bias is
    // enough to win against it. No slope factor: that bias grows toward grazing
    // angles until it exceeds the board-thickness gap to a glued inside tab,
    // whose print then shows through the wall at corners.
    polygonOffset: true,
    polygonOffsetFactor: 0,
    polygonOffsetUnits: -1,
    side: FrontSide,
  } as const;
  const printMaterial = (map: Texture | null, finish?: MeshPhysicalMaterialParameters) => {
    if (viewMode === "2d") return new MeshBasicMaterial(artworkOptions);
    const options = { ...artworkOptions, map, roughness: 0.9, metalness: 0 };
    return finish ? new MeshPhysicalMaterial({ ...options, ...finish }) : new MeshStandardMaterial(options);
  };
  const artworkFrontMaterial = printMaterial(frontArtworkTexture, frontFinish);
  const artworkBackMaterial = printMaterial(backArtworkTexture, backFinish);
  artworkBackMaterial.side = BackSide;
  const hiddenArtworkEdgeMaterial = new MeshStandardMaterial({ visible: false });
  // Print wraps around a fold with the sheet, so bends carry their side's
  // artwork too (double-sided for the same winding reason as the base bends).
  const artworkFrontBendMaterial = artworkFrontMaterial.clone();
  artworkFrontBendMaterial.side = DoubleSide;
  const artworkBackBendMaterial = artworkBackMaterial.clone();
  artworkBackBendMaterial.side = DoubleSide;
  // The path tracer has no raster polygon offset. Keep the physical print
  // separation direction on each material so its scene-preparation pass can
  // move exterior and interior layers to opposite sides of the same sheet.
  artworkFrontMaterial.userData.atelierLayerOffsetDirection = 1;
  artworkBackMaterial.userData.atelierLayerOffsetDirection = -1;
  artworkFrontBendMaterial.userData.atelierLayerOffsetDirection = 1;
  artworkBackBendMaterial.userData.atelierLayerOffsetDirection = -1;
  const artwork: FoldSceneMaterials = [
    artworkFrontMaterial,
    artworkBackMaterial,
    hiddenArtworkEdgeMaterial,
    hiddenArtworkEdgeMaterial,
    artworkFrontBendMaterial,
    artworkBackBendMaterial,
  ];

  return { base, artwork };
}
