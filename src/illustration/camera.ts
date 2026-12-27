// Where a drawing is seen from.

import { Vector3, type Camera, type OrthographicCamera } from "three";
import type { V3 } from "../render/foldSceneBuilder";
import type { P3 } from "./hiddenLine";

export type DrawingCamera = {
  right: V3;
  up: V3;
  /** From the subject toward the viewer. */
  toward: V3;
  target: V3;
  /** From the target to the eye; Infinity draws in parallel projection. */
  distance: number;
};

export type ViewAngles = { azimuth: number; elevation: number };

const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const minus = (a: V3): V3 => [-a[0], -a[1], -a[2]];

/**
 * A parallel view from two angles in degrees: azimuth 0 faces the front and 90 the right side. A
 * view from below is drawn with the package turned over, as it would be held, not hanging overhead.
 */
export function cameraFromAngles({ azimuth, elevation }: ViewAngles): DrawingCamera {
  const [a, e] = [(azimuth * Math.PI) / 180, (elevation * Math.PI) / 180];
  const right: V3 = [Math.cos(a), 0, -Math.sin(a)];
  const up: V3 = [-Math.sin(a) * Math.sin(e), Math.cos(e), -Math.cos(a) * Math.sin(e)];
  const toward: V3 = [Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e)];
  const over = elevation < 0;
  return { right: over ? minus(right) : right, up: over ? minus(up) : up, toward, target: [0, 0, 0], distance: Infinity };
}

/** The view angles that look along `toward`, to the nearest degree. */
export function anglesFromDirection(toward: V3): ViewAngles {
  const size = Math.hypot(...toward) || 1;
  const degrees = (radians: number): number => Math.round((radians * 180) / Math.PI);
  return {
    azimuth: (degrees(Math.atan2(toward[0], toward[2])) + 360) % 360,
    elevation: degrees(Math.asin(Math.max(-1, Math.min(1, toward[1] / size)))),
  };
}

/**
 * Projects a point: x right, y up, z toward the viewer. For a perspective view all three are
 * divided by the distance from the eye, z as well, which keeps every plane a plane and every
 * straight line straight; that is what hiddenLine.ts relies on.
 */
export function project(camera: DrawingCamera, point: V3): P3 {
  const local: V3 = [point[0] - camera.target[0], point[1] - camera.target[1], point[2] - camera.target[2]];
  const [x, y, z] = [dot(local, camera.right), dot(local, camera.up), dot(local, camera.toward)];
  if (!Number.isFinite(camera.distance)) return [x, y, z];
  const k = nearness(camera, point);
  return [x * k, y * k, (k - 1) * camera.distance];
}

/** How much larger than at the target this point is drawn: 1 in a parallel view. */
export function nearness(camera: DrawingCamera, point: V3): number {
  if (!Number.isFinite(camera.distance)) return 1;
  const local: V3 = [point[0] - camera.target[0], point[1] - camera.target[1], point[2] - camera.target[2]];
  // Nothing behind the eye can be drawn; the viewer keeps the package in front of it.
  return camera.distance / Math.max(camera.distance * 0.02, camera.distance - dot(local, camera.toward));
}

/** The viewport's own camera, as a drawing sees it. */
export function cameraFromViewport(camera: Camera, target: Vector3): DrawingCamera {
  camera.updateMatrixWorld();
  const [right, up, toward] = [new Vector3(), new Vector3(), new Vector3()];
  camera.matrixWorld.extractBasis(right, up, toward);
  const eye = new Vector3().setFromMatrixPosition(camera.matrixWorld);
  const distance = Math.max(1e-3, eye.clone().sub(target).dot(toward));
  const centre = eye.clone().addScaledVector(toward, -distance);
  const parallel = (camera as OrthographicCamera).isOrthographicCamera === true;
  return {
    right: right.toArray(), up: up.toArray(), toward: toward.toArray(), target: centre.toArray(),
    distance: parallel ? Infinity : distance,
  };
}
