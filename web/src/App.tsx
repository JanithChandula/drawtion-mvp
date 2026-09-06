import { useCallback, useEffect, useRef, useState } from "react";
import { Excalidraw } from "@excalidraw/excalidraw";
import type {
  ExcalidrawImperativeAPI,
  AppState,
  BinaryFiles,
} from "@excalidraw/excalidraw/types/types";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/types/element/types";
import { t } from "./i18n";

const EDGE_BASE = import.meta.env.VITE_EDGE_BASE as string; // e.g. https://<ref>.supabase.co/functions/v1
const SAVE_DEBOUNCE_MS = 3000;

type Status = "loading" | "ready" | "saving" | "saved" | "error" | "readonly";

function parseLocation(): { id: string | null; token: string | null } {
  // Path form: /b/<id>   Hash form: #k=<token>
  const match = window.location.pathname.match(/\/b\/([^/]+)/);
  const id = match ? decodeURIComponent(match[1]) : null;
  const hash = new URLSearchParams(window.location.hash.replace(/^#/, ""));
  const token = hash.get("k");
  return { id, token };
}

export default function App() {
  const [status, setStatus] = useState<Status>("loading");
  const [initialData, setInitialData] = useState<{
    elements: readonly ExcalidrawElement[];
    appState: Partial<AppState>;
    files: BinaryFiles;
  } | null>(null);

  const apiRef = useRef<ExcalidrawImperativeAPI | null>(null);
  const { id, token } = useRef(parseLocation()).current;
  const saveTimer = useRef<number | undefined>(undefined);
  const lastSavedHash = useRef<string>("");

  // Load the board scene once.
  useEffect(() => {
    if (!id || !token) {
      setStatus("readonly");
      setInitialData({ elements: [], appState: {}, files: {} });
      return;
    }
    (async () => {
      try {
        const res = await fetch(
          `${EDGE_BASE}/board?id=${encodeURIComponent(id)}&k=${encodeURIComponent(token)}`
        );
        if (!res.ok) throw new Error(String(res.status));
        const { scene } = await res.json();
        const parsed = typeof scene === "string" ? JSON.parse(scene || "{}") : scene ?? {};
        setInitialData({
          elements: parsed.elements ?? [],
          appState: { ...(parsed.appState ?? {}), collaborators: new Map() },
          files: parsed.files ?? {},
        });
        setStatus("ready");
      } catch {
        setStatus("error");
        setInitialData({ elements: [], appState: {}, files: {} });
      }
    })();
  }, [id, token]);

  // Save the current scene to the backend. Pulls all data from the Excalidraw
  // API ref at call time so we always get the latest state (including files
  // that may have loaded asynchronously after an image was added).
  const persist = useCallback(() => {
    if (!id || !token || !apiRef.current) return;

    const api = apiRef.current;
    const elements = api.getSceneElements();
    const appState = api.getAppState();
    const files = api.getFiles();

    // Build the scene object directly — serializeAsJSON can drop files
    // in some Excalidraw versions.
    const scene = {
      elements: elements.map((el) => ({ ...el })),
      appState: {
        viewBackgroundColor: appState.viewBackgroundColor,
        gridSize: appState.gridSize,
        gridStep: appState.gridStep,
        gridModeEnabled: appState.gridModeEnabled,
      },
      files: files,
    };

    setStatus("saving");
    fetch(`${EDGE_BASE}/board`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id, k: token, scene }),
    })
      .then((res) => {
        if (!res.ok) console.error("[JotLayer] Save failed:", res.status);
        setStatus(res.ok ? "saved" : "error");
      })
      .catch((err) => {
        console.error("[JotLayer] Save error:", err);
        setStatus("error");
      });
  }, [id, token]);

  // Lightweight fingerprint: element count + total versions + file IDs.
  // Skips cursor/selection/scroll-only appState noise.
  const contentHash = useCallback((elements: readonly ExcalidrawElement[], files: BinaryFiles) => {
    const active = elements.filter((e) => !e.isDeleted);
    if (active.length === 0 && Object.keys(files).length === 0) return "empty";
    const versions = active.reduce((sum, e) => sum + (e.version ?? 0), 0);
    const fileKeys = Object.keys(files).sort().join(",");
    return `${active.length}:${versions}:${fileKeys}`;
  }, []);

  const onChange = useCallback(
    (elements: readonly ExcalidrawElement[], _appState: AppState, files: BinaryFiles) => {
      if (status === "readonly") return;

      const hash = contentHash(elements, files);
      if (hash === lastSavedHash.current || hash === "empty") return;

      window.clearTimeout(saveTimer.current);
      saveTimer.current = window.setTimeout(() => {
        lastSavedHash.current = hash;
        persist();
      }, SAVE_DEBOUNCE_MS);
    },
    [persist, status, contentHash]
  );

  if (!initialData) return null;

  return (
    <div style={{ height: "100vh", width: "100vw", position: "relative" }}>
      <Excalidraw
        excalidrawAPI={(api) => (apiRef.current = api)}
        initialData={initialData}
        onChange={onChange}
        viewModeEnabled={status === "readonly"}
      />
      <StatusBadge status={status} />
    </div>
  );
}

function StatusBadge({ status }: { status: Status }) {
  const label: Record<Status, string> = {
    loading: t.boardLoading,
    ready: "",
    saving: t.boardSaving,
    saved: t.boardSaved,
    error: t.boardSaveFailed,
    readonly: t.boardReadOnly,
  };
  if (!label[status]) return null;
  return (
    <div
      style={{
        position: "absolute",
        top: 10,
        right: 12,
        zIndex: 10,
        padding: "4px 10px",
        borderRadius: 999,
        fontSize: 12,
        fontFamily: "system-ui, sans-serif",
        background: status === "error" ? "#fdecea" : "rgba(0,0,0,0.06)",
        color: status === "error" ? "#b3261e" : "#444",
        pointerEvents: "none",
      }}
    >
      {label[status]}
    </div>
  );
}
