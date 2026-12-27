import type { PackagingProject, StepInstruction } from "@packcad/format";
import { useMemo } from "react";
import type { ViewAngles } from "../illustration/camera";
import { stepPage } from "../illustration/instructionPages";
import { DEFAULT_POSE, describeKeyframe, stepInstruction } from "../illustration/instructionSteps";
import { pageToSvg } from "../illustration/svg";
import { Icon } from "./Icon";

/** What the printed instructions say and show for one folding step, with its drawing. */
export function InstructionEditor({ project, stepIndex, operationId, onChange, onCaptureView }: {
  project: PackagingProject;
  stepIndex: number;
  operationId: string;
  onChange: (operationId: string, patch: Partial<StepInstruction>) => void;
  onCaptureView: () => ViewAngles | null;
}) {
  const { design, foldModel: model } = project;
  const instruction = useMemo(() => stepInstruction(project, stepIndex) ?? {},
    // The active step's angle changes on every played frame; the instructions do not.
    [design, model, stepIndex]);
  const preview = useMemo(() => {
    // Only a hinged model can be drawn as fast as someone types.
    if (!model?.rigidTimeline) return null;
    const page = stepPage(project, stepIndex, { width: 80, height: 60 });
    return page && `data:image/svg+xml,${encodeURIComponent(pageToSvg(page))}`;
  }, [design, model, stepIndex]);
  if (!model) return null;
  const change = (patch: Partial<StepInstruction>): void => onChange(operationId, patch);
  const setup = stepIndex === 0;
  const { view, pose = DEFAULT_POSE } = instruction;

  return (
    <div className="inspector-card keyframe-editor instruction-editor">
      <div className="card-heading">
        <Icon name="layout" size={15} />
        <strong>Printed Instruction</strong>
      </div>
      {preview ? <img className="instruction-preview" src={preview} alt="How this step is drawn" /> : null}
      {setup ? null : (
        <label className="checkbox-label">
          <input type="checkbox" checked={instruction.combine ?? false}
            onChange={(event) => change({ combine: event.target.checked })} />
          Draw as part of the step before
        </label>
      )}
      {instruction.combine && !setup ? null : (
        <>
          <label>
            Heading
            <input type="text" value={instruction.title ?? ""}
              placeholder={setup ? "Cut and score" : project.foldingSteps[stepIndex]?.label}
              onChange={(event) => change({ title: event.target.value })} />
          </label>
          <label>
            Text
            <textarea rows={4} value={instruction.text ?? ""}
              placeholder={setup ? "Print at 100%. Score the dashed lines, then cut along the solid ones." : describeKeyframe(model, stepIndex - 1)}
              onChange={(event) => change({ text: event.target.value })} />
          </label>
          {setup ? null : (
            <label>
              Drawn {Math.round(pose * 100)}% through the step
              <input type="range" min="0" max="100" value={Math.round(pose * 100)}
                onChange={(event) => change({ pose: event.target.valueAsNumber / 100 })} />
            </label>
          )}
          <div className="instruction-view">
            <span>
              {setup ? "Finished view" : "View"}: {view ? `${view.azimuth}° round, ${view.elevation}° up` : "automatic"}
            </span>
            <button type="button" className="link-button" onClick={() => {
              const captured = onCaptureView();
              if (captured) change({ view: captured });
            }}>
              Use 3D view
            </button>
            {view ? (
              <button type="button" className="link-button" onClick={() => change({ view: undefined })}>Automatic</button>
            ) : null}
          </div>
          {setup ? null : (
            <label className="checkbox-label">
              <input type="checkbox" checked={instruction.closeUp ?? false}
                onChange={(event) => change({ closeUp: event.target.checked })} />
              Close-up of the moving panels
            </label>
          )}
        </>
      )}
    </div>
  );
}
