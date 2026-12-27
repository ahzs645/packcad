// The written instructions as the viewer goes through them: which folding stages each one covers,
// what it says, and where the camera looks from.

import type { PackagingProject } from "@packcad/format";
import { cameraFromAngles } from "../illustration/camera";
import { DEFAULT_VIEW, planInstructions, stepInstruction, type InstructionStep } from "../illustration/instructionSteps";
import type { V3 } from "../render/foldSceneBuilder";

export type Guide = {
  steps: InstructionStep[];
  /** Where to look from at each folding stage, and at the finished model. */
  directions: Map<number | "final", V3>;
};

/** Null for a project with nothing to fold. */
export function guideFor(project: PackagingProject): Guide | null {
  const model = project.foldModel;
  if (!model?.keyframes.length) return null;
  // Only a rigid model can be folded ahead quickly enough to look for its best side here.
  const rigid = Boolean(model.rigidTimeline);
  const steps = planInstructions(project, rigid ? {} : { resting: DEFAULT_VIEW });
  const directions: Guide["directions"] = new Map();
  for (const step of steps) {
    // The camera stays where the reader has it unless the view was chosen, or planned from the folding.
    if (!rigid && !stepInstruction(project, step.moment.step)?.view) continue;
    const { toward } = cameraFromAngles(step.view);
    for (let stage = step.moment.step; stage <= step.lastStep; stage += 1) directions.set(stage, toward);
    if (step.moment.step === 0) directions.set("final", toward);
  }
  return { steps, directions };
}

/** The instruction a folding stage belongs to. */
export function guideIndex({ steps }: Pick<Guide, "steps">, stage: number): number {
  return Math.max(0, steps.findIndex(({ lastStep }) => stage <= lastStep));
}
