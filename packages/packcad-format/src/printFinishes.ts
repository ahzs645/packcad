/** Editable print treatment. Mask images are stored with the project so
 * reopening a draft, project JSON or PDF needs no external asset URLs. */
export type PrintSide = "front" | "back";
export const finishTypes = ["foil", "emboss", "deboss", "spot-uv", "soft-touch"] as const;
export type PrintFinish = {
  id: string;
  type: typeof finishTypes[number];
  area: "print" | "dark" | "light" | "mask";
  strength: number;
  enabled: boolean;
  inverted?: boolean;
  tint?: string;
  maskDataUrl?: string;
  maskName?: string;
};
export type PrintFinishes = Partial<Record<PrintSide, PrintFinish[]>>;

export const MAX_FINISH_LAYERS = 8;
export function checkFinishes(value: unknown): asserts value is PrintFinishes {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid print finishes.");
  for (const side of ["front", "back"] as const) {
    const layers = (value as PrintFinishes)[side];
    if (layers === undefined) continue;
    if (!Array.isArray(layers) || layers.length > MAX_FINISH_LAYERS) {
      throw new Error("Use up to eight finish layers per printed side.");
    }
    const ids = new Set<string>();
    for (const layer of layers) {
      if (!layer || typeof layer.id !== "string" || !layer.id || ids.has(layer.id)
          || !finishTypes.includes(layer.type) || !["print", "dark", "light", "mask"].includes(layer.area)
          || !Number.isFinite(layer.strength) || layer.strength < 0 || layer.strength > 1
          || typeof layer.enabled !== "boolean" || (layer.inverted !== undefined && typeof layer.inverted !== "boolean")
          || (layer.tint !== undefined && (typeof layer.tint !== "string" || !/^#[0-9a-f]{6}$/i.test(layer.tint)))
          || (layer.maskName !== undefined && typeof layer.maskName !== "string")) {
        throw new Error("Invalid " + side + " print finish.");
      }
      if ((layer.area === "mask" || layer.maskDataUrl !== undefined) &&
          (typeof layer.maskDataUrl !== "string" || !/^data:image\/(?:png|jpeg|webp);base64,[a-z0-9+/]+=*$/i.test(layer.maskDataUrl))) {
        throw new Error("Finish masks must be embedded PNG, JPEG or WebP images.");
      }
      ids.add(layer.id);
    }
  }
}
