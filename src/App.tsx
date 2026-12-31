import {
  DraftConflictError,
  LocalDocumentStore,
  makeUid,
  type LocalDocumentMetadata,
} from "@atelier/core";
import { toDXF, toHPGL, toSVG, toTiledPDF } from "@atelier/io";
import { downloadBlob, downloadText, toPNG } from "@atelier/io/browser";
import { useEditor } from "@atelier/react";
import type { Viewport } from "@atelier/viewport";
import type {
  DielinePlan,
  PackagingProject,
  PanelId,
} from "@packcad/format";
import { createProject, materialCatalog } from "@packcad/format";
import type { Object3D } from "three";
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type DragEvent,
} from "react";
import { packCadLogo } from "./assets/sourceChrome";
import { DraftConflict } from "./components/DraftConflict";
import { Inspector } from "./components/Inspector";
import { Icon } from "./components/Icon";
import { PreferencesDialog } from "./components/PreferencesDialog";
import { DIELINE_FILE_ACCEPT, SourceSidebar } from "./components/SourceSidebar";
import { Topbar, type ExportFormat, type OpenMenu } from "./components/Topbar";
import { ViewportWorkspace } from "./components/ViewportWorkspace";
import { anglesFromDirection, cameraFromViewport } from "./illustration/camera";
import { foldModelToDrawing } from "./model/drawing";
import { useFoldingPlayback } from "./model/foldingPlayback";
import { projectFromUnknown } from "./model/projectImport";
import {
  PROJECT_FILE_ACCEPT,
  pdfBytesFromFile,
  projectFromFile,
} from "./model/projectFileImport";
import {
  defaultUiPreferences,
  loadUiPreferences,
  modeForSingleLayout,
  preferencesForLoadedProject,
  UI_PREFERENCES_STORAGE_KEY,
  viewLayoutNotice,
  type UiPreferences,
  type ViewLayout,
} from "./model/uiPreferences";
import {
  bindProjectAutosave,
  createProjectEditor,
  type ProjectAutosaveBinding,
  type ProjectDocumentIdentity,
  type ProjectSaveState,
  type ProjectSnapshot,
} from "./persistence/projectDocuments";
import {
  createFoldStatusHost,
  type FoldStatusState,
} from "./render/foldStatus";
import { useFoldSettlement } from "./render/useFoldSettlement";

const DielineDialog = lazy(async () => ({ default: (await import("./components/DielineDialog")).DielineDialog }));

type ImportNotice = {
  kind: "success" | "error";
  message: string;
};

const MOBILE_MEDIA_QUERY = "(max-width: 767px)";
type RenderModule = typeof import("./components/RenderDialog");
type SampleModule = typeof import("./model/sampleLibrary");

function useIsMobile(): boolean {
  const [isMobile, setIsMobile] = useState(
    () => window.matchMedia(MOBILE_MEDIA_QUERY).matches,
  );
  useEffect(() => {
    const media = window.matchMedia(MOBILE_MEDIA_QUERY);
    const update = (event: MediaQueryListEvent): void =>
      setIsMobile(event.matches);
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  return isMobile;
}

function projectFromRoute(): ProjectSnapshot | null {
  try {
    const encoded = new URLSearchParams(window.location.hash.slice(1)).get(
      "project",
    );
    if (!encoded) return null;
    return projectFromUnknown(JSON.parse(encoded));
  } catch {
    return null;
  }
}

const routeProject = projectFromRoute();
const initialEditor = createProjectEditor(
  routeProject ?? createProject(),
  { name: routeProject ? "Shared PackCAD project" : "Mailer Box" },
);
const documentStore = new LocalDocumentStore<PackagingProject>({
  dbName: "packcad-documents",
  guardWrites: true,
});

export default function App() {
  const [editor, setEditor] = useState(initialEditor);
  const state = useEditor(editor);
  const [activeDocument, setActiveDocument] = useState<ProjectDocumentIdentity>({
    id: initialEditor.doc.meta.id,
    name: initialEditor.doc.meta.name,
  });
  const [drafts, setDrafts] = useState<LocalDocumentMetadata[]>([]);
  const [persistenceReady, setPersistenceReady] = useState(false);
  const [saveState, setSaveState] = useState<ProjectSaveState>("saved");
  const [dieline, setDieline] = useState<{ name: string; text: string } | null>(null);
  const [draftConflict, setDraftConflict] = useState(false);
  const [restoredDraftName, setRestoredDraftName] = useState<string | null>(null);
  const [importNotice, setImportNotice] = useState<ImportNotice | null>(null);
  const [projectDragActive, setProjectDragActive] = useState(false);
  const [notice, setNotice] = useState("Ready");
  const [openMenu, setOpenMenu] = useState<OpenMenu>(null);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(true);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [mobileNoticeVisible, setMobileNoticeVisible] = useState(true);
  const [mobileNoticeHeight, setMobileNoticeHeight] = useState(0);
  const isMobile = useIsMobile();
  const [openSection, setOpenSection] = useState<
    "samples" | "material" | "artwork" | null
  >(null);
  const [preferencesOpen, setPreferencesOpen] = useState(false);
  const [renderOpen, setRenderOpen] = useState(false);
  // Keep both modules once requested. In particular, closing the dialog should
  // leave its settings and last image available when the user opens it again.
  const [renderer, setRenderer] = useState<RenderModule | null>(null);
  const [samples, setSamples] = useState<SampleModule | null>(null);
  const RenderDialog = renderer?.RenderDialog;

  useEffect(() => {
    if (!renderOpen || renderer) return;
    let current = true;
    void import("./components/RenderDialog").then((module) => {
      if (current) setRenderer(module);
    }).catch(() => {
      if (!current) return;
      setRenderOpen(false);
      setImportNotice({
        kind: "error",
        message: "Could not load Render. Check your connection and reload the editor.",
      });
    });
    return () => { current = false; };
  }, [renderOpen, renderer]);

  useEffect(() => {
    if (openSection !== "samples" || samples) return;
    let current = true;
    void import("./model/sampleLibrary").then((module) => {
      if (current) setSamples(module);
    }).catch(() => {
      if (!current) return;
      setOpenSection(null);
      setImportNotice({
        kind: "error",
        message: "Could not load the sample library. Check your connection and reload the editor.",
      });
    });
    return () => { current = false; };
  }, [openSection, samples]);

  const [renderViewport, setRenderViewport] = useState<Viewport | null>(null);
  const [preferences, setPreferences] = useState<UiPreferences>(
    () => preferencesForLoadedProject(
      initialEditor.content,
      loadUiPreferences(),
    ),
  );
  const [fitNonce, setFitNonce] = useState(0);
  const [selectedFaceIndex, setSelectedFaceIndex] = useState<number | null>(null);
  const [selectedFoldEdgeIndex, setSelectedFoldEdgeIndex] = useState<
    number | null
  >(null);
  const [hoveredFoldEdgeIndex, setHoveredFoldEdgeIndex] = useState<
    number | null
  >(null);
  const [sceneObject, setSceneObject] = useState<Object3D | null>(null);
  const [foldStatus, setFoldStatus] = useState<FoldStatusState>({
    status: "idle",
  });
  const autosaveRef = useRef<ProjectAutosaveBinding | null>(null);
  const projectInputRef = useRef<HTMLInputElement>(null);
  const pdfProjectInputRef = useRef<HTMLInputElement>(null);
  const menuDielineInputRef = useRef<HTMLInputElement>(null);
  const projectDragDepthRef = useRef(0);
  const autoplayEditorRef = useRef<typeof initialEditor | null>(null);
  const foldingPlayback = useFoldingPlayback(state.content);
  const sharedSettlement = useFoldSettlement(
    foldingPlayback.displayedProject,
    foldingPlayback.player,
  );

  const noticeResizeObserverRef = useRef<ResizeObserver | null>(null);
  const measureMobileNotice = useCallback((
    node: HTMLDivElement | null,
  ): void => {
    noticeResizeObserverRef.current?.disconnect();
    noticeResizeObserverRef.current = null;
    if (!node) {
      setMobileNoticeHeight(0);
      return;
    }
    const update = (): void => setMobileNoticeHeight(node.offsetHeight);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(node);
    noticeResizeObserverRef.current = observer;
  }, []);

  useEffect(() => {
    if (isMobile) setSidebarCollapsed(true);
  }, [isMobile]);

  useEffect(() => {
    if (sidebarCollapsed) setOpenSection(null);
  }, [sidebarCollapsed]);

  const openSidebarSection = useCallback((
    section: "samples" | "material" | "artwork" | null,
  ): void => {
    setOpenSection(section);
    if (section) setSidebarCollapsed(false);
  }, []);

  const refreshDrafts = useCallback(async (): Promise<void> => {
    setDrafts(await documentStore.list());
  }, []);

  const replaceEditor = useCallback((
    nextEditor: typeof initialEditor,
  ): void => {
    setPreferences((current) =>
      preferencesForLoadedProject(nextEditor.content, current));
    setEditor((current) => {
      if (current !== nextEditor) current.dispose();
      return nextEditor;
    });
    setSelectedFaceIndex(null);
    setSelectedFoldEdgeIndex(null);
    setHoveredFoldEdgeIndex(null);
    setSceneObject(null);
  }, []);

  const updatePreferences = useCallback((
    patch: Partial<UiPreferences>,
  ): void => {
    setPreferences((current) => {
      const next = { ...current, ...patch };
      window.localStorage.setItem(
        UI_PREFERENCES_STORAGE_KEY,
        JSON.stringify(next),
      );
      return next;
    });
  }, []);

  const applyViewLayout = useCallback((layout: ViewLayout): void => {
    updatePreferences({ viewLayout: layout });
    const mode = modeForSingleLayout(layout);
    if (mode) state.execute("view.setMode", { viewMode: mode });
    setNotice(viewLayoutNotice(layout));
  }, [state.execute, updatePreferences]);

  const updatePreferencesAndProject = useCallback((
    patch: Partial<UiPreferences>,
  ): void => {
    updatePreferences(patch);
    if (patch.cameraType) {
      state.execute("view.setProjection", {
        projection: patch.cameraType,
      });
    }
    if (patch.fluteSize) {
      const flute = /^([A-Z])\s+Flute$/i.exec(patch.fluteSize)?.[1];
      const specId = flute
        ? `MATERIAL_CORRUGATED_CARDBOARD_${flute.toUpperCase()}_FLUTE`
        : null;
      if (specId && materialCatalog[specId]) {
        state.execute("material.selectSpec", { specId });
      }
    }
  }, [state.execute, updatePreferences]);

  const selectMaterialSpec = useCallback((specId: string): void => {
    state.execute("material.selectSpec", { specId });
    const flute = materialCatalog[specId]?.subType?.match(
      /_([A-Z])_FLUTE$/,
    )?.[1];
    if (flute) updatePreferences({ fluteSize: `${flute} Flute` });
    setNotice(`Selected ${materialCatalog[specId]?.label ?? "material"}`);
  }, [state.execute, updatePreferences]);

  const startFresh = useCallback(async (
    flushCurrent = true,
  ): Promise<void> => {
    try {
      if (flushCurrent) await autosaveRef.current?.flush();
      const commandEditor = createProjectEditor(editor.content);
      const result = commandEditor.execute("project.new");
      const snapshot = commandEditor.content;
      commandEditor.dispose();
      if (!result.ok) {
        throw new Error(result.error ?? "Could not create a project.");
      }
      const identity = {
        id: makeUid("doc"),
        name: "Untitled project",
      };
      await documentStore.save(identity.id, identity.name, snapshot);
      replaceEditor(createProjectEditor(snapshot, identity));
      setActiveDocument(identity);
      setRestoredDraftName(null);
      setSaveState("saved");
      setNotice("Started a new project");
      window.history.replaceState(null, "", window.location.pathname);
      await refreshDrafts();
    } catch (error) {
      setSaveState("error");
      setImportNotice({
        kind: "error",
        message: error instanceof Error
          ? error.message
          : "Could not create a project.",
      });
    }
  }, [editor.content, refreshDrafts, replaceEditor]);

  const openDraft = useCallback(async (
    metadata: LocalDocumentMetadata,
  ): Promise<void> => {
    try {
      await autosaveRef.current?.flush();
      const snapshot = await documentStore.load(metadata.id, projectFromUnknown);
      if (!snapshot) throw new Error(`Draft “${metadata.name}” is unavailable.`);
      replaceEditor(createProjectEditor(snapshot, metadata));
      setActiveDocument({ id: metadata.id, name: metadata.name });
      setRestoredDraftName(null);
      setSaveState("saved");
      setNotice(`Loaded local draft: ${metadata.name}`);
    } catch (error) {
      setSaveState("error");
      setImportNotice({
        kind: "error",
        message: error instanceof Error
          ? error.message
          : "Could not open the draft.",
      });
    }
  }, [replaceEditor]);

  const loadSample = useCallback(async (sampleId: string): Promise<void> => {
    if (!samples) return;
    const { packCadSampleLibrary, createPackCadSampleProject } = samples;
    try {
      await autosaveRef.current?.flush();
      const definition = packCadSampleLibrary.find(
        (sample) => sample.id === sampleId,
      );
      if (!definition) throw new Error(`Unknown PackCAD sample: ${sampleId}`);
      const snapshot = createPackCadSampleProject(sampleId);
      const identity = { id: makeUid("doc"), name: definition.name };
      await documentStore.save(identity.id, identity.name, snapshot);
      replaceEditor(createProjectEditor(snapshot, identity));
      setActiveDocument(identity);
      setRestoredDraftName(null);
      setSaveState("saved");
      setOpenSection(null);
      setNotice(`Loaded sample: ${definition.name}`);
      window.history.replaceState(null, "", window.location.pathname);
      await refreshDrafts();
    } catch (error) {
      setSaveState("error");
      setImportNotice({
        kind: "error",
        message: error instanceof Error
          ? error.message
          : "Could not load the sample.",
      });
    }
  }, [refreshDrafts, replaceEditor, samples]);

  const saveAs = useCallback(async (): Promise<void> => {
    const requested = window.prompt("Draft name", activeDocument.name);
    const name = requested?.trim();
    if (!name) return;
    try {
      if (!draftConflict) await autosaveRef.current?.flush();
      const identity = { id: makeUid("doc"), name };
      await documentStore.save(identity.id, identity.name, editor.content);
      replaceEditor(createProjectEditor(editor.content, identity));
      setActiveDocument(identity);
      setDraftConflict(false);
      setSaveState("saved");
      setNotice(`Saved local draft: ${name}`);
      await refreshDrafts();
    } catch {
      setSaveState("error");
    }
  }, [
    activeDocument.name,
    draftConflict,
    editor.content,
    refreshDrafts,
    replaceEditor,
  ]);

  const saveDraft = useCallback(async (): Promise<void> => {
    try {
      await autosaveRef.current?.flush();
      setSaveState("saved");
      setNotice(`Saved local draft: ${activeDocument.name}`);
      await refreshDrafts();
    } catch {
      setSaveState("error");
    }
  }, [activeDocument.name, refreshDrafts]);

  const deleteDraft = useCallback(async (
    metadata: LocalDocumentMetadata,
  ): Promise<void> => {
    if (!window.confirm(`Delete “${metadata.name}”? This cannot be undone.`)) {
      return;
    }
    try {
      const active = metadata.id === activeDocument.id;
      await documentStore.delete(metadata.id, active ? undefined : metadata.revision);
      if (active) {
        autosaveRef.current?.dispose();
        autosaveRef.current = null;
      }
      if (active) await startFresh(false);
      else await refreshDrafts();
      setNotice("Deleted local draft");
    } catch (error) {
      if (error instanceof DraftConflictError && metadata.id === activeDocument.id) {
        setDraftConflict(true);
      } else {
        setImportNotice({ kind: "error", message: error instanceof DraftConflictError
          ? "That draft changed in another tab. Review the refreshed list before deleting."
          : "Could not delete the draft." });
      }
      await refreshDrafts().catch(() => setSaveState("error"));
    }
  }, [activeDocument.id, refreshDrafts, startFresh]);

  const resolveDraftConflict = async (action: "reload" | "copy") => {
    let identity = activeDocument;
    let snapshot = editor.content;
    // Never flush the stale binding while recovering. Keep both the editor
    // and its revision guard alive if storage fails or the draft was deleted.
    if (action === "copy") {
      const names = new Set((await documentStore.list()).map(draft => draft.name));
      let suffix = 1;
      let name = activeDocument.name + " (copy)";
      while (names.has(name)) name = activeDocument.name + " (copy " + ++suffix + ")";
      identity = { id: makeUid("doc"), name };
      await documentStore.save(identity.id, identity.name, snapshot);
    } else {
      const stored = await documentStore.load(identity.id, projectFromUnknown);
      if (!stored) throw new Error("This draft was deleted. Save a copy to keep your changes.");
      snapshot = stored;
    }
    const next = createProjectEditor(snapshot, identity);
    autosaveRef.current?.dispose();
    replaceEditor(next);
    setActiveDocument(identity);
    setDraftConflict(false);
    setRestoredDraftName(null);
    setImportNotice(null);
    setSaveState("saved");
    setNotice(action === "copy" ? "Saved a separate draft" : "Reloaded the saved draft");
    void refreshDrafts().catch(() => setSaveState("error"));
  };

  const openProjectFile = useCallback(async (file: File): Promise<void> => {
    setImportNotice(null);
    try {
      await autosaveRef.current?.flush();
      const snapshot = await projectFromFile(file);
      const identity = {
        id: makeUid("doc"),
        name: file.name.replace(/(?:\.packcad)?\.(?:json|pdf)$|\.packcad$/i, ""),
      };
      const nextEditor = createProjectEditor(snapshot, identity);
      await documentStore.save(identity.id, identity.name, nextEditor.content);
      replaceEditor(nextEditor);
      setActiveDocument(identity);
      setSaveState("saved");
      setNotice(`Opened project: ${file.name}`);
      setImportNotice({
        kind: "success",
        message: `Opened project: ${file.name}`,
      });
      await refreshDrafts();
    } catch (error) {
      setImportNotice({
        kind: "error",
        message: error instanceof Error
          ? `Could not open ${file.name}: ${error.message}`
          : `Could not open ${file.name}.`,
      });
    }
  }, [refreshDrafts, replaceEditor]);

  const handleProjectDragEnter = useCallback((
    event: DragEvent<HTMLDivElement>,
  ): void => {
    if (!Array.from(event.dataTransfer.types).includes("Files")) return;
    event.preventDefault();
    projectDragDepthRef.current += 1;
    setProjectDragActive(true);
  }, []);

  const handleProjectDragOver = useCallback((
    event: DragEvent<HTMLDivElement>,
  ): void => {
    if (!Array.from(event.dataTransfer.types).includes("Files")) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
  }, []);

  const handleProjectDragLeave = useCallback((
    event: DragEvent<HTMLDivElement>,
  ): void => {
    if (!Array.from(event.dataTransfer.types).includes("Files")) return;
    event.preventDefault();
    projectDragDepthRef.current = Math.max(
      0,
      projectDragDepthRef.current - 1,
    );
    if (projectDragDepthRef.current === 0) setProjectDragActive(false);
  }, []);

  const importDielineFile = useCallback(async (file: File) => {
    if (/\.json$/i.test(file.name)) return openProjectFile(file);
    setImportNotice(null);
    try {
      const text = await file.text();
      if (!/\.dxf$/i.test(file.name)) {
        const document = new DOMParser().parseFromString(text, "image/svg+xml");
        if (document.documentElement.localName !== "svg" || document.querySelector("parsererror")) {
          throw new Error("The file is not a well-formed SVG.");
        }
      }
      setDieline({ name: file.name, text });
    } catch (error) {
      setImportNotice({ kind: "error", message: error instanceof Error ? error.message : "Could not read the dieline." });
    }
  }, [openProjectFile]);

  const confirmDieline = (prepared: DielinePlan, angle: number) => {
    if (!dieline) return;
    foldingPlayback.pause();
    const result = state.execute("project.importDieline", {
      fileName: dieline.name, text: dieline.text, prepared, angle,
    });
    setDieline(null);
    if (!result.ok) {
      setImportNotice({ kind: "error", message: result.error || "Could not build the new dieline." });
      return;
    }
    setSelectedFaceIndex(null);
    setSelectedFoldEdgeIndex(null);
    setHoveredFoldEdgeIndex(null);
    setFitNonce(value => value + 1);
    setNotice("Imported dieline: " + dieline.name);
    setImportNotice({ kind: "success", message: "Imported dieline: " + dieline.name });
  };

  const handleProjectDrop = useCallback((
    event: DragEvent<HTMLDivElement>,
  ): void => {
    if (!Array.from(event.dataTransfer.types).includes("Files")) return;
    event.preventDefault();
    projectDragDepthRef.current = 0;
    setProjectDragActive(false);
    const files = Array.from(event.dataTransfer.files);
    if (files.length !== 1) {
      setImportNotice({
        kind: "error",
        message: files.length === 0
          ? "Drop a PackCAD PDF or JSON project."
          : "Drop one PackCAD project at a time.",
      });
      return;
    }
    const [file] = files;
    if (/\.(svg|dxf)$/i.test(file.name)) void importDielineFile(file);
    else void openProjectFile(file);
  }, [importDielineFile, openProjectFile]);

  const saveProjectFile = useCallback((): void => {
    downloadText(
      "packcad-project.packcad.json",
      JSON.stringify(editor.content, null, 2),
      "application/json",
    );
    setNotice("Saved JSON project");
  }, [editor.content]);

  const addProjectToPdf = useCallback(async (file: File): Promise<void> => {
    setImportNotice(null);
    const snapshot = editor.content;
    try {
      const pageBytes = await pdfBytesFromFile(file);
      const { embedProjectInPdf } = await import("./model/projectPdf");
      const bytes = Uint8Array.from(await embedProjectInPdf(pageBytes, snapshot));
      const name = file.name.replace(/(?:\.packcad)?\.pdf$/i, "") || "project";
      downloadBlob(
        `${name}.packcad.pdf`,
        new Blob([bytes], { type: "application/pdf" }),
      );
      setNotice("Added project to PDF");
      setImportNotice({
        kind: "success",
        message: `Added current project to ${file.name}.`,
      });
    } catch (error) {
      setImportNotice({
        kind: "error",
        message: error instanceof Error
          ? `Could not add project to ${file.name}: ${error.message}`
          : `Could not add project to ${file.name}.`,
      });
    }
  }, [editor]);

  /** Hands the project as it stands to the viewer page, in a tab of its own. */
  const followInstructions = useCallback((): void => {
    const url = URL.createObjectURL(new Blob([JSON.stringify(editor.content)], { type: "application/json" }));
    const page = new URL(`${import.meta.env.BASE_URL}viewer.html`, window.location.href);
    page.search = new URLSearchParams({ guide: "1", project: url }).toString();
    if (!window.open(page)) setNotice("Allow pop-ups to follow the instructions in a new tab");
  }, [editor]);

  const copyProjectUrl = useCallback(async (): Promise<void> => {
    const params = new URLSearchParams();
    params.set("project", JSON.stringify(editor.content));
    const url = `${window.location.origin}${window.location.pathname}#${params}`;
    window.history.replaceState(null, "", url);
    try {
      await window.navigator.clipboard?.writeText(url);
      setNotice("Copied project URL");
    } catch {
      setNotice("Project URL is in the address bar");
    }
  }, [editor.content]);

  const exportProject = useCallback(async (
    format: ExportFormat,
  ): Promise<void> => {
    const snapshot = editor.content;
    const model = snapshot.foldModel;
    if (!model) {
      setNotice("Import a fold model before exporting");
      return;
    }
    if (format === "gltf") {
      if (!sceneObject) {
        setNotice("Switch to the 3D view before exporting");
        return;
      }
      setImportNotice(null);
      try {
        const { exportPackageModel } = await import("./render/exportModel");
        const gltf = await exportPackageModel(sceneObject);
        if (gltf instanceof ArrayBuffer) {
          downloadBlob(
            "packcad-model.glb",
            new Blob([gltf], { type: "model/gltf-binary" }),
          );
        } else {
          downloadText(
            "packcad-model.gltf",
            JSON.stringify(gltf, null, 2),
            "model/gltf+json",
          );
        }
        setNotice("Exported 3D model");
      } catch (error) {
        setImportNotice({
          kind: "error",
          message: error instanceof Error
            ? `Could not export 3D model: ${error.message}`
            : "Could not export 3D model.",
        });
      }
      return;
    }
    if (format === "instructions-pdf" || format === "instructions-svg" || format === "view-svg") {
      setImportNotice(null);
      if (format === "view-svg" && !renderViewport) {
        setNotice("Switch to the 3D view before exporting");
        return;
      }
      setNotice(format === "view-svg" ? "Drawing the view…" : "Drawing the instructions…");
      try {
        const drawings = await import("./illustration/exports");
        if (format === "instructions-svg") {
          downloadText("packcad-instructions.svg", await drawings.instructionsSvg(snapshot), "image/svg+xml");
        } else if (format === "instructions-pdf") {
          const { embedProjectInPdf } = await import("./model/projectPdf");
          const pages = await drawings.instructionsPdf(snapshot, drawings.paperForLocale(navigator.language), drawings.viewerLink(new URL(import.meta.env.BASE_URL, window.location.href).href));
          downloadBlob("packcad-instructions.pdf", new Blob(
            [Uint8Array.from(await embedProjectInPdf(pages, snapshot))], { type: "application/pdf" }));
        } else {
          const { camera, controls } = renderViewport!.camera;
          downloadText("packcad-view.svg", await drawings.shownViewSvg(foldingPlayback.displayedProject, {
            camera: cameraFromViewport(camera, controls.target),
            solved: foldingPlayback.player.positions ?? sharedSettlement.data?.positions ?? null,
            artwork: preferences.panelColorMode === "artwork",
          }), "image/svg+xml");
        }
        setNotice(format === "view-svg" ? "Exported 3D view" : "Exported instructions");
      } catch (error) {
        setNotice("");
        setImportNotice({
          kind: "error",
          message: `Could not draw the ${format === "view-svg" ? "view" : "instructions"}${error instanceof Error ? `: ${error.message}` : "."}`,
        });
      }
      return;
    }
    if (format === "pdf") {
      setImportNotice(null);
      try {
        const drawing = foldModelToDrawing(model);
        const pageBytes = toTiledPDF(drawing);
        const { embedProjectInPdf } = await import("./model/projectPdf");
        const bytes = Uint8Array.from(await embedProjectInPdf(pageBytes, snapshot));
        downloadBlob(
          "packcad-project.pdf",
          new Blob([bytes], { type: "application/pdf" }),
        );
        setNotice("Exported PDF project");
      } catch (error) {
        setImportNotice({
          kind: "error",
          message: error instanceof Error
            ? `Could not export PDF project: ${error.message}`
            : "Could not export PDF project.",
        });
      }
      return;
    }
    const drawing = foldModelToDrawing(model);
    if (format === "svg") {
      downloadText("packcad-dieline.svg", toSVG(drawing), "image/svg+xml");
    }
    if (format === "dxf") {
      downloadText("packcad-dieline.dxf", toDXF(drawing), "application/dxf");
    }
    if (format === "hpgl") {
      downloadText("packcad-dieline.hpgl", toHPGL(drawing));
    }
    if (format === "png") {
      const blob = await toPNG(drawing);
      if (blob) downloadBlob("packcad-dieline.png", blob);
    }
    setNotice(`Exported ${format.toUpperCase()}`);
  }, [editor, foldingPlayback, preferences.panelColorMode, renderViewport, sceneObject, sharedSettlement.data]);

  useEffect(() => {
    let cancelled = false;
    const restore = async () => {
      let listed: LocalDocumentMetadata[] = [];
      try {
        listed = await documentStore.list();
        if (cancelled) return;
        setDrafts(listed);
        const recent = !routeProject && listed[0];
        if (recent) {
          const snapshot = await documentStore.load(recent.id, projectFromUnknown);
          if (cancelled) return;
          if (snapshot) {
            replaceEditor(createProjectEditor(snapshot, recent));
            setActiveDocument({ id: recent.id, name: recent.name });
            setRestoredDraftName(recent.name);
            return;
          }
        }
      } catch {
        if (cancelled) return;
        setImportNotice({ kind: "error", message: "Could not restore the last draft. Its stored data was left untouched." });
      }
      // The starter embeds two print images. Restored and shared projects
      // already have their own artwork and never need this download.
      const { id, name } = initialEditor.doc.meta;
      let snapshot = initialEditor.content;
      if (!routeProject) {
        const { createMailerBoxProject } = await import("@packcad/fold-solver/mailer");
        if (cancelled) return;
        snapshot = createMailerBoxProject();
        replaceEditor(createProjectEditor(snapshot, { id, name }));
      }
      const saved = await documentStore.save(id, name, snapshot);
      if (!cancelled) setDrafts([saved, ...listed]);
    };
    void restore().catch(error => {
      if (cancelled) return;
      setSaveState("error");
      setImportNotice({ kind: "error", message: "Could not initialize the project. " +
        (error instanceof Error ? error.message : "Download JSON to keep your work.") });
    }).finally(() => {
      if (!cancelled) setPersistenceReady(true);
    });
    return () => {
      cancelled = true;
    };
  }, [replaceEditor]);

  useEffect(() => {
    if (!persistenceReady) return;
    const binding = bindProjectAutosave(
      editor,
      documentStore,
      activeDocument.id,
      (nextState) => {
        setSaveState(nextState);
        if (nextState === "conflict") setDraftConflict(true);
      },
      undefined,
      metadata => setDrafts(previous => [metadata, ...previous.filter(draft => draft.id !== metadata.id)]),
    );
    autosaveRef.current = binding;
    const flush = (event: Event): void => {
      if (!binding.dirty) return;
      if (event.type === "beforeunload") event.preventDefault();
      void binding.flush().catch(() => { /* Keep the recovery dialog available. */ });
    };
    // Check for newly created/deleted drafts when another tab gives focus
    // back. Listing never acknowledges an edit to the open document.
    const focus = () => void refreshDrafts().catch(() => setSaveState("error"));
    window.addEventListener("focus", focus);
    window.addEventListener("beforeunload", flush);
    window.addEventListener("pagehide", flush);
    return () => {
      window.removeEventListener("focus", focus);
      window.removeEventListener("beforeunload", flush);
      window.removeEventListener("pagehide", flush);
      if (autosaveRef.current === binding) autosaveRef.current = null;
      binding.dispose();
    };
  }, [activeDocument.id, editor, persistenceReady, refreshDrafts]);

  useEffect(() => {
    if (!persistenceReady || autoplayEditorRef.current === editor) return;
    autoplayEditorRef.current = editor;
    foldingPlayback.play();
  }, [editor, foldingPlayback, persistenceReady]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (renderOpen || document.querySelector("dialog[open]")) return;
      const target = event.target;
      const editing = target instanceof HTMLInputElement
        || target instanceof HTMLTextAreaElement
        || target instanceof HTMLSelectElement;
      const command = event.metaKey || event.ctrlKey;
      if (command && event.key.toLowerCase() === "z") {
        event.preventDefault();
        if (event.shiftKey) editor.redo();
        else editor.undo();
        return;
      }
      if (command && event.key.toLowerCase() === "s") {
        event.preventDefault();
        saveProjectFile();
        return;
      }
      if (editing) return;
      if (event.key === "2") applyViewLayout("single-2d");
      if (event.key === "3") applyViewLayout("single-3d");
      if (event.key === "Escape") {
        setOpenMenu(null);
        setPreferencesOpen(false);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [applyViewLayout, editor, renderOpen, saveProjectFile]);

  useEffect(() => {
    const model = state.content.foldModel;
    if (!model) {
      setFoldStatus({ status: "idle" });
      return;
    }
    let cancelled = false;
    let activeHost: Awaited<ReturnType<typeof createFoldStatusHost>> | null = null;
    setFoldStatus({ status: "solving" });
    void createFoldStatusHost(model).then(async (host) => {
      activeHost = host;
      if (cancelled) {
        host.dispose();
        return;
      }
      const summary = await host.solve("summary");
      if (!cancelled) setFoldStatus({ status: "ready", summary });
    }).catch((error: unknown) => {
      if (cancelled) return;
      setFoldStatus({
        status: "error",
        message: error instanceof Error
          ? error.message
          : "Fold solve did not return a verdict.",
      });
    });
    return () => {
      cancelled = true;
      activeHost?.dispose();
    };
  }, [state.content.foldModel]);

  const pauseAndExecute = useCallback((
    command: string,
    params?: unknown,
  ): void => {
    foldingPlayback.pause();
    state.execute(command, params);
  }, [foldingPlayback, state]);

  const selectStep = useCallback((stepId: string): void => {
    foldingPlayback.seek(stepId);
    const stepIndex = state.content.foldingSteps.findIndex((step) => step.id === stepId);
    const setupFace = state.content.foldModel?.fixedFaceIndex;
    setSelectedFaceIndex(
      stepIndex === 0 && setupFace !== undefined ? setupFace : null,
    );
    setSelectedFoldEdgeIndex(null);
    setHoveredFoldEdgeIndex(null);
    state.execute("fold.selectStep", { stepId });
  }, [foldingPlayback, state]);

  const setFoldAngle = useCallback((angle: number): void => {
    foldingPlayback.pause();
    if (state.content.activeStepId !== foldingPlayback.frame.activeStepId) {
      state.execute("fold.selectStep", {
        stepId: foldingPlayback.frame.activeStepId,
      });
    }
    state.execute("fold.setAngle", { angle });
  }, [foldingPlayback, state]);

  if (!persistenceReady) {
    return (
      <main className="app-loading" aria-live="polite">
        <img className="brand-logo" src={packCadLogo} alt="PackCAD logo" />
        <strong>Restoring local drafts…</strong>
      </main>
    );
  }

  const renderBlockedBy = !state.content.foldModel
    ? "Import a dieline or choose a sample in the editor before rendering."
    : sceneObject?.userData.printPending
    ? "Preparing artwork and finishes"
    : foldingPlayback.player.playing
    ? "Waiting for folding playback to finish"
    : sharedSettlement.diagnostics.status === "error"
      ? "Unable to solve the fold. Close Render and check this keyframe."
      : sharedSettlement.diagnostics.status === "settling" ||
          (state.content.foldModel && !foldingPlayback.player.positions && !sharedSettlement.data)
        ? "Waiting for the current fold to settle"
        : null;
  const displayedProject = foldingPlayback.displayedProject;

  return (
    <div
      className={
        sidebarCollapsed ? "app-shell sidebar-collapsed" : "app-shell"
      }
      style={{
        "--mobile-notice-height": `${mobileNoticeHeight}px`,
      } as CSSProperties}
      data-app="packcad-editable"
      onClick={() => setOpenMenu(null)}
      onDragEnter={handleProjectDragEnter}
      onDragOver={handleProjectDragOver}
      onDragLeave={handleProjectDragLeave}
      onDrop={handleProjectDrop}
    >
      {isMobile && !sidebarCollapsed ? (
        <div
          className="sidebar-scrim"
          aria-hidden="true"
          onClick={() => setSidebarCollapsed(true)}
        />
      ) : null}
      <SourceSidebar
        project={state.content}
        preferences={preferences}
        frame={foldingPlayback.frame}
        playing={foldingPlayback.player.playing}
        foldStatus={foldStatus}
        drafts={drafts}
        activeDocumentId={activeDocument.id}
        samples={samples?.packCadSampleLibrary ?? []}
        openSection={openSection}
        onSetOpenSection={openSidebarSection}
        onLoadSample={(sampleId) => void loadSample(sampleId)}
        onImport={(file) => void importDielineFile(file)}
        onSelectMaterialSpec={selectMaterialSpec}
        onSetThickness={(thicknessMm) =>
          state.execute("material.setThickness", { thicknessMm })}
        onSetArtwork={(side, dataUrl, fileName) => state.execute("artwork.replace", { side, dataUrl, fileName })}
        onFlipArtwork={() => state.execute("artwork.flip")}
        onSetFinishes={(side, layers) => state.execute("artwork.setFinishes", { side, layers })}
        onSetArtworkColor={(artworkColor) =>
          state.execute("artwork.setColor", { artworkColor })}
        onUpdatePreferences={updatePreferencesAndProject}
        onSaveDraft={() => void saveDraft()}
        onOpenDraft={(draft) => void openDraft(draft)}
        onDeleteDraft={(draft) => void deleteDraft(draft)}
        onPlayChapter={foldingPlayback.playChapter}
        onTogglePlayback={
          foldingPlayback.player.playing
            ? foldingPlayback.pause
            : foldingPlayback.play
        }
        onResetFold={() => {
          pauseAndExecute("fold.reset");
          setNotice("Reset folding simulation");
        }}
        onSelectStep={selectStep}
        onAddKeyframe={() => {
          pauseAndExecute(
            state.content.design
              ? "pipeline.addOrigamiKeyframe"
              : "fold.appendStep",
          );
          setNotice("Added folding keyframe");
        }}
      />

      <main className="workspace">
        {projectDragActive ? (
          <div className="project-drop-overlay" aria-hidden="true">
            <div className="project-drop-card">
              <Icon name="file-up" size={32} />
              <strong>Drop to open in PackCAD</strong>
              <span>PDF or JSON project · SVG or DXF dieline</span>
            </div>
          </div>
        ) : null}
        <Topbar
          openMenu={openMenu}
          inspectorOpen={inspectorOpen}
          saveState={draftConflict ? "conflict" : saveState}
          drafts={drafts}
          activeDocumentId={activeDocument.id}
          preferences={preferences}
          projection={state.content.projection}
          onSetOpenMenu={setOpenMenu}
          onOpenPreferences={() => {
            setOpenMenu(null);
            setPreferencesOpen(true);
          }}
          onOpenRender={() => {
            setOpenMenu(null);
            foldingPlayback.pause();
            setRenderOpen(true);
          }}
          onToggleInspector={() => setInspectorOpen((current) => !current)}
          onNewProject={() => void startFresh()}
          onOpenSampleLibrary={() => {
            setSidebarCollapsed(false);
            setOpenSection("samples");
            setNotice("Opened sample library");
          }}
          onOpenProject={() => projectInputRef.current?.click()}
          onAddProjectToPdf={() => pdfProjectInputRef.current?.click()}
          onImportDieline={() => menuDielineInputRef.current?.click()}
          onSaveProject={saveProjectFile}
          onSaveDraft={() => void saveAs()}
          onCopyProjectUrl={() => void copyProjectUrl()}
          onFollowInstructions={followInstructions}
          onOpenDraft={(draft) => void openDraft(draft)}
          onDeleteDraft={(draft) => void deleteDraft(draft)}
          onExport={(format) => void exportProject(format)}
          onSetViewLayout={applyViewLayout}
          onUpdatePreferences={updatePreferences}
          onSetProjection={(projection) => {
            state.execute("view.setProjection", { projection });
            updatePreferences({ cameraType: projection });
          }}
        />
        <button
          type="button"
          className="sidebar-edge-toggle"
          aria-label="Toggle Sidebar"
          title="Toggle Sidebar"
          onClick={() => setSidebarCollapsed((current) => !current)}
        >
          <Icon
            name={sidebarCollapsed ? "chevron-right" : "chevron-left"}
            size={12}
          />
        </button>
        <input
          ref={projectInputRef}
          className="hidden-file"
          type="file"
          accept={PROJECT_FILE_ACCEPT}
          aria-label="Open a PackCAD PDF or JSON project"
          onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = "";
            if (file) void openProjectFile(file);
          }}
        />
        <input
          ref={pdfProjectInputRef}
          className="hidden-file"
          type="file"
          accept=".pdf,application/pdf"
          aria-label="Add the current project to a PDF"
          onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = "";
            if (file) void addProjectToPdf(file);
          }}
        />
        <input
          ref={menuDielineInputRef}
          className="hidden-file"
          type="file"
          accept={DIELINE_FILE_ACCEPT}
          onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = "";
            if (file) void importDielineFile(file);
          }}
        />

        <ViewportWorkspace
          project={displayedProject}
          foldPlayback={foldingPlayback.player}
          settlement={sharedSettlement.data}
          preferences={preferences}
          fitNonce={fitNonce}
          notice={notice}
          selectedFaceIndex={selectedFaceIndex}
          selectedFoldEdgeIndex={selectedFoldEdgeIndex}
          hoveredFoldEdgeIndex={hoveredFoldEdgeIndex}
          onSelectFace={(faceIndex) => {
            setSelectedFaceIndex(faceIndex);
            if (faceIndex !== null) setSelectedFoldEdgeIndex(null);
          }}
          onSelectFoldEdge={(edgeIndex) => {
            setSelectedFoldEdgeIndex(edgeIndex);
            if (edgeIndex !== null) setSelectedFaceIndex(null);
          }}
          onHoverFoldEdge={setHoveredFoldEdgeIndex}
          onSceneObject={setSceneObject}
          onViewport={setRenderViewport}
          onSetViewLayout={applyViewLayout}
          onFit={() => {
            setFitNonce((current) => current + 1);
            setNotice("Framed view");
          }}
          onToggleGridAxes={() => {
            const next = !(preferences.groundPlane || preferences.origin);
            updatePreferences({ groundPlane: next, origin: next });
            state.execute("view.setHelpers", { showHelpers: next });
            setNotice(next ? "Showed grid + axes" : "Hid grid + axes");
          }}
          onToggleShading={() => {
            const renderMode = state.content.renderMode === "solid"
              ? "technical"
              : "solid";
            state.execute("view.setRenderMode", { renderMode });
            setNotice("Toggled shading");
          }}
          onResetCamera={() => {
            state.execute("view.setCamera", { cameraPreset: "isometric" });
            setFitNonce((current) => current + 1);
            setNotice("Reset camera");
          }}
        />

        <Inspector
          open={inspectorOpen}
          project={displayedProject}
          displayedActiveStepId={foldingPlayback.frame.activeStepId}
          selectedFaceIndex={selectedFaceIndex}
          selectedFoldEdgeIndex={selectedFoldEdgeIndex}
          foldDiagnostics={sharedSettlement.diagnostics}
          foldStatus={foldStatus}
          preferences={preferences}
          onSetFixedPanel={(panelId: PanelId | null) =>
            state.execute("fold.setFixedPanel", { panelId })}
          onRenameOperation={(operationId, name) =>
            pauseAndExecute("pipeline.renameOperation", { operationId, name })}
          onSetChapter={(operationId, chapter) =>
            pauseAndExecute("pipeline.setChapter", { operationId, chapter })}
          onSetInstruction={(operationId, patch) =>
            pauseAndExecute("pipeline.setInstruction", { operationId, patch })}
          onCaptureView={() => {
            if (!renderViewport) return null;
            const { camera, controls } = renderViewport.camera;
            const { x, y, z } = camera.position.clone().sub(controls.target);
            return anglesFromDirection([x, y, z]);
          }}
          onToggleConnection={(operationId, connectionId) =>
            pauseAndExecute("pipeline.toggleConnection", { operationId, connectionId })}
          onSetTargetAngle={(operationId, angleDegrees, groupIndex) =>
            pauseAndExecute("pipeline.setTargetAngle", {
              operationId,
              angleDegrees,
              groupIndex,
            })}
          onSetEnforcePrior={(operationId, value) =>
            pauseAndExecute("pipeline.enforcePrior", { operationId, value })}
          onToggleLockedFace={(operationId, faceId) =>
            pauseAndExecute("pipeline.toggleLockedFace", {
              operationId,
              faceId,
            })}
          onToggleGlueFace={(operationId, faceId) =>
            pauseAndExecute("pipeline.toggleGlueFace", {
              operationId,
              faceId,
            })}
          onSetCreaseAngle={(operationId, edgeId, angleDegrees) =>
            pauseAndExecute("pipeline.setCreaseAngle", {
              operationId,
              edgeId,
              angleDegrees,
            })}
          onSetCamera={(cameraPreset) =>
            state.execute("view.setCamera", { cameraPreset })}
          onSetHelpers={(showHelpers) =>
            state.execute("view.setHelpers", { showHelpers })}
          onSelectMaterial={(material) =>
            state.execute("material.select", { material })}
          onSelectMaterialSpec={selectMaterialSpec}
          onSetThickness={(thicknessMm) =>
            state.execute("material.setThickness", { thicknessMm })}
          onSetFoldAngle={setFoldAngle}
          onSetArtworkColor={(artworkColor) =>
            state.execute("artwork.setColor", { artworkColor })}
          onSetArtworkPlacement={(placement) =>
            state.execute("artwork.setPlacement", placement)}
          onResetArtworkPlacement={() =>
            state.execute("artwork.resetPlacement")}
          onToggleOperation={(operationId) =>
            pauseAndExecute("pipeline.toggleOperation", { operationId })}
          onMoveOperation={(operationId, direction) =>
            pauseAndExecute("pipeline.moveOperation", {
              operationId,
              direction,
            })}
          onToggleModifier={(modifierKey) =>
            pauseAndExecute("pipeline.toggleModifier", { modifierKey })}
        />

        {dieline && <Suspense fallback={<span role="status">Loading import preview…</span>}>
          <DielineDialog source={dieline} onCancel={() => setDieline(null)} onConfirm={confirmDieline} />
        </Suspense>}
        {draftConflict && <DraftConflict name={activeDocument.name} onResolve={resolveDraftConflict} onDownload={saveProjectFile} />}
        {restoredDraftName ? (
          <div className="restore-notice" role="status">
            <span>Restored “{restoredDraftName}”</span>
            <button type="button" onClick={() => void startFresh()}>
              Start fresh
            </button>
            <button
              type="button"
              aria-label="Dismiss restore notice"
              onClick={() => setRestoredDraftName(null)}
            >
              <Icon name="x" size={14} />
            </button>
          </div>
        ) : null}
        {importNotice ? (
          <div
            className={`import-notice ${importNotice.kind}`}
            role={importNotice.kind === "error" ? "alert" : "status"}
          >
            <span>{importNotice.message}</span>
            <button
              type="button"
              aria-label="Dismiss notice"
              onClick={() => setImportNotice(null)}
            >
              <Icon name="x" size={14} />
            </button>
          </div>
        ) : null}
        {mobileNoticeVisible ? (
          <div
            className="mobile-screen-notice"
            role="status"
            ref={measureMobileNotice}
          >
            <Icon name="monitor" size={20} />
            <span>
              PackCAD Mockup works on any device, but is optimized for larger
              screens.
            </span>
            <button
              type="button"
              aria-label="Dismiss screen-size notice"
              onClick={() => setMobileNoticeVisible(false)}
            >
              <Icon name="x" size={18} />
            </button>
          </div>
        ) : null}

        <PreferencesDialog
          open={preferencesOpen}
          project={state.content}
          preferences={preferences}
          onClose={() => setPreferencesOpen(false)}
          onRestoreDefaults={() => {
            setPreferences(defaultUiPreferences);
            window.localStorage.setItem(
              UI_PREFERENCES_STORAGE_KEY,
              JSON.stringify(defaultUiPreferences),
            );
            state.execute("view.setProjection", {
              projection: defaultUiPreferences.cameraType,
            });
            setNotice("Restored preference defaults");
          }}
          onUpdate={updatePreferencesAndProject}
          onSetViewLayout={applyViewLayout}
          onSelectMaterialSpec={selectMaterialSpec}
          onSetThickness={(thicknessMm) =>
            state.execute("material.setThickness", { thicknessMm })}
          onResetCamera={() => {
            state.execute("view.setCamera", { cameraPreset: "isometric" });
            setFitNonce((current) => current + 1);
          }}
        />
        {renderOpen && !renderer ? (
          <div className="dialog-backdrop">
            <button type="button" onClick={() => setRenderOpen(false)}>
              <span role="status">Loading Render…</span> Cancel
            </button>
          </div>
        ) : null}
        {RenderDialog ? (
          <RenderDialog
            key={activeDocument.id}
            projectName={activeDocument.name}
            project={state.content}
            showArtwork={preferences.panelColorMode === "artwork" && state.content.renderMode !== "technical"}
            onSetFinishes={(side, layers) => state.execute("artwork.setFinishes", { side, layers })}
            open={renderOpen}
            blockedBy={renderBlockedBy}
            viewport={renderViewport}
            sceneObject={sceneObject}
            onClose={() => setRenderOpen(false)}
          />
        ) : null}
      </main>
    </div>
  );
}
