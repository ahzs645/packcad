import { describe, expect, it } from "vitest";
import { cameraFromAngles } from "../illustration/camera";
import { createPackCadSampleProject } from "../model/sampleLibrary";
import { readViewerOptions } from "./embedProtocol";
import { guideFor, guideIndex } from "./guide";

describe("the viewer's written instructions", () => {
  it("covers every folding stage once, each seen from its own instruction's view", () => {
    const project = createPackCadSampleProject("canada-post-mailbox");
    const guide = guideFor(project)!;
    expect(project.foldingSteps.map((_, stage) => guideIndex(guide, stage))).toEqual([0, 1, 2, 3, 4, 4, 4, 5, 5, 6, 6, 6]);
    expect([...guide.directions.keys()].sort()).toEqual([...project.foldingSteps.keys(), "final"].sort());
    const floor = guide.steps[6];
    expect(guide.directions.get(10)).toEqual(cameraFromAngles(floor.view).toward);
    // The floor is closed from underneath, and the finished box seen from above again.
    expect(guide.directions.get(10)![1]).toBeLessThan(0);
    expect(guide.directions.get("final")![1]).toBeGreaterThan(0);
  });

  it("leaves the camera alone for a softly folding model that sets no views", () => {
    const guide = guideFor(createPackCadSampleProject("curved-box"))!;
    expect(guide.steps.length).toBeGreaterThan(1);
    expect(guide.directions.size).toBe(0);
  });

  it("opens a guided page on the flat sheet unless it names a stage", () => {
    expect(readViewerOptions("?guide=1")).toMatchObject({ guide: true, step: "setup" });
    expect(readViewerOptions("?guide=1&step=3")).toMatchObject({ guide: true, step: "3" });
    expect(readViewerOptions("")).toMatchObject({ guide: false, step: "final" });
  });
});
