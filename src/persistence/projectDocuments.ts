import {
  createDoc,
  Editor,
  DraftConflictError,
  type DocumentAutosave,
  type DocumentAutosaveOptions,
  type LocalDocumentMetadata,
} from "@atelier/core";
import type { PackagingProject } from "@packcad/format";
import { createCommandRegistry } from "../model/commands";

export const PROJECT_AUTOSAVE_DEBOUNCE_MS = 800;

export type ProjectSaveState = "saved" | "saving" | "error" | "conflict";

export interface ProjectDocumentStore {
  save(
    id: string,
    name: string,
    snapshot: PackagingProject,
  ): Promise<LocalDocumentMetadata>;
  load(id: string): Promise<PackagingProject | null>;
  list(): Promise<LocalDocumentMetadata[]>;
  delete(id: string): Promise<void>;
  autosave(
    documentId: string,
    getSnapshot: () => PackagingProject,
    options: DocumentAutosaveOptions,
  ): DocumentAutosave;
}

export type ProjectDocumentIdentity = {
  id: string;
  name: string;
};

export type ProjectSnapshot = Omit<PackagingProject, "projection"> & {
  projection?: unknown;
};

export function normalizeProjectSnapshot(
  content: ProjectSnapshot,
): PackagingProject {
  return {
    ...content,
    projection: content.projection === "orthographic"
      ? "orthographic"
      : "perspective",
  };
}

export function createProjectEditor(
  content: ProjectSnapshot,
  identity: Partial<ProjectDocumentIdentity> = {},
): Editor<PackagingProject> {
  return new Editor(
    createDoc(normalizeProjectSnapshot(content), identity),
    { registry: createCommandRegistry(), history: { limit: 100 } },
  );
}

export interface ProjectAutosaveBinding {
  readonly dirty: boolean;
  flush(): Promise<void>;
  dispose(): void;
}

/** One timer and one in-flight write per editor. Opening a saved document is
 * read-only. A stale editor keeps its in-memory content for conflict recovery. */
export function bindProjectAutosave(
  editor: Editor<PackagingProject>,
  store: ProjectDocumentStore,
  documentId: string,
  onStateChange: (state: ProjectSaveState) => void,
  debounceMs = PROJECT_AUTOSAVE_DEBOUNCE_MS,
  onSaved?: (metadata: LocalDocumentMetadata) => void,
): ProjectAutosaveBinding {
  const autosave = store.autosave(documentId, () => editor.content, { debounceMs, scheduleInitial: false, onSaved });
  let timer: ReturnType<typeof setTimeout> | null = null;
  let disposed = false;
  let acknowledged = 0;
  let generation = 0;
  let saving: Promise<void> | null = null;
  let conflict: DraftConflictError | null = null;

  const clear = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
  };
  const write = async () => {
    try {
      // An edit made while a write is pending must not be marked saved by
      // that older write. A navigation flush waits for the new edit as well.
      while (!disposed && acknowledged !== generation) {
        const target = generation;
        await autosave.flush();
        acknowledged = target;
      }
      if (!disposed) onStateChange("saved");
    } catch (error) {
      if (error instanceof DraftConflictError) conflict = error;
      if (!disposed) onStateChange(conflict ? "conflict" : "error");
      throw error;
    } finally {
      saving = null;
    }
  };
  const flush = async (): Promise<void> => {
    if (disposed) return;
    clear();
    if (conflict) {
      onStateChange("conflict");
      throw conflict;
    }
    if (acknowledged === generation) return;
    saving ??= write();
    await saving;
  };
  const unsubscribe = editor.on("doc", () => {
    if (disposed) return;
    ++generation;
    if (conflict) return;
    onStateChange("saving");
    clear();
    timer = setTimeout(() => {
      void flush().catch(() => { /* The state callback already exposed this error. */ });
    }, Math.max(0, debounceMs));
  });

  return {
    get dirty() { return acknowledged !== generation; },
    flush,
    dispose() {
      if (disposed) return;
      disposed = true;
      unsubscribe();
      clear();
      autosave.dispose();
    },
  };
}
