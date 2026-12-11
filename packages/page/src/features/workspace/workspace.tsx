import "@excalidraw/excalidraw/index.css";
import "./workspace.css";
import { useCallback, useEffect, useRef, useState } from "react";
import { Provider } from "jotai";
import { toast } from "sonner";
import { clearFontSlot, getFontConfig, updateFontSlot, type FontConfig } from "excali-shared";
import { loadLibraryFromBlob, mergeLibraryItems } from "@excalidraw/excalidraw";
import type { LibraryItems } from "@excalidraw/excalidraw/types";
import {
  IconChevronDown, IconFile, IconFolder, IconGridDots, IconPlus, IconSearch,
  IconSettings, IconUpload, IconX,
} from "@tabler/icons-react";
import { CanvasEditor, type CanvasHandle } from "./canvas-editor";
import { WorkspaceDialog } from "./dialog";
import { useEditorTheme } from "../editor/hooks/use-editor-theme";
import {
  type Collection, type Drawing, type DrawingMetadata, createCollection, getCanvas, getCollections,
  getDrawings, saveDrawing, updateDrawing,
} from "../editor/utils/indexdb";
import { exportBackup, exportCanvas, importBackup, importCanvasFile, newCanvas } from "./workspace-files";
import { getLocalStorage, KeyForLibraryItems, setLocalStorage } from "../editor/utils/local";

const TABS_KEY = "exgalidraw-tabs-v1";
const EMPTY_FONTS: FontConfig = { handwriting: null, normal: null, code: null };
const FONT_SLOTS = { handwriting: "Handwriting", normal: "Regular", code: "Code" } as const;

function savedTabs() {
  try {
    const saved = JSON.parse(localStorage.getItem(TABS_KEY) ?? "null");
    if (saved && Array.isArray(saved.tabs)) return saved as { tabs: string[]; active: string };
  } catch { /* The gallery can restore a fresh tab list. */ }
  return { tabs: [], active: "" };
}

function describeError(error: unknown) {
  return error instanceof Error ? error.message : "The workspace operation failed.";
}

function Settings({ close, flush }: { close: () => void; flush: () => Promise<boolean> }) {
  const [fonts, setFonts] = useState<FontConfig>(EMPTY_FONTS);
  const [busy, setBusy] = useState(false);
  const [changed, setChanged] = useState(false);
  useEffect(() => { void getFontConfig().then((value) => setFonts(value ?? EMPTY_FONTS)); }, []);
  return <WorkspaceDialog title="Settings" close={close}>
    <div className="workspace-form">
      <h3>Custom fonts</h3>
      <p>Upload a TTF, WOFF, or WOFF2 font to replace the corresponding font slot on this device.</p>
      {(Object.keys(FONT_SLOTS) as (keyof FontConfig)[]).map((slot) => <div className="font-row" key={slot}>
        <div><strong>{FONT_SLOTS[slot]}</strong><small>
          {fonts[slot]?.type === "custom" ? fonts[slot].family : "Built-in font"}
        </small></div>
        <label className="workspace-file-button">Upload<span className="sr-only"> {FONT_SLOTS[slot]} font</span>
          <input type="file" accept=".ttf,.woff,.woff2" disabled={busy} onChange={async (event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (!file) return;
            setBusy(true);
            try {
              if (!/\.(ttf|woff2?)$/i.test(file.name) || file.size > 15 * 1024 * 1024) {
                throw new Error("Choose a TTF, WOFF, or WOFF2 file under 15 MB.");
              }
              const buffer = await file.arrayBuffer();
              await new FontFace("Exgalidraw font validation", buffer).load();
              const source = { type: "custom" as const, family: file.name, data: new Uint8Array(buffer) };
              await updateFontSlot(slot, source);
              setFonts((current) => ({ ...current, [slot]: source }));
              setChanged(true);
            } catch (error) { toast.error(describeError(error)); }
            finally { setBusy(false); }
          }} />
        </label>
        {fonts[slot] && <button disabled={busy} onClick={async () => {
          try {
            await clearFontSlot(slot);
            setFonts((current) => ({ ...current, [slot]: null }));
            setChanged(true);
          } catch (error) { toast.error(describeError(error)); }
        }}>Remove</button>}
      </div>)}
      {changed && <div className="workspace-dialog-actions">
        <button className="workspace-primary" onClick={async () => {
          if (await flush()) location.reload();
          else toast.error("Resolve the pending canvas save before reloading.");
        }}>Reload to apply fonts</button>
      </div>}
    </div>
  </WorkspaceDialog>;
}

export default function Workspace({ codeFont }: { codeFont: string }) {
  const [boards, setBoards] = useState<DrawingMetadata[]>([]);
  const [collections, setCollections] = useState<Collection[]>([]);
  const [tabs, setTabs] = useState<string[]>([]);
  const [active, setActive] = useState<Drawing>();
  const [instance, setInstance] = useState(0);
  const [gallery, showGallery] = useState(false);
  const galleryVisible = useRef(false);
  const [settings, showSettings] = useState(false);
  const [exportMenu, showExport] = useState(false);
  const [search, setSearch] = useState("");
  const [collectionId, selectCollection] = useState("");
  const [prompt, setPrompt] = useState<{ kind: "rename" | "collection"; value: string; id?: string }>();
  const [failure, setFailure] = useState<string>();
  const [reload, retryLoad] = useState(0);
  const [droppedTab, setDroppedTab] = useState<string>();
  const canvas = useRef<CanvasHandle>(null);
  const drag = useRef<string | undefined>(undefined);
  const busy = useRef(false);
  const importInput = useRef<HTMLInputElement>(null);
  const { theme, handleThemeChange } = useEditorTheme();
  useEffect(() => { galleryVisible.current = gallery; }, [gallery]);
  const onCanvasSaved = useCallback((drawing: Drawing) => {
    if (!galleryVisible.current) return;
    setBoards((current) => current.map((board) => board.id === drawing.id
      ? { ...board, updatedAt: drawing.updatedAt, searchText: drawing.searchText }
      : board));
  }, []);

  const refresh = useCallback(async () => {
    const [drawings, groups] = await Promise.all([getDrawings(), getCollections()]);
    setBoards(drawings);
    setCollections(groups);
    return drawings;
  }, []);

  useEffect(() => {
    let cancelled = false;
    const boot = async () => {
      const drawings = await refresh();
      if (cancelled) return;
      const saved = savedTabs();
      const existing = [...new Set(saved.tabs)].filter((id) => drawings.some((board) => board.id === id));
      const id = existing.includes(saved.active) ? saved.active : existing[0] ?? drawings[0]?.id;
      let drawing = id ? await getCanvas(id) : undefined;
      if (!drawing) {
        drawing = newCanvas();
        await saveDrawing(drawing);
        await refresh();
      }
      if (!cancelled) {
        setActive(drawing);
        setTabs(existing.includes(drawing.id) ? existing : [...existing, drawing.id]);
        setFailure(undefined);
      }
    };
    void boot().catch((error) => { if (!cancelled) setFailure(describeError(error)); });
    const libraryError = () => toast.error("The browser could not save the library. Export a library file to keep a copy.");
    window.addEventListener("exgalidraw-library-error", libraryError);
    return () => {
      cancelled = true;
      window.removeEventListener("exgalidraw-library-error", libraryError);
    };
  }, [refresh, reload]);

  useEffect(() => {
    if (!active) return;
    try { localStorage.setItem(TABS_KEY, JSON.stringify({ tabs, active: active.id })); }
    catch { /* Canvas documents are stored separately in IndexedDB. */ }
  }, [tabs, active]);

  const flush = useCallback(async () => (await canvas.current?.flush()) ?? true, []);
  const run = useCallback(async (work: () => Promise<void>) => {
    if (busy.current) return;
    busy.current = true;
    try { await work(); }
    catch (error) { toast.error(describeError(error)); }
    finally { busy.current = false; }
  }, []);

  const openBoard = useCallback((id: string) => void run(async () => {
    if (id === active?.id || !(await flush())) return;
    const board = await getCanvas(id);
    if (!board) throw new Error("This board is no longer available.");
    setActive(board);
    setTabs((current) => current.includes(id) ? current : [...current, id]);
  }), [active?.id, flush, run]);

  const addBoard = (drawing = newCanvas()) => void run(async () => {
    if (!(await flush())) return;
    if (collectionId) drawing.collectionIds = [collectionId];
    await saveDrawing(drawing);
    await refresh();
    setTabs((current) => [...current, drawing.id]);
    setActive(drawing);
  });

  const closeTab = (id: string) => void run(async () => {
    const remaining = tabs.filter((item) => item !== id);
    if (active?.id !== id) { setTabs(remaining); return; }
    if (!(await flush())) return;
    const adjacent = remaining[Math.max(0, tabs.indexOf(id) - 1)];
    const next = adjacent ? await getCanvas(adjacent) : undefined;
    if (!next) {
      setActive(undefined);
      setTabs([]);
      try { localStorage.removeItem(TABS_KEY); } catch { /* Optional session preferences. */ }
      return;
    }
    setTabs(remaining);
    setActive(next);
  });

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === "o") {
        event.preventDefault();
        event.stopPropagation();
        if (!document.querySelector("dialog[open]")) importInput.current?.click();
        return;
      }
      if (!active || !event.altKey || !(event.ctrlKey || event.metaKey) || tabs.length < 2) return;
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      event.preventDefault();
      const offset = event.key === "ArrowRight" ? 1 : -1;
      openBoard(tabs[(tabs.indexOf(active.id) + offset + tabs.length) % tabs.length]);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [active, tabs, openBoard]);

  const filtered = boards.filter((board) => {
    const terms = search.trim().toLocaleLowerCase().split(/\s+/);
    const text = `${board.name} ${board.searchText ?? ""}`.toLocaleLowerCase();
    return (!collectionId || board.collectionIds.includes(collectionId)) && terms.every((term) => text.includes(term));
  });
  const activeName = boards.find((board) => board.id === active?.id)?.name ?? active?.name ?? "Drawing";
  const rename = (board: DrawingMetadata) => setPrompt({ kind: "rename", id: board.id, value: board.name });
  const recover = (copy: boolean, content?: ReturnType<CanvasHandle["snapshot"]>) => void run(async () => {
    if (!active) return;
    if (copy) {
      const duplicate = newCanvas(`${activeName} (recovered)`, content ?? canvas.current?.snapshot());
      await saveDrawing(duplicate);
      setTabs((current) => [...current, duplicate.id]);
      setActive(duplicate);
    } else {
      const newer = await getCanvas(active.id);
      if (!newer) throw new Error("This board was deleted. Save your pending edits as a copy.");
      setActive(newer);
      setInstance((value) => value + 1);
    }
    await refresh();
  });

  return <main className="exgalidraw-workspace">
    <header className="workspace-bar">
      <div className="workspace-brand"><img alt="" className="workspace-logo" src={`${import.meta.env.BASE_URL}exgalidraw-icon.png`} /><span>Exgalidraw</span></div>
      <div className="workspace-tabstrip">
        <div className="workspace-tabs" role="tablist" aria-label="Open canvases">
          {tabs.map((id) => {
            const board = boards.find((item) => item.id === id);
            const name = board?.name ?? "Untitled canvas";
            return <div key={id} draggable={tabs.length > 1}
              className="workspace-tab" data-active={active?.id === id} data-drop={droppedTab === id}
              onDragStart={(event) => { drag.current = id; event.dataTransfer.setData("text/plain", id); }}
              onDragOver={(event) => { if (drag.current && drag.current !== id) { event.preventDefault(); setDroppedTab(id); } }}
              onDragEnd={() => { drag.current = undefined; setDroppedTab(undefined); }}
              onDrop={(event) => {
                event.preventDefault();
                const source = drag.current;
                if (source && source !== id) setTabs((old) => {
                  const next = old.filter((item) => item !== source);
                  next.splice(old.indexOf(id), 0, source);
                  return next;
                });
                drag.current = undefined;
                setDroppedTab(undefined);
              }}>
              <button role="tab" type="button" aria-selected={active?.id === id}
                title={name} onClick={() => openBoard(id)} onDoubleClick={() => board && rename(board)}>{name}</button>
              <button type="button" aria-label={`Close ${name}`} onClick={() => closeTab(id)}><IconX size={15} /></button>
            </div>;
          })}
        </div>
        <button type="button" className="workspace-icon" title="New canvas" aria-label="New canvas" onClick={() => addBoard()}><IconPlus size={19} /></button>
      </div>
      <div className="workspace-actions">
        <button className="workspace-primary" aria-expanded={gallery} title="Board gallery" onClick={() => {
          showGallery(!gallery);
          if (!gallery) void flush().then(refresh).catch((error) => toast.error(describeError(error)));
        }}><IconGridDots size={17} /><span>Board gallery</span></button>
        <div className="workspace-export">
          <button title="Export" aria-expanded={exportMenu} onClick={() => showExport(!exportMenu)}
            onKeyDown={(event) => { if (event.key === "Escape") showExport(false); }}>
            <IconUpload size={16} /><span>Export</span><IconChevronDown size={14} />
          </button>
          {exportMenu && <div className="workspace-dropdown">
            {([["excalidraw", "Excalidraw drawing"], ["png", "High-resolution PNG"],
              ["svg", "SVG image"], ["pdf", "Presentation PDF"]] as const).map(([format, label]) =>
              <button key={format} disabled={!active} onClick={() => {
                showExport(false);
                void run(async () => {
                  const api = canvas.current?.api();
                  if (api) await exportCanvas(api, activeName, format);
                });
              }}>{label}</button>)}
            <button onClick={() => { showExport(false); void run(async () => { if (await flush()) await exportBackup(); }); }}>
              Workspace backup
            </button>
          </div>}
        </div>
        <button title="Settings" onClick={() => showSettings(true)}><IconSettings size={17} /><span>Settings</span></button>
      </div>
    </header>
    <div className="workspace-content">
      {active ? <Provider key={`${active.id}:${instance}`}>
        <CanvasEditor drawing={active} theme={theme} changeTheme={handleThemeChange} codeFont={codeFont}
          handle={canvas} recover={recover} openFile={() => importInput.current?.click()} onSaved={onCanvasSaved} />
      </Provider> : <div className="workspace-empty">
        {failure ? <><h2>Workspace unavailable</h2><p role="alert">{failure}</p><button onClick={() => retryLoad((value) => value + 1)}>Try again</button></>
          : boards.length ? <><h2>Open a canvas</h2><button onClick={() => showGallery(true)}>Board gallery</button></>
            : <p>Opening workspace…</p>}
      </div>}
      {gallery && <aside className="workspace-gallery" aria-label="Board gallery">
        <header><h2>Board gallery</h2><button className="workspace-icon" aria-label="Close gallery" onClick={() => showGallery(false)}><IconX size={18} /></button></header>
        <label className="gallery-search"><IconSearch size={18} /><input aria-label="Search boards"
          placeholder="Search boards…" value={search}
          onFocus={() => void flush().then(refresh).catch((error) => toast.error(describeError(error)))}
          onChange={(event) => setSearch(event.target.value)} /></label>
        <div className="gallery-collection">
          <label>Collection<select value={collectionId} onChange={(event) => selectCollection(event.target.value)}>
            <option value="">All boards</option>
            {collections.map((collection) => <option key={collection.id} value={collection.id}>{collection.name}</option>)}
          </select></label>
          <button className="workspace-icon" aria-label="New collection" title="New collection"
            onClick={() => setPrompt({ kind: "collection", value: "" })}><IconPlus size={17} /></button>
        </div>
        <ul className="gallery-list">
          {filtered.map((board) => <li key={board.id}>
            <button className="gallery-open" onClick={() => openBoard(board.id)}>
              <IconFile size={20} /><span><strong>{board.name}</strong><small>
                {new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "short" }).format(board.updatedAt)}
              </small></span>
            </button>
            <details className="gallery-board-menu">
              <summary aria-label={`Options for ${board.name}`}>•••</summary>
              <div className="workspace-dropdown">
                <button onClick={(event) => { event.currentTarget.closest("details")!.open = false; rename(board); }}>Rename</button>
                {collections.map((collection) => <label key={collection.id}><input type="checkbox"
                  checked={board.collectionIds.includes(collection.id)} onChange={(event) => {
                    const enabled = event.target.checked;
                    void run(async () => {
                      const current = await getCanvas(board.id);
                      if (!current) return;
                      const collectionIds = enabled ? [...new Set([...current.collectionIds, collection.id])]
                        : current.collectionIds.filter((id) => id !== collection.id);
                      await updateDrawing(board.id, { collectionIds });
                      await refresh();
                    });
                  }} /><span>{collection.name}</span></label>)}
              </div>
            </details>
          </li>)}
        </ul>
        {!filtered.length && <p className="gallery-empty">No matching boards.</p>}
        <footer><button onClick={() => importInput.current?.click()}><IconFolder size={17} /> Import drawings or libraries</button></footer>
      </aside>}
    </div>
    <input ref={importInput} type="file" hidden multiple accept=".excalidraw,.excalidrawlib,.png,.svg,.zip" onChange={(event) => {
      const files = Array.from(event.target.files ?? []);
      event.target.value = "";
      if (!files.length) return;
      void run(async () => {
        if (!(await flush())) return;
        const imported: Drawing[] = [];
        let library = getLocalStorage<LibraryItems>(KeyForLibraryItems, []);
        let libraryChanged = false;
        let restored = false;
        for (const file of files) {
          try {
            const entries = /\.zip$/i.test(file.name) ? await importBackup(file) : [file];
            if (!entries) {
              restored = true;
              library = mergeLibraryItems(getLocalStorage<LibraryItems>(KeyForLibraryItems, []), library);
              continue;
            }
            for (const entry of entries) {
              try {
                if (/\.excalidrawlib$/i.test(entry.name)) {
                  library = mergeLibraryItems(library, await loadLibraryFromBlob(entry));
                  libraryChanged = true;
                } else {
                  const board = await importCanvasFile(entry);
                  await saveDrawing(board);
                  imported.push(board);
                }
              } catch (error) {
                toast.error(`${entry.name}: ${describeError(error)}`);
              }
            }
          } catch (error) {
            toast.error(`${file.name}: ${describeError(error)}`);
          }
        }
        if (libraryChanged || restored) setLocalStorage(KeyForLibraryItems, library);
        await refresh();
        if (imported.length) {
          setTabs((old) => [...old, ...imported.map((board) => board.id)]);
          setActive(imported.at(-1));
        } else if (active && restored) {
          setActive(await getCanvas(active.id));
          setInstance((value) => value + 1);
        } else if (libraryChanged) {
          await canvas.current?.api()?.updateLibrary({ libraryItems: library });
        }
        if (libraryChanged) toast.success("Excalidraw library imported.");
        if (restored) {
          toast.success("Workspace imported. Reload to apply any restored fonts.");
        }
      });
    }} />
    {settings && <Settings close={() => showSettings(false)} flush={flush} />}
    {prompt && <WorkspaceDialog title={prompt.kind === "rename" ? "Rename canvas" : "New collection"} close={() => setPrompt(undefined)}>
      <form className="workspace-form" onSubmit={(event) => {
        event.preventDefault();
        const name = prompt.value.trim();
        if (!name) return;
        void run(async () => {
          if (prompt.kind === "rename" && prompt.id) await updateDrawing(prompt.id, { name });
          else {
            const id = crypto.randomUUID();
            await createCollection({ id, name, createdAt: Date.now() });
            selectCollection(id);
          }
          await refresh();
          setPrompt(undefined);
        });
      }}>
        <label>Name<input autoFocus required maxLength={100} value={prompt.value}
          onChange={(event) => setPrompt({ ...prompt, value: event.target.value })} /></label>
        <div className="workspace-dialog-actions">
          <button type="button" onClick={() => setPrompt(undefined)}>Cancel</button>
          <button className="workspace-primary">Save</button>
        </div>
      </form>
    </WorkspaceDialog>}
  </main>;
}
