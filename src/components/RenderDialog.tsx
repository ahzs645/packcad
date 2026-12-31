import {
  RenderCancelledError, renderStudio, renderTurntable, studioViews,
  type StillRenderProgress, type StudioBackend,
} from "@atelier/render/studio";
import type { PackagingProject } from "@packcad/format";
import type { Viewport } from "@atelier/viewport";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Object3D } from "three";
import { artworkImageSource } from "../model/artworkPlacement";
import { PrintFinishes, type PrintFinishesProps } from "./PrintFinishes";
import { Icon } from "./Icon";
import { StudioControls } from "./StudioControls";
import { StudioGallery, StudioResult } from "./StudioGallery";
import { elapsedTime, initialSettings, initialView, videoProblem, type StudioOutput, type StudioSettings } from "./studioSettings";
import { useStudioPreview } from "./useStudioPreview";
import "./renderStudio.css";

interface RenderDialogProps {
  open: boolean;
  blockedBy: string | null;
  viewport: Viewport | null;
  sceneObject: Object3D | null;
  projectName: string;
  project: PackagingProject;
  showArtwork: boolean;
  onSetFinishes: PrintFinishesProps["onChange"];
  onClose: () => void;
}

interface Job {
  cancel: AbortController;
  finish: AbortController;
  start: number;
}

function progressLabel(progress: StillRenderProgress | null, video: boolean): string {
  if (!progress || progress.stage === "preparing") return "Preparing scene";
  if (progress.stage === "denoising") return "Denoising image";
  if (progress.stage === "complete") return "Finishing export";
  return (video ? "Frame " : "Sample ") + progress.sample + " of " + progress.samples;
}

function RenderProgress({ job, backend, progress, video }: {
  job: Job; backend: StudioBackend | null; progress: StillRenderProgress | null; video: boolean;
}) {
  const [elapsed, setElapsed] = useState(0);
  const [finishing, setFinishing] = useState(false);
  useEffect(() => {
    const id = window.setInterval(() => setElapsed(performance.now() - job.start), 500);
    return () => window.clearInterval(id);
  }, [job]);
  return <div className="rs-progress">
    <div className="rs-row" role="status">
      <strong>{progressLabel(progress, video)}</strong>
      <span>{backend === "worker" ? "Worker" : backend === "local" ? "Local" : ""} · {elapsedTime(elapsed)}</span>
    </div>
    <progress aria-label="Render progress" value={progress?.progress} max={1} />
    <div className="rs-pair">
      <button type="button" onClick={() => job.cancel.abort()}>Cancel</button>
      {!video && progress?.stage === "sampling" && progress.sample > 0 &&
        <button type="button" disabled={finishing} onClick={() => { setFinishing(true); job.finish.abort(); }}>
          {finishing ? "Finishing…" : "Finish sampling"}
        </button>}
    </div>
  </div>;
}

export function RenderDialog({
  open, blockedBy, viewport, sceneObject, projectName, project, showArtwork, onSetFinishes, onClose,
}: RenderDialogProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [settings, setSettings] = useState<StudioSettings>(initialSettings);
  const [job, setJob] = useState<Job | null>(null);
  const [progress, setProgress] = useState<StillRenderProgress | null>(null);
  const [backend, setBackend] = useState<StudioBackend | null>(null);
  const [error, setError] = useState("");
  const [warning, setWarning] = useState("");
  const [history, setHistory] = useState<StudioOutput[]>([]);
  const [selected, setSelected] = useState<StudioOutput | null>(null);
  const entries = useRef<StudioOutput[]>([]);
  const serial = useRef(0);
  const running = useRef<Job | null>(null);

  useLayoutEffect(() => {
    const element = dialog.current;
    if (!open || !element) return;
    element.showModal();
    return () => {
      running.current?.cancel.abort();
      element.close();
    };
  }, [open]);

  const { canvas, preview, ready, error: previewError } = useStudioPreview(open && !blockedBy, sceneObject, viewport, settings, setSettings);
  useEffect(() => () => {
    entries.current.forEach(entry => URL.revokeObjectURL(entry.url));
    entries.current = [];
  }, []);

  if (!open) return null;
  const { mode, size, view, rig, exposure, samples, denoise, bounces, video, preset, local } = settings;
  const { width, height } = size;
  const isVideo = mode === "turntable";
  const problem = videoProblem(settings) || previewError || error;
  const waiting = blockedBy ?? (!ready && !previewError ? "Waiting for the 3D model" : null);
  const change = (patch: Partial<StudioSettings>) => {
    setSettings(previous => ({ ...previous, ...patch }));
    setSelected(null);
    setError("");
    setWarning("");
  };
  const select = (entry: StudioOutput | null) => {
    setSelected(entry);
    setError("");
    setWarning("");
  };
  const replaceHistory = (next: StudioOutput[]) => {
    entries.current.filter(item => !next.includes(item)).forEach(item => URL.revokeObjectURL(item.url));
    entries.current = next;
    setHistory(next);
  };
  const startRender = async () => {
    if (running.current || !ready || waiting || !preview.current || videoProblem(settings)) return;
    const current = { cancel: new AbortController(), finish: new AbortController(), start: performance.now() };
    running.current = current;
    setJob(current);
    setBackend(null);
    setProgress(null);
    select(null);
    const signal = current.cancel.signal;
    try {
      const source = preview.current.createRenderSource();
      const common = {
        width, height, exposure, signal, studioSettings: rig, backend: local ? "local" as const : "auto" as const,
        onBackend: (value: StudioBackend, reason?: string) => {
          if (signal.aborted) return;
          setBackend(value);
          if (reason) setWarning(reason + " Rendering locally.");
        },
        onProgress: (progress: StillRenderProgress) => { if (!signal.aborted) setProgress(progress); },
      };
      const result = isVideo ? await renderTurntable(source, { ...common, ...video })
        : await renderStudio(source, {
          ...common, samples, bounces, denoise, denoiseQuality: "balanced", finishSignal: current.finish.signal,
          method: preset === "screenshot" ? "screenshot" : "path-trace",
        });
      if (signal.aborted) return;
      const entry: StudioOutput = {
        id: ++serial.current, url: URL.createObjectURL(result.blob), width, height, settings,
        format: "frames" in result ? result.format : "png",
        bytes: result.blob.size, elapsed: performance.now() - current.start,
        description: "frames" in result ? result.frames + " frames · " + video.fps + " fps"
          : preset === "screenshot" ? "Screenshot"
          : result.samples + " samples" + (result.denoised ? " · Denoised" : ""),
      };
      const images = entries.current.filter(item => item.format === "png");
      const lastVideo = entries.current.filter(item => item.format !== "png");
      replaceHistory(isVideo ? [...images, entry] : [entry, ...images.slice(0, 4), ...lastVideo]);
      setSelected(entry);
      if ("denoiseError" in result && result.denoiseError) {
        setWarning("Showing the traced image. Denoising failed. " + result.denoiseError.message);
      }
    } catch (cause) {
      if (!signal.aborted && !(cause instanceof RenderCancelledError)) {
        setError(cause instanceof Error ? cause.message : String(cause));
      }
    } finally {
      if (running.current === current) {
        running.current = null;
        setJob(null);
      }
    }
  };

  const close = () => {
    if (job) { job.cancel.abort(); return; }
    select(null);
    onClose();
  };
  return (
    <dialog ref={dialog} className="render-dialog" aria-label="Render"
      onCancel={e => { e.preventDefault(); close(); }}
      onDrop={e => { e.preventDefault(); e.stopPropagation(); }}
      onDragEnter={e => e.stopPropagation()} onDragOver={e => { e.preventDefault(); e.stopPropagation(); }}>
      <header className="rs-header">
        <div><Icon name="sparkles" size={20} /><h2>Render studio</h2><span>{projectName}</span></div>
        <div className="rs-segment" role="group" aria-label="Output mode">
          <button type="button" aria-pressed={!isVideo} disabled={!!job} onClick={() => change({ mode: "still" })}><Icon name="image" size={15} />Image</button>
          <button type="button" aria-pressed={isVideo} disabled={!!job} onClick={() => change({ mode: "turntable" })}><Icon name="video" size={15} />Turntable</button>
        </div>
        <button type="button" className="rs-close" aria-label="Close render dialog" disabled={!!job} onClick={close}>
          <span>Back to editor</span><Icon name="x" size={18} />
        </button>
      </header>
      <div className="rs-body">
        <section className="rs-workspace" aria-label="Render preview">
          <div className="rs-toolbar">
            <button type="button" className="rs-live" aria-pressed={!selected} onClick={() => select(null)}>
              <i />Live preview
            </button>
            <span>{selected ? "Render " + selected.id : width + " × " + height + " px"}</span>
            <div>
              <select aria-label="Standard view" value="" disabled={!!job} onChange={e => {
                const [azimuth, elevation] = studioViews[e.currentTarget.value as keyof typeof studioViews];
                change({ view: { ...view, azimuth, elevation, pan: [0, 0, 0] } });
              }}>
                <option value="" disabled>Views</option>
                {Object.keys(studioViews).map(name => <option key={name}>{name}</option>)}
              </select>
              <button type="button" disabled={!!job} aria-label="Reset preview view" title="Reset preview view"
                onClick={() => change({ view: { ...initialView, projection: view.projection } })}><Icon name="reset" size={16} /></button>
            </div>
          </div>
          <div className="render-preview-stage" aria-busy={!!job}>
            <canvas ref={canvas} aria-label="Movable live render preview"
              className={ready && !selected && !waiting ? "active" : ""}
              style={{ width: "min(100cqw, " + 100 * width / height + "cqh)", height: "min(100cqh, " + 100 * height / width + "cqw)" }} />
            {selected && <StudioResult key={selected.id} entry={selected} restore={() => change(selected.settings)}
              remove={() => { replaceHistory(history.filter(entry => entry !== selected)); select(null); }} />}
            {!selected && (waiting || previewError) && <span role="status">{waiting || previewError}</span>}
          </div>
          {history.length > 0 && !job
            ? <StudioGallery history={history} selected={selected} select={select} />
            : <div className="rs-hints">{job ? "Rendering the current view" : <>
              <span>Drag to orbit · Scroll to zoom · Right-drag to pan</span>
              <span>Drag to orbit · Pinch to zoom · Two fingers to pan</span>
            </>}</div>}
        </section>
        <aside className="rs-settings" aria-label="Render settings">
          <div className="rs-scroll">
            <StudioControls settings={settings} change={change} disabled={!!job}>
              {showArtwork
                ? <PrintFinishes inStudio finishes={project.artwork.finishes} hasPrint={Boolean(artworkImageSource(project))}
                    onChange={(side, layers) => {
                      if (running.current) return;
                      select(null);
                      onSetFinishes(side, layers);
                    }} />
                : <small>Choose Artwork colors and solid shading in the editor to see print finishes.</small>}
            </StudioControls>
          </div>
          <div className="rs-actions">
            {problem && <p className="rs-error" role="alert">{problem}</p>}
            {warning && <p className="rs-warning" role="status">{warning}</p>}
            {job ? <RenderProgress job={job} progress={progress} backend={backend} video={isVideo} />
              : <button type="button" className="rs-primary" disabled={!ready || !!waiting || !!videoProblem(settings)}
                onClick={() => void startRender()}><Icon name={isVideo ? "video" : "sparkles"} size={16} />{isVideo ? "Export turntable" : "Start Render"}</button>}
          </div>
        </aside>
      </div>
    </dialog>
  );
}
