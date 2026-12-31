import { describe, expect, it } from "vitest";
import {
  BackSide, BufferGeometry, DoubleSide, Float32BufferAttribute,
  Group, Mesh, MeshStandardMaterial,
} from "three";
import { preparePackageExport } from "./exportModel";

function makePackage() {
  const root = new Group();
  const surface = new BufferGeometry();
  surface.setAttribute("position", new Float32BufferAttribute([
    0, 0, 0, 1, 0, 0, 0, 1, 0,
    0, 0, -0.02, 1, 0, -0.02, 0, 1, -0.02,
  ], 3));
  surface.setAttribute("normal", new Float32BufferAttribute([
    0, 0, 1, 0, 0, 1, 0, 0, 1,
    0, 0, 1, 0, 0, 1, 0, 0, 1,
  ], 3));
  surface.addGroup(0, 3, 0);
  surface.addGroup(3, 3, 1);
  const stock = new Mesh(surface, [
    new MeshStandardMaterial(),
    new MeshStandardMaterial({ side: BackSide }),
  ]);
  stock.name = "PackCAD stock";
  const ink = new MeshStandardMaterial({
    transparent: true, polygonOffset: true, polygonOffsetUnits: -1,
  });
  const reverse = ink.clone();
  reverse.side = BackSide;
  const print = new Mesh(surface, [ink, reverse]);
  print.name = "PackCAD print artwork";
  const guide = new Mesh(surface);
  guide.name = "PackCAD selected face tint";
  root.add(guide, stock, print);
  return { root, surface, print };
}

describe("package export", () => {
  it("separates both prints, preserves the inner sheet and excludes guides", () => {
    const { root, surface, print } = makePackage();
    const prepared = preparePackageExport(root);
    try {
      const mesh = (name: string) => prepared.scene.getObjectByName(name) as Mesh<BufferGeometry, MeshStandardMaterial>;
      const front = mesh("PackCAD print artwork [material 0]");
      const back = mesh("PackCAD print artwork [material 1]");
      expect(front.geometry.getAttribute("position").getZ(0)).toBeGreaterThan(0);
      expect(back.geometry.getAttribute("position").getZ(0)).toBeLessThan(-0.02);
      expect(mesh("PackCAD stock [material 1]").material.side).toBe(DoubleSide);
      expect(mesh("PackCAD selected face tint")).toBeUndefined();
    } finally {
      prepared.dispose();
    }
    expect(print.parent).toBe(root);
    expect(print.material[1]?.side).toBe(BackSide);
    expect(surface.getAttribute("position").getZ(0)).toBe(0);
    expect(surface.getAttribute("position").getZ(3)).toBeCloseTo(-0.02);
  });

  it("exports plain stock when print is absent or hidden", () => {
    const { root, print } = makePackage();
    print.visible = false;
    const prepared = preparePackageExport(root);
    try {
      expect(prepared.scene.getObjectByName("PackCAD print artwork [material 0]")).toBeUndefined();
      expect(prepared.scene.getObjectByName("PackCAD stock [material 0]")).toBeDefined();
    } finally {
      prepared.dispose();
    }
    expect(() => preparePackageExport(new Group())).toThrow("No package surface");
  });
});
