import { describe, expect, it } from "vitest";
import { studioPresets } from "@atelier/render/studio";
import { elapsedTime, initialSettings, setOutputSize, videoProblem } from "./studioSettings";

describe("PackCAD studio settings", () => {
  it("opens a 1200 × 900 standard still with the shared preset", () => {
    expect(initialSettings).toMatchObject({
      mode: "still", ratio: "4:3", size: { width: 1200, height: 900 },
      local: false, preset: "standard", samples: studioPresets.standard.samples,
      bounces: studioPresets.standard.bounces, denoise: studioPresets.standard.denoise,
    });
    expect(initialSettings.view.projection).toBe("perspective");
    expect(studioPresets.screenshot.method).toBe("screenshot");
    expect(studioPresets.test.samples).toBeLessThan(studioPresets.standard.samples);
    expect(studioPresets.high.samples).toBeGreaterThan(studioPresets.standard.samples);
  });

  it("reframes for an edited side and remembers the other side for Custom", () => {
    expect(setOutputSize(initialSettings, "height", 1080, "16:9").size).toEqual({ width: 1920, height: 1080 });
    expect(setOutputSize(initialSettings, "width", 600, "Custom").size).toEqual({ width: 600, height: 900 });
    expect(setOutputSize(initialSettings, "width", 450, "9:16").size).toEqual({ width: 450, height: 800 });
  });

  it("reports format constraints before exporting without blocking large stills", () => {
    const settings = { ...initialSettings, mode: "turntable" as const };
    expect(videoProblem(settings)).toBeNull();
    const size = { width: 1201, height: 900 };
    expect(videoProblem({ ...settings, size })).toMatch(/even/);
    expect(videoProblem({ ...settings, size, video: { ...settings.video, format: "gif" } })).toBeNull();
    expect(videoProblem({ ...initialSettings, size: { width: 4096, height: 4096 } })).toBeNull();
    expect(elapsedTime(123456)).toBe("2:03");
  });
});
