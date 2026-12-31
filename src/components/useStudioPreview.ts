import { interactiveBudget } from "@atelier/core";
import { createStillPreview, type StillPreview } from "@atelier/render/studio";
import type { Viewport } from "@atelier/viewport";
import { useEffect, useLayoutEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import type { Object3D } from "three";
import { packageScene } from "../render/packageScene";
import type { StudioSettings } from "./studioSettings";

export function useStudioPreview(
  open: boolean, scene: Object3D | null, viewport: Viewport | null,
  settings: StudioSettings, setSettings: Dispatch<SetStateAction<StudioSettings>>,
) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const preview = useRef<StillPreview | null>(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");
  const { size, rig, exposure, view } = settings;
  const aspect = size.width / size.height;
  // Keep a new camera or slider value from rebuilding the frozen model and GPU context.
  const latest = useRef({ aspect, rig, exposure, view });
  useLayoutEffect(() => {
    const old = latest.current;
    latest.current = { aspect, rig, exposure, view };
    const current = preview.current;
    if (!current) return;
    if (old.rig === rig && old.exposure === exposure && old.aspect === aspect && current.view === view) return;
    current.update({ exposure, studioSettings: old.rig === rig ? undefined : rig, view, aspect });
  }, [aspect, rig, exposure, view]);

  useEffect(() => {
    setReady(false);
    setError("");
    const element = canvas.current;
    if (!open || !scene || !viewport || !element) return;
    try {
      const gl = viewport.renderer.getContext();
      const debug = gl.getExtension("WEBGL_debug_renderer_info");
      const { previewPixels } = interactiveBudget({
        cores: navigator.hardwareConcurrency,
        deviceMemory: (navigator as Navigator & { deviceMemory?: number }).deviceMemory,
        renderer: debug ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) : null,
      });
      const { view, aspect, exposure, rig } = latest.current;
      const current = createStillPreview({ scene: packageScene(scene), camera: viewport.camera.camera }, element, {
        view, aspect, exposure, studioSettings: rig,
        interactionPixels: previewPixels,
        onViewChange: view => setSettings(previous => ({ ...previous, view })),
      });
      preview.current = current;
      setReady(true);
      const observer = new ResizeObserver(([entry]) => {
        const rect = entry?.contentRect;
        if (rect && rect.width > 0 && rect.height > 0) current.resize(rect.width, rect.height);
      });
      observer.observe(element);
      return () => {
        observer.disconnect();
        current.dispose();
        preview.current = null;
      };
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  }, [open, viewport, scene, setSettings]);
  return { canvas, preview, ready, error };
}
