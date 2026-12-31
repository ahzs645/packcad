import { useEffect, useRef, useState } from "react";

export function DraftConflict({ name, onResolve, onDownload }: {
  name: string;
  onResolve: (action: "reload" | "copy") => Promise<void>;
  onDownload: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [minimized, setMinimized] = useState(false);
  useEffect(() => {
    const element = dialog.current;
    if (!element || minimized) return;
    element.showModal();
    return () => element.close();
  }, [minimized]);
  const resolve = async (choice: "copy" | "reload") => {
    setBusy(true);
    setError("");
    try {
      await onResolve(choice);
    } catch (error) {
      setError(error instanceof Error ? error.message : "Could not open the draft. Download JSON to keep your work.");
      setBusy(false);
    }
  };
  if (minimized) return <div className="draft-paused" role="alert">
    Autosave paused · Changes in this tab are unsaved.
    <button type="button" onClick={() => setMinimized(false)}>Resolve conflict</button>
  </div>;
  return <dialog ref={dialog} className="draft-conflict" aria-labelledby="conflict-title"
    onCancel={e => { e.preventDefault(); if (!busy) setMinimized(true); }}
    onDragOver={e => { e.preventDefault(); e.stopPropagation(); }}
    onDrop={e => { e.preventDefault(); e.stopPropagation(); }}>
    <h2 id="conflict-title">Draft changed in another tab</h2>
    <p>Someone saved or deleted “{name}”. Autosave is paused. Save a copy to keep your edits in a separate draft.</p>
    <p>Reloading replaces this tab’s edits with the saved version.</p>
    {error && <p role="alert">{error}</p>}
    <div className="draft-choices">
      <button type="button" disabled={busy} onClick={() => void resolve("copy")}>Save a copy</button>
      <button type="button" disabled={busy} onClick={() => void resolve("reload")}>Reload saved</button>
      <button type="button" disabled={busy} onClick={onDownload}>Download JSON</button>
      <button type="button" disabled={busy} onClick={() => setMinimized(true)}>Decide later</button>
    </div>
  </dialog>;
}
