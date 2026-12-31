import { useState } from "react";
import { Icon } from "./Icon";
import { elapsedTime, outputLabels, type StudioOutput } from "./studioSettings";

export function StudioGallery({ history, selected, select }: {
  history: StudioOutput[]; selected: StudioOutput | null; select: (entry: StudioOutput) => void;
}) {
  const images = history.filter(entry => entry.format === "png");
  const video = history.find(entry => entry.format !== "png");
  return (
    <div className="rs-gallery" aria-label="Render history">
      <span>Gallery <small>{images.length} / 5</small></span>
      {images.map(entry => (
        <button type="button" key={entry.id} aria-label={"Render " + entry.id}
          aria-pressed={entry === selected} title={entry.width + " × " + entry.height + " · " + entry.description}
          onClick={() => select(entry)}><img src={entry.url} alt="" /></button>
      ))}
      {video && <button type="button" aria-pressed={video === selected} onClick={() => select(video)}><Icon name="video" size={16} />{outputLabels[video.format]}</button>}
    </div>
  );
}

export function StudioResult({ entry, remove, restore }: {
  entry: StudioOutput; remove: () => void; restore: () => void;
}) {
  const [actual, setActual] = useState(false);
  const { format, url, width, height, bytes, id } = entry;
  const extension = outputLabels[format].toLowerCase();
  const download = () => {
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "packcad-" + (format === "png" ? "render-" : "turntable-") + id + "." + extension;
    anchor.click();
  };
  return (
    <div className="rs-result">
      <div className={"rs-media" + (actual ? " rs-actual" : "")}>
        {format === "frames"
          ? <div className="rs-archive"><Icon name="stack" size={30} /><strong>PNG sequence ready</strong><span>{entry.description}</span></div>
          : format === "mp4"
            ? <video key={url} src={url} aria-label="Rendered turntable" autoPlay loop muted playsInline controls />
            : <img src={url} alt={format === "png" ? "PackCAD render " + id : "Animated turntable"} />}
      </div>
      <div className="rs-result-actions">
        <div><strong>{width} × {height} px · {bytes < 1024 * 1024 ? Math.ceil(bytes / 1024) + " KB" : (bytes / (1024 * 1024)).toFixed(1) + " MB"}</strong>
          <small>{entry.description} · {elapsedTime(entry.elapsed)}</small></div>
        {format !== "frames" && <button type="button" onClick={() => setActual(!actual)}>{actual ? "Fit" : "100%"}</button>}
        <button type="button" onClick={restore} title="Apply this camera and settings to the current model">Use settings</button>
        <button type="button" aria-label="Remove render" title="Remove render" onClick={remove}><Icon name="trash" size={16} /></button>
        <button type="button" className="rs-primary" onClick={download}><Icon name="save" size={15} />Download {outputLabels[format]}</button>
      </div>
    </div>
  );
}
