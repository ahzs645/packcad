import { makeUid } from "@atelier/core";
import { MAX_FINISH_LAYERS, finishTypes, type PrintFinish, type PrintFinishes as Treatments, type PrintSide } from "@packcad/format";
import { useRef, useState } from "react";
import { Icon } from "./Icon";
import "./printFinishes.css";

const names = { foil: "Foil", emboss: "Emboss", deboss: "Deboss", "spot-uv": "Spot UV", "soft-touch": "Soft touch" } as const;
type Kind = PrintFinish["type"];

async function normalizeMask(file: File) {
  if (!/^image\/(png|jpeg|webp|svg\+xml)$/.test(file.type) || file.size > 8 * 1024 * 1024) {
    throw new Error("Choose a PNG, JPEG, SVG or WebP up to 8 MB.");
  }
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const scale = Math.min(1, 2048 / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Could not read this mask.");
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/png");
  } finally {
    URL.revokeObjectURL(url);
  }
}

function FinishItem({ layer, index, count, change, remove, move }: {
  layer: PrintFinish; index: number; count: number;
  change: (patch: Partial<PrintFinish>) => void;
  remove: () => void; move: (direction: number) => void;
}) {
  const maskInput = useRef<HTMLInputElement>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const name = names[layer.type];
  const upload = async (file: File) => {
    setError("");
    setLoading(true);
    try {
      const data = await normalizeMask(file);
      if (!maskInput.current) return;
      change({ area: "mask", maskDataUrl: data, maskName: file.name });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setLoading(false);
    }
  };
  return <fieldset className="pf-item" aria-label={name + " finish"} disabled={loading}>
    <div className="pf-row">
      <input type="checkbox" aria-label={"Enable " + name} checked={layer.enabled}
        onChange={e => change({ enabled: e.currentTarget.checked })} />
      <strong>{name}</strong>
      <button type="button" disabled={!index} title="Move earlier" aria-label={"Move " + name + " earlier"} onClick={() => move(-1)}>
        <Icon name="chevron-left" size={14} />
      </button>
      <button type="button" disabled={index === count - 1} title="Move later" aria-label={"Move " + name + " later"} onClick={() => move(1)}>
        <Icon name="chevron-right" size={14} />
      </button>
      <button type="button" title="Remove finish" aria-label={"Remove " + name} onClick={remove}><Icon name="trash" size={14} /></button>
    </div>
    {layer.enabled && <>
      <label>Apply to
        <select aria-label={name + " coverage"} value={layer.area} onChange={e => {
          const area = e.currentTarget.value as PrintFinish["area"];
          if (area === "mask" && !layer.maskDataUrl) maskInput.current?.click();
          else change({ area, inverted: false });
        }}>
          <option value="print">All printed areas</option>
          <option value="dark">Dark ink</option>
          <option value="light">Light ink</option>
          <option value="mask">{layer.maskDataUrl ? "Custom mask" : "Upload mask…"}</option>
        </select>
      </label>
      {layer.area === "mask" && <>
        <button type="button" className="pf-mask" title="Replace mask" onClick={() => maskInput.current?.click()}>
          <img alt="" src={layer.maskDataUrl} /><span>{layer.maskName}</span><Icon name="upload" size={14} />
        </button>
        <small>White applies the finish. Black leaves the print unchanged.</small>
        <label className="pf-row"><input type="checkbox" checked={!!layer.inverted}
          onChange={e => change({ inverted: e.currentTarget.checked })} />Invert mask</label>
      </>}
      {layer.type === "foil" && <label className="pf-row">Foil tint
        <input type="color" aria-label="Foil tint" value={layer.tint ?? "#eac45c"} onChange={e => change({ tint: e.currentTarget.value })} />
      </label>}
      <label>Strength · {Math.round(100 * layer.strength)}%
        <input type="range" min={0} max={100} aria-label={name + " strength"} value={100 * layer.strength}
          onChange={e => change({ strength: e.currentTarget.valueAsNumber / 100 })} />
      </label>
    </>}
    <input hidden ref={maskInput} type="file" aria-label={"Upload " + name + " mask"} accept="image/png,image/jpeg,image/webp,image/svg+xml"
      onChange={event => {
        const file = event.currentTarget.files?.[0];
        event.currentTarget.value = "";
        if (file) void upload(file);
      }} />
    {loading && <small role="status">Reading mask…</small>}
    {error && <small role="alert">{error}</small>}
  </fieldset>;
}

export interface PrintFinishesProps {
  finishes?: Treatments; hasPrint: boolean;
  onChange: (side: PrintSide, layers: PrintFinish[]) => void;
}

export function PrintFinishes({ finishes, hasPrint, onChange, inStudio }: PrintFinishesProps & { inStudio?: boolean }) {
  const [side, setSide] = useState<PrintSide>("front");
  const layers = finishes?.[side] ?? [];
  const latest = useRef(layers);
  latest.current = layers;
  const add = (type: Kind) => {
    const layer: PrintFinish = {
      id: makeUid("finish"), type, enabled: true, strength: 1,
      area: type === "emboss" || type === "deboss" ? "dark" : "print",
    };
    if (type === "foil") layer.tint = "#eac45c";
    onChange(side, [...layers, layer]);
  };
  return <div className="pf-stack">
    {!inStudio && <strong>Print finishes</strong>}
    <div className="pf-sides" role="group" aria-label="Finish side">
      {(["front", "back"] as const).map(key => <button type="button" key={key} aria-pressed={key === side}
        onClick={() => setSide(key)}>{key === "front" ? "Exterior" : "Interior"}{finishes?.[key]?.length ? " (" + finishes[key]!.length + ")" : ""}</button>)}
    </div>
    <small>{!hasPrint ? "Add artwork in the editor to apply a finish." : inStudio
      ? "Finishes apply in order and are saved with your project. Undo changes in the editor."
      : "Finishes apply in order. Inspect them in 3D or Render."}</small>
    {layers.map((layer, index) => <FinishItem key={layer.id} index={index} count={layers.length} layer={layer}
      change={patch => onChange(side, latest.current.map(item => item.id === layer.id ? { ...item, ...patch } : item))}
      remove={() => onChange(side, layers.filter(item => item.id !== layer.id))}
      move={direction => {
        const next = [...layers];
        next.splice(index + direction, 0, ...next.splice(index, 1));
        onChange(side, next);
      }} />)}
    <select aria-label="Add finish" disabled={!hasPrint || layers.length >= MAX_FINISH_LAYERS} value=""
      onChange={e => add(e.currentTarget.value as Kind)}>
      <option value="" disabled>{layers.length >= MAX_FINISH_LAYERS ? "Eight layers per side" : "+ Add finish"}</option>
      {finishTypes.map(type => <option value={type} key={type}>{names[type]}</option>)}
    </select>
  </div>;
}
