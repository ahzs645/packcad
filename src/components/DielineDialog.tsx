import { planDieline, type CreaseRole, type DielinePlan, type StrokeRoles } from "@packcad/format";
import { useEffect, useRef, useState } from "react";
import "./dielineDialog.css";

type Candidate = { plan: DielinePlan } | { error: string };
type Source = { name: string; text: string };

function NetPreview({ plan }: { plan: DielinePlan }) {
  const { fold, width, height } = plan;
  const point = ([x, y]: number[]) => x + " " + -y;
  const margin = Math.max(width, height) / 18;
  const left = plan.minX;
  const top = -plan.minY - height;
  // Only finite points from the parsed geometry are drawn. Never embed the
  // original markup or external resources into the editor document.
  return <svg viewBox={[left - margin, top - margin, width + margin * 2, height + margin * 2].join(" ")}
    className="net-preview" role="img" aria-label="Cut and crease preview">
    {fold.edges_vertices.map(([a, b, first, second], index) => {
      const role = fold.edges_assignment[index];
      const curve = first !== undefined && fold.controlPoints_coords
        ? " C " + point(fold.controlPoints_coords[first]) + " " + point(fold.controlPoints_coords[second]) : " L";
      return <path key={index} d={"M " + point(fold.vertices_coords[a]) + curve + " " + point(fold.vertices_coords[b])}
        vectorEffect="non-scaling-stroke" stroke={role === "B" ? "#1d273a" : role === "V" ? "#b23a29" : "#205cd4"}
        fill="none" strokeWidth="1.7" strokeDasharray={role === "B" ? undefined : "5 3"} />;
    })}
  </svg>;
}

export function DielineDialog({ source, onConfirm, onCancel }: {
  source: Source; onConfirm: (plan: DielinePlan, angle: number) => void; onCancel: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [angle, setAngle] = useState(0);
  const [roles, setRoles] = useState<StrokeRoles>({});
  const [strokes, setStrokes] = useState<string[]>([]);
  const [plan, setPlan] = useState<DielinePlan>();
  const [error, setError] = useState("");
  useEffect(() => {
    const node = dialog.current;
    node?.showModal();
    return () => node?.close();
  }, []);
  useEffect(() => {
    setError("");
    setPlan(undefined);
    const publish = (candidate: Candidate) => {
      if ("error" in candidate) setError(candidate.error);
      else {
        setPlan(candidate.plan);
        setStrokes(candidate.plan.strokes);
      }
    };
    const local = () => {
      try { publish({ plan: planDieline(source.name, source.text, roles) }); }
      catch (cause) { publish({ error: cause instanceof Error ? cause.message : String(cause) }); }
    };
    let worker: Worker;
    try {
      worker = new Worker(new URL("../model/dieline.worker.ts", import.meta.url), { type: "module" });
    } catch {
      local();
      return;
    }
    worker.onmessage = ({ data }: MessageEvent<Candidate>) => { worker.terminate(); publish(data); };
    worker.onerror = () => { worker.terminate(); local(); };
    worker.postMessage({ ...source, roles });
    return () => worker.terminate();
  }, [source, roles]);

  return <dialog ref={dialog} className="net-dialog" aria-labelledby="net-title"
    onCancel={e => { e.preventDefault(); onCancel(); }}
    onDrop={e => { e.preventDefault(); e.stopPropagation(); }} onDragOver={e => { e.preventDefault(); e.stopPropagation(); }}>
    <h2 id="net-title">Import dieline</h2><p>{source.name}</p>
    <div className="net-columns">
      <section>
        {plan ? <>
          <NetPreview plan={plan} />
          <strong>{Number(plan.width.toFixed(2))} × {Number(plan.height.toFixed(2))} mm</strong>
          <p>{plan.fold.faces_edges.length} panel{plan.fold.faces_edges.length === 1 ? "" : "s"} · {plan.cuts} cut edges · {plan.creases} crease{plan.creases === 1 ? "" : "s"}</p>
          {plan.discarded > 0 && <p role="status">Skipped {plan.discarded} open line segment{plan.discarded === 1 ? "" : "s"} outside closed panels.</p>}
        </> : error ? <p role="alert">{error}</p> : <p role="status">Finding panels…</p>}
      </section>
      <section>
        <strong>Stroke assignments</strong>
        <p>Outer edges are cuts. Shared edges are creases. Ignore guide colors you don’t want to import.</p>
        <div className="net-strokes">
          {strokes.map(stroke => <label key={stroke}>
            <span>{/^#[0-9a-f]{3,8}$/i.test(stroke) && <i style={{ backgroundColor: stroke }} />}{stroke}</span>
            <select value={roles[stroke] ?? "auto"} aria-label={"Role for " + stroke} onChange={e => {
              setPlan(undefined);
              setRoles({ ...roles, [stroke]: e.currentTarget.value as CreaseRole });
            }}>
              <option value="auto">Automatic</option><option value="M">Mountain</option>
              <option value="V">Valley</option><option value="ignore">Ignore</option>
            </select>
          </label>)}
        </div>
        {plan && plan.creases > 0 && <label>First fold angle
          <select value={angle} onChange={e => setAngle(Number(e.currentTarget.value))}>
            <option value={0}>Flat · 0°</option><option value={45}>45°</option><option value={90}>90°</option>
          </select>
        </label>}
      </section>
    </div>
    <p>Import replaces the current geometry, folding steps, artwork and finishes. Board settings stay the same. You can undo the import.</p>
    <footer>
      <button type="button" onClick={onCancel}>Cancel</button>
      <button type="button" disabled={!plan} onClick={() => plan && onConfirm(plan, angle)}>Replace dieline</button>
    </footer>
  </dialog>;
}
