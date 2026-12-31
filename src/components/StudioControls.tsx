import {
  DEFAULT_PLACEMENT, aspectValues, studioPresets, type AspectRatio, type StudioPreset,
  type StudioProjection, type TurntableFormat,
} from "@atelier/render/studio";
import { useState, type ReactNode } from "react";
import { Icon, type IconName } from "./Icon";
import { initialSettings, initialView, setOutputSize, type StudioSettings } from "./studioSettings";

interface NumberControlProps {
  label: string;
  name?: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  slider?: boolean;
  onChange: (value: number) => void;
}

function Numeric({ label, name = label, value, min, max, step = 1, slider, onChange }: NumberControlProps) {
  // Allow a partial number (including a leading minus) without sending NaN to WebGL.
  const [draft, setDraft] = useState<string | null>(null);
  const update = (next: number) => {
    if (Number.isFinite(next)) {
      const normalized = step === 1 ? Math.round(next) : Math.round(next * 100) / 100;
      onChange(Math.min(max, Math.max(min, normalized)));
    }
  };
  return (
    <div className={slider ? "rs-numeric rs-slider" : "rs-numeric"} role="group" aria-label={name}>
      <span>{label}</span>
      {slider && <input type="range" aria-label={name + " slider"} min={min} max={max} step={step} value={value}
        onChange={e => update(e.currentTarget.valueAsNumber)} />}
      <input type="number" aria-label={name} min={min} max={max} step={step}
        value={draft ?? Number(value.toFixed(2))}
        onChange={e => { setDraft(e.currentTarget.value); update(e.currentTarget.valueAsNumber); }}
        onBlur={() => setDraft(null)}
        onKeyDown={e => { if (e.key === "Enter") e.currentTarget.blur(); }} />
    </div>
  );
}

function Toggle({ label, value, onChange }: { label: string; value: boolean; onChange: (v: boolean) => void }) {
  return <label className="rs-row"><span>{label}</span>
    <input type="checkbox" checked={value} onChange={e => onChange(e.currentTarget.checked)} />
  </label>;
}

function Color({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return (
    <label className="rs-row"><span>{label}</span>
      <span className="rs-swatch"><code>{value.toUpperCase()}</code>
        <input type="color" aria-label={label} value={value} onChange={e => onChange(e.currentTarget.value)} />
      </span>
    </label>
  );
}

function Section({ label, children, icon, expanded }: { label: string; children: ReactNode; icon: IconName; expanded?: boolean }) {
  return (
    <details className="rs-section" open={expanded}>
      <summary><Icon name={icon} size={16} />{label}<Icon name="chevron-right" size={14} /></summary>
      <div className="rs-fields">{children}</div>
    </details>
  );
}

export function StudioControls({ settings, change, disabled, children }: {
  children: ReactNode;
  settings: StudioSettings; change: (patch: Partial<StudioSettings>) => void; disabled: boolean;
}) {
  const { mode, size, preset, ratio, view, rig, video, samples, denoise, bounces, exposure, local } = settings;
  const { placement } = rig;
  const isVideo = mode === "turntable";
  const adjust = (patch: Partial<typeof rig>) => change({ rig: { ...rig, ...patch } });
  const camera = (patch: Partial<typeof view>) => change({ view: { ...view, ...patch } });
  const move = (patch: Partial<typeof placement>) => adjust({ placement: { ...placement, ...patch } });
  const animate = (patch: Partial<typeof video>) => change({ video: { ...video, ...patch } });
  const quality = (key: StudioPreset) => {
    const { samples, bounces, denoise } = studioPresets[key];
    change({ preset: key, samples, bounces, denoise });
  };
  return (
    <fieldset className="rs-controls" disabled={disabled}>
      <Section label="Output" icon="image" expanded>
        <label className="rs-row">
          <span>Aspect Ratio</span>
          <select value={ratio} onChange={e => change(setOutputSize(settings, "width", size.width, e.currentTarget.value as AspectRatio))}>
            {Object.keys(aspectValues).map(key => <option key={key}>{key}</option>)}<option>Custom</option>
          </select>
        </label>
        <div className="rs-pair">
          <Numeric label="Width" name="Width (up to 4096 px)" min={16} max={4096} value={size.width}
            onChange={v => change(setOutputSize(settings, "width", v))} />
          <Numeric label="Height" name="Height (up to 4096 px)" min={16} max={4096} value={size.height}
            onChange={v => change(setOutputSize(settings, "height", v))} />
        </div>
        {isVideo ? <>
          <label className="rs-row">
            <span>Format</span>
            <select value={video.format} onChange={e => animate({ format: e.currentTarget.value as TurntableFormat })}>
              <option value="mp4">MP4 · H.264</option><option value="gif">Animated GIF</option>
              <option value="frames">PNG sequence · ZIP</option>
            </select>
          </label>
          <div className="rs-pair">
            <Numeric label="Seconds" min={1} max={12} value={video.seconds} onChange={seconds => animate({ seconds })} />
            <Numeric label="FPS" min={1} max={30} value={video.fps} onChange={fps => animate({ fps })} />
          </div>
          <label className="rs-row">
            <span>Rotate</span>
            <select value={video.direction} onChange={e => animate({ direction: e.currentTarget.value as typeof video.direction })}>
              <option value="clockwise">Clockwise</option><option value="counterclockwise">Counterclockwise</option>
            </select>
          </label>
          <small>{video.seconds * video.fps} frames · 360° at preview quality · up to 1920 px per side.
            {rig.transparent && video.format === "mp4" && " MP4 fills transparency with the background color."}
            {rig.transparent && video.format === "gif" && " GIF uses 1-bit transparency."}
          </small>
        </> : <>
          <div className="rs-row"><span>Quality</span>
            <small>{preset === "screenshot" ? "Instant preview" : samples + " samples" + (preset === "custom" ? " · Custom" : "")}</small>
          </div>
          <div className="rs-presets" role="group" aria-label="Quality presets">
            {(Object.keys(studioPresets) as StudioPreset[]).map(key => (
              <button key={key} type="button" aria-pressed={preset === key} onClick={() => quality(key)}>
                {studioPresets[key].label}
              </button>
            ))}
          </div>
        </>}
      </Section>
      <Section label="Background" icon="layers" expanded>
        <Toggle label="Transparent background" value={Boolean(rig.transparent)} onChange={transparent => adjust({ transparent })} />
        {(!rig.transparent || (isVideo && video.format === "mp4")) &&
          <Color label="Background Color" value={rig.backgroundColor} onChange={backgroundColor => adjust({ backgroundColor })} />}
        <Toggle label="Studio floor" value={rig.floorVisible} onChange={floorVisible => adjust({ floorVisible })} />
        {rig.floorVisible && (rig.transparent ? <small>Only the shadow appears on the transparent floor.</small>
          : <Color label="Floor Color" value={rig.floorColor} onChange={floorColor => adjust({ floorColor })} />)}
      </Section>
      <Section label="Camera" icon="video" expanded>
        <label className="rs-row"><span>Camera Type</span>
          <select value={view.projection} onChange={e => camera({ projection: e.currentTarget.value as StudioProjection })}>
            <option value="perspective">Perspective</option><option value="orthographic">Orthographic</option>
          </select>
        </label>
        <Numeric label="Azimuth °" min={-180} max={180} value={view.azimuth} slider onChange={azimuth => camera({ azimuth })} />
        <Numeric label="Elevation °" min={-90} max={90} value={view.elevation} slider onChange={elevation => camera({ elevation })} />
        <Numeric label="Zoom %" min={10} max={500} value={view.zoom} slider onChange={zoom => camera({ zoom })} />
        {view.projection === "perspective" && <Numeric label="FOV °" min={10} max={90} value={rig.fov} slider onChange={fov => adjust({ fov })} />}
        <button type="button" className="rs-link" onClick={() => change({ view: initialView, rig: { ...rig, fov: initialSettings.rig.fov } })}>
          <Icon name="reset" size={14} />Reset camera
        </button>
      </Section>
      <Section label="Print finishes" icon="layers">{children}</Section>
      <Section label="Placement" icon="move">
        {(["x", "y", "z"] as const).map(axis => <Numeric key={axis} label={"Rotate " + axis.toUpperCase() + " °"}
          min={-180} max={180} slider value={placement[axis]} onChange={value => move({ [axis]: value })} />)}
        <Numeric label="Height %" name="Model height %" min={0} max={100} slider value={placement.height} onChange={height => move({ height })} />
        <small>Height is measured above the floor as a percentage of the model diameter.</small>
        <div className="rs-pair">
          <button type="button" className="rs-link" onClick={() => move({ y: placement.y < 0 ? placement.y + 180 : placement.y - 180 })}>Turn package 180°</button>
          <button type="button" className="rs-link" onClick={() => move(DEFAULT_PLACEMENT)}>Reset placement</button>
        </div>
      </Section>
      <Section label="Lighting" icon="contrast">
        <Numeric label="Exposure" min={0.05} max={4} step={0.05} slider value={exposure} onChange={exposure => change({ exposure })} />
        <Numeric label="Key angle °" min={-180} max={180} slider value={rig.keyAngle} onChange={keyAngle => adjust({ keyAngle })} />
        <Numeric label="Key intensity" min={0} max={30} step={0.1} slider value={rig.keyIntensity} onChange={keyIntensity => adjust({ keyIntensity })} />
        <Numeric label="Fill intensity" min={0} max={30} step={0.1} slider value={rig.fillIntensity} onChange={fillIntensity => adjust({ fillIntensity })} />
        <Numeric label="Ambient" min={0} max={2} step={0.05} slider value={rig.ambientIntensity} onChange={ambientIntensity => adjust({ ambientIntensity })} />
      </Section>
      <Section label="Renderer" icon="settings-2">
        {!isVideo && <>
          <Numeric label="Samples" min={1} max={4096} value={samples} onChange={samples => change({ preset: "custom", samples })} />
          <Numeric label="Light Bounces" min={1} max={32} value={bounces} onChange={bounces => change({ preset: "custom", bounces })} />
          <Toggle label="Denoise final image" value={denoise} onChange={denoise => change({ preset: "custom", denoise })} />
        </>}
        <Toggle label="Use local renderer" value={local} onChange={local => change({ local })} />
        <small>{local ? "The editor may pause during rendering." : "Render in a background worker when supported."}</small>
      </Section>
    </fieldset>
  );
}
