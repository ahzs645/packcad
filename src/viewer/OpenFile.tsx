import { useRef } from "react";
import { Icon } from "../components/Icon";
import { PROJECT_FILE_ACCEPT } from "../model/projectFileImport";

/** What the viewer page shows on its own, with no project in its address. */
export function OpenFile({ error, onFile }: { error: string | null; onFile: (file: File) => void }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <main className="viewer-open">
      <h1>Fold it in 3D</h1>
      <p>Open a PDF exported from PackCAD to go through its folding steps one at a time.</p>
      <button type="button" className="primary" onClick={() => input.current?.click()}>
        <Icon name="upload" size={16} />
        Choose a PDF
      </button>
      <small>Or drop it anywhere on this page. The file is read on this device and not uploaded.</small>
      {error ? <p className="viewer-open-error" role="alert">{error}</p> : null}
      <input
        ref={input}
        type="file"
        hidden
        accept={PROJECT_FILE_ACCEPT}
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) onFile(file);
        }}
      />
    </main>
  );
}
