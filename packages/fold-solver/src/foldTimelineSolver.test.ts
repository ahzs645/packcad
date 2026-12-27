import { describe, expect, it } from "vitest";
import { solveFoldTimeline } from "./foldTimelineSolver";
import { createMilkCartonProject } from "./sample";

describe("iterative timeline", () => {
  it("reaches the same shape from an earlier solved stage as from the flat sheet", () => {
    const [visited, fresh] = [createMilkCartonProject().foldModel!, createMilkCartonProject().foldModel!];
    solveFoldTimeline(visited, 1, 180);
    solveFoldTimeline(visited, 3, 180);
    solveFoldTimeline(visited, 2, 40);
    expect(solveFoldTimeline(visited, 4, 50)).toEqual(solveFoldTimeline(fresh, 4, 50));
  });
});
