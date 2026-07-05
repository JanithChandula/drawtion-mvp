import { useCallback, useEffect, useRef, useState } from "react";
import { Excalidraw, serializeAsJSON } from "@excalidraw/excalidraw";
import type {
  ExcalidrawImperativeAPI,
  AppState,
  BinaryFiles,
} from "@excalidraw/excalidraw/types/types";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/types/element/types";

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

  const persist = useCallback(
    (elements: readonly ExcalidrawElement[], appState: AppState) => {
      if (!id || !token) return;
      // Always pull the latest files from the API — image data loads
      // asynchronously and may not be in the onChange files parameter yet.
      const files = apiRef.current?.getFiles() ?? {};
      const sceneJson = serializeAsJSON(elements, appState, files, "local");
      setStatus("saving");
      fetch(`${EDGE_BASE}/board`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id, k: token, scene: JSON.parse(sceneJson) }),
      })
        .then((res) => setStatus(res.ok ? "saved" : "error"))
        .catch(() => setStatus("error"));
    },
    [id, token]
  );

  // Build a lightweight fingerprint of elements + files to detect real content changes.
  // Avoids saving on cursor/selection/scroll-only appState changes.
  const contentHash = useCallback((elements: readonly ExcalidrawElement[], files: BinaryFiles) => {
    const active = elements.filter((e) => !e.isDeleted);
    if (active.length === 0 && Object.keys(files).length === 0) return "empty";
    // version increments on every mutation to an element
    const versions = active.reduce((sum, e) => sum + (e.version ?? 0), 0);
    const fileCount = Object.keys(files).length;
    return `${active.length}:${versions}:${fileCount}`;
  }, []);

  const onChange = useCallback(
    (elements: readonly ExcalidrawElement[], appState: AppState, files: BinaryFiles) => {
      if (status === "readonly") return;

      const hash = contentHash(elements, files);
      // Skip if neither elements nor files have changed (cursor/selection/scroll noise)
      if (hash === lastSavedHash.current || hash === "empty") return;

      window.clearTimeout(saveTimer.current);
      saveTimer.current = window.setTimeout(() => {
        lastSavedHash.current = hash;
        persist(elements, appState);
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
    loading: "Loading…",
    ready: "",
    saving: "Saving…",
    saved: "Saved",
    error: "Save failed",
    readonly: "Read only",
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
