import {
  DEFAULT_PLACEMENT, DEFAULT_STILL_STUDIO_SETTINGS, fitRenderSize,
  studioPresets, validateTurntableOptions, type AspectRatio, type Dimensions,
  type StillStudioSettings, type StudioPlacement, type StudioPreset, type StudioView,
  type TurntableFormat,
} from "@atelier/render/studio";

export interface StudioSettings {
  mode: "still" | "turntable";
  size: Dimensions;
  ratio: AspectRatio;
  preset: StudioPreset | "custom";
  samples: number;
  bounces: number;
  denoise: boolean;
  exposure: number;
  rig: StillStudioSettings & { placement: StudioPlacement };
  view: StudioView;
  local: boolean;
  video: {
    format: TurntableFormat;
    fps: number;
    seconds: number;
    direction: "clockwise" | "counterclockwise";
  };
}

export const initialView: StudioView = {
  projection: "perspective", azimuth: 20, elevation: 20, zoom: 95, pan: [0, 0, 0],
};

export const initialSettings: StudioSettings = {
  mode: "still", size: { width: 1200, height: 900 }, ratio: "4:3",
  preset: "standard", samples: studioPresets.standard.samples, bounces: studioPresets.standard.bounces,
  denoise: true, exposure: 0.6, local: false,
  rig: { ...DEFAULT_STILL_STUDIO_SETTINGS, keyIntensity: 12, placement: { ...DEFAULT_PLACEMENT } },
  view: initialView,
  video: { format: "mp4", seconds: 4, fps: 24, direction: "clockwise" },
};

export function setOutputSize(settings: StudioSettings, side: keyof Dimensions, value: number, ratio = settings.ratio) {
  return { ratio, size: fitRenderSize({ ...settings.size, [side]: value }, ratio, side) };
}

export function videoProblem(settings: StudioSettings): string | null {
  if (settings.mode !== "turntable") return null;
  try {
    validateTurntableOptions({ ...settings.size, ...settings.video });
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : "Check the turntable size.";
  }
}

export const outputLabels = { png: "PNG", mp4: "MP4", gif: "GIF", frames: "ZIP" };
export type StudioOutput = {
  id: number;
  url: string;
  format: keyof typeof outputLabels;
  width: number;
  height: number;
  description: string;
  elapsed: number;
  bytes: number;
  settings: StudioSettings;
};

export function elapsedTime(ms: number) {
  const seconds = Math.floor(ms / 1000);
  return Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");
}
