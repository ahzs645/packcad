import type { FinishMaps, SurfaceLayer } from "@atelier/render/finishes";
import type { PrintFinish } from "@packcad/format";
import { useEffect, useState } from "react";
import type { Texture } from "three";

async function readLayer(layer: PrintFinish): Promise<SurfaceLayer> {
  const { area, type, strength, inverted, tint, maskDataUrl } = layer;
  let mask: HTMLImageElement | undefined;
  if (area === "mask" && maskDataUrl) {
    mask = new Image();
    mask.src = maskDataUrl;
    await mask.decode();
  }
  return { area, type, strength, inverted, tint, mask };
}

type Baked = { texture: Texture; layers: PrintFinish[]; maps?: FinishMaps; error?: string };

export function usePrintFinish(texture: Texture | null, layers?: PrintFinish[]) {
  const [result, setResult] = useState<Baked | null>(null);
  const active = layers?.some(layer => layer.enabled && layer.strength > 0);
  useEffect(() => {
    if (!texture || !active || !layers) { setResult(null); return; }
    const controller = new AbortController();
    const { signal } = controller;
    let owned: FinishMaps | undefined;
    const render = async () => {
      const [{ createFinishMaps }, stack] = await Promise.all([
        import("@atelier/render/finishes"),
        Promise.all(layers.filter(layer => layer.enabled && layer.strength > 0).map(readLayer)),
      ]);
      if (signal.aborted) return;
      const maps = await createFinishMaps(texture, stack, { signal });
      if (signal.aborted) { maps.dispose(); return; }
      owned = maps;
      setResult({ texture, layers, maps });
    };
    // Coalesce input while dragging. Never publish a bake for a previous side or undo state.
    const timer = window.setTimeout(() => void render().catch(error => {
      if (!signal.aborted) setResult({ texture, layers, error: error instanceof Error ? error.message : String(error) });
    }), 80);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
      owned?.dispose();
    };
  }, [texture, layers, active]);
  const current = result && result.texture === texture && result.layers === layers ? result : null;
  return { material: current?.maps?.material, pending: Boolean(active && texture && !current), error: current?.error };
}
