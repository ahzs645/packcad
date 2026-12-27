import { Icon } from "../components/Icon";
import type { FoldingPlayback } from "../model/foldingPlayback";
import { guideIndex, type Guide } from "./guide";

/** One written instruction at a time, folded in the view above it. */
export function GuidePanel({ guide, playback }: { guide: Guide; playback: FoldingPlayback }) {
  const { player, frame } = playback;
  const index = guideIndex(guide, frame.stepIndex);
  const step = guide.steps[index];
  const last = index === guide.steps.length - 1;
  const partWay = !player.playing && !player.finished && player.positions !== null;
  const show = (next: number): void => {
    const { moment, lastStep } = guide.steps[next];
    playback.playRange(moment.step, lastStep);
  };

  return (
    <section className="viewer-guide" aria-label="Folding instructions">
      <span className="viewer-guide-number" aria-hidden="true">{index + 1}</span>
      <div className="viewer-guide-copy" aria-live="polite">
        <small>Step {index + 1} of {guide.steps.length}</small>
        <h1>{step.title}</h1>
        <p>{step.text}</p>
      </div>
      <div className="viewer-guide-actions">
        <button type="button" disabled={index === 0} onClick={() => show(index - 1)}>
          <Icon name="chevron-left" size={16} />
          Back
        </button>
        {index > 0 ? (
          <button
            type="button"
            onClick={() => (player.playing ? playback.pause() : partWay ? playback.play() : show(index))}
          >
            <Icon name={player.playing ? "pause" : partWay ? "play" : "reset"} size={16} />
            {player.playing ? "Pause" : partWay ? "Continue" : "Show again"}
          </button>
        ) : null}
        <button type="button" className="primary" onClick={() => show(last ? 0 : index + 1)}>
          {last ? "Start over" : "Next"}
          {last ? null : <Icon name="chevron-right" size={16} />}
        </button>
      </div>
    </section>
  );
}
