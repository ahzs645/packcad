import { toGLTF } from "@atelier/io/three";
import { prepareSceneForPathTracing } from "@atelier/render";
import type { Object3D } from "three";
import { packageScene } from "./packageScene";

export function preparePackageExport(source: Object3D) {
  const scene = packageScene(source);
  // glTF cannot express the raster polygon bias used for the two print
  // surfaces. Share the still renderer's physical layer separation, inner
  // sheet handling, and omission of invisible material groups.
  return prepareSceneForPathTracing(scene);
}

export async function exportPackageModel(source: Object3D) {
  const prepared = preparePackageExport(source);
  try {
    return await toGLTF(prepared.scene);
  } finally {
    prepared.dispose();
  }
}
