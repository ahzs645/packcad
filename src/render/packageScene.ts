import { Mesh, Scene, type Object3D } from "three";

/** Export the stock and print only. Editor lines, highlights and pickable
 * helpers share the same parent, but do not belong in a product model. */
export function packageScene(source: Object3D) {
  if (source.userData.printPending) throw new Error("Wait for the artwork and finishes to load.");
  if (source.userData.printError) throw new Error(source.userData.printError);
  const scene = new Scene();
  const group = source.clone(false);
  const stock = source.children.find(child => child.name === "PackCAD stock");
  if (!(stock instanceof Mesh)) throw new Error("No package surface to export.");
  group.add(stock.clone(false));
  const print = source.children.find(child => child.name === "PackCAD print artwork");
  if (print instanceof Mesh && print.visible) group.add(print.clone(false));
  scene.add(group);

  return scene;
}
