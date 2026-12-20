import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { atom, createStore, useAtomValue } from "jotai";
import {
  IconCheck, IconCopy, IconDots, IconFileImport, IconPencil, IconPlus, IconSearch, IconTrash, IconX,
} from "@tabler/icons-react";
import type { Collection, DrawingMetadata } from "../editor/utils/indexdb";

const relative = new Intl.RelativeTimeFormat("en", { numeric: "auto" });
const absolute = new Intl.DateTimeFormat("en", { dateStyle: "medium" });

export function editedLabel(time: number, now = Date.now()) {
  const seconds = Math.round((time - now) / 1000);
  const steps: [Intl.RelativeTimeFormatUnit, number][] = [["second", 60], ["minute", 60], ["hour", 24], ["day", 7]];
  let value = seconds;
  for (const [unit, size] of steps) {
    if (Math.abs(value) < size) return unit === "second" ? "Edited just now" : `Edited ${relative.format(value, unit)}`;
    value = Math.round(value / size);
  }
  return `Edited ${absolute.format(time)}`;
}

// Share one clock between labels without re-filtering boards or rendering thumbnails.
const clockAtom = atom(Date.now());
clockAtom.onMount = (setNow) => {
  setNow(Date.now());
  const timer = setInterval(() => setNow(Date.now()), 30_000);
  return () => clearInterval(timer);
};

function EditedTime({ time }: { time: number }) {
  return <small>{editedLabel(time, useAtomValue(clockAtom))}</small>;
}

/** Inline text field used for renaming boards and naming collections. */
export function InlineName({ value, label, commit, cancel, className }: {
  value: string; label: string; commit: (name: string) => void; cancel: () => void; className?: string;
}) {
  const [draft, setDraft] = useState(value);
  const done = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => { input.current?.focus(); input.current?.select(); }, []);
  const finish = (save: boolean) => {
    if (done.current) return;
    done.current = true;
    const name = draft.trim();
    if (save && name && name !== value) commit(name);
    else cancel();
  };
  return <input ref={input} className={className ?? "boards-inline-name"} aria-label={label} value={draft}
    maxLength={100} spellCheck={false}
    onChange={(event) => setDraft(event.target.value)}
    onBlur={() => finish(true)}
    onPointerDown={(event) => event.stopPropagation()}
    onKeyDown={(event) => {
      event.stopPropagation();
      if (event.key === "Enter") { event.preventDefault(); finish(true); }
      else if (event.key === "Escape") { event.preventDefault(); finish(false); }
    }} />;
}

function Menu({ anchor, close, children }: { anchor: HTMLElement; close: () => void; children: ReactNode }) {
  const menu = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState<{ top: number; left: number }>();
  // Mount inside the sidebar: Excalidraw closes a floating sidebar on any pointer press outside it,
  // which unmounted the menu before its click landed (Delete/Rename silently did nothing).
  const host = anchor.closest<HTMLElement>(".sidebar") ?? anchor.closest<HTMLElement>(".excalidraw") ?? document.body;
  useLayoutEffect(() => {
    const rect = anchor.getBoundingClientRect();
    const origin = host.getBoundingClientRect();
    const height = menu.current?.offsetHeight ?? 0;
    const width = menu.current?.offsetWidth ?? 200;
    const top = rect.bottom + 4 + height > window.innerHeight ? Math.max(8, rect.top - height - 4) : rect.bottom + 4;
    const left = Math.max(8, Math.min(rect.right - width, window.innerWidth - width - 8));
    setPosition({ top: top - origin.top, left: left - origin.left });
  }, [anchor, host]);
  useEffect(() => {
    const onPointer = (event: PointerEvent) => {
      if (!(event.target instanceof Node) || (!menu.current?.contains(event.target) && !anchor.contains(event.target))) close();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") { event.stopPropagation(); close(); anchor.focus(); }
    };
    document.addEventListener("pointerdown", onPointer, true);
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("pointerdown", onPointer, true);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [anchor, close]);
  useEffect(() => { menu.current?.querySelector<HTMLElement>("button, input")?.focus(); }, []);
  return createPortal(<div ref={menu} role="menu" className="boards-menu"
    style={{ top: position?.top ?? -9999, left: position?.left ?? -9999 }}>{children}</div>, host);
}

// Autosaves change only the sidebar's search index and edit times. Keep them
// outside the editor render tree, including when the sidebar is docked.
type Edit = Pick<DrawingMetadata, "updatedAt" | "searchText">;
const editsAtom = atom(new Map<string, Edit>());
export function createBoardEdits() {
  const store = createStore();
  return {
    store,
    saved({ id, updatedAt, searchText }: DrawingMetadata) {
      store.set(editsAtom, (edits) => new Map(edits).set(id, { updatedAt, searchText }));
    },
    prune(boards: DrawingMetadata[]) {
      const edits = store.get(editsAtom);
      if (!edits.size) return;
      const pending = new Map<string, Edit>();
      for (const board of boards) {
        const edit = edits.get(board.id);
        if (edit && edit.updatedAt > board.updatedAt) pending.set(board.id, edit);
      }
      if (pending.size !== edits.size) store.set(editsAtom, pending);
    },
  };
}

export type BoardsPanelProps = {
  edits: ReturnType<typeof createBoardEdits>;
  boards: DrawingMetadata[];
  collections: Collection[];
  activeId?: string;
  search: string;
  setSearch: (value: string) => void;
  collectionId: string;
  selectCollection: (id: string) => void;
  refresh: () => void;
  open: (id: string) => void;
  create: () => void;
  rename: (id: string, name: string) => void;
  duplicate: (id: string) => void;
  remove: (board: DrawingMetadata) => void;
  toggleCollection: (board: DrawingMetadata, collectionId: string, enabled: boolean) => void;
  createCollection: (name: string) => void;
  renameCollection: (id: string, name: string) => void;
  removeCollection: (collection: Collection) => void;
  importFiles: () => void;
};

export function BoardsPanel(props: BoardsPanelProps) {
  const { collections, activeId, search, collectionId } = props;
  const edits = useAtomValue(editsAtom, { store: props.edits.store });
  const boards = props.boards.map((board) => {
    const edit = edits.get(board.id);
    return edit && edit.updatedAt >= board.updatedAt ? { ...board, ...edit } : board;
  });
  const [renaming, setRenaming] = useState<string>();
  const [menu, setMenu] = useState<{ board: DrawingMetadata; anchor: HTMLElement }>();
  const [collectionMenu, setCollectionMenu] = useState<{ collection: Collection; anchor: HTMLElement }>();
  const [naming, setNaming] = useState<"new" | string>();
  const terms = search.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  const filtered = boards.filter((board) => {
    const text = `${board.name} ${board.searchText ?? ""}`.toLocaleLowerCase();
    return (!collectionId || board.collectionIds.includes(collectionId)) && terms.every((term) => text.includes(term));
  });

  return <div className="boards-panel">
    <div className="boards-toolbar">
      <label className="boards-search">
        <IconSearch size={16} aria-hidden />
        <input aria-label="Search boards" placeholder="Search boards" value={search}
          onFocus={props.refresh}
          onKeyDown={(event) => { event.stopPropagation(); if (event.key === "Escape" && search) props.setSearch(""); }}
          onChange={(event) => props.setSearch(event.target.value)} />
        {search && <button type="button" className="boards-search-clear" aria-label="Clear search"
          onClick={() => props.setSearch("")}><IconX size={14} /></button>}
      </label>
      <button type="button" className="boards-button boards-button--primary" onClick={props.create} title="New board">
        <IconPlus size={16} aria-hidden /> New
      </button>
    </div>

    <div className="boards-collections" role="group" aria-label="Collections">
      <button type="button" className="boards-chip" aria-pressed={!collectionId}
        onClick={() => props.selectCollection("")}>All boards</button>
      {collections.map((collection) => naming === collection.id
        ? <InlineName key={collection.id} className="boards-chip boards-chip--input" label="Collection name"
            value={collection.name} cancel={() => setNaming(undefined)}
            commit={(name) => { props.renameCollection(collection.id, name); setNaming(undefined); }} />
        : <button type="button" key={collection.id} className="boards-chip" aria-pressed={collectionId === collection.id}
            onClick={() => props.selectCollection(collection.id)}
            onDoubleClick={() => setNaming(collection.id)}
            onContextMenu={(event) => { event.preventDefault(); setCollectionMenu({ collection, anchor: event.currentTarget }); }}>
            {collection.name}
          </button>)}
      {naming === "new"
        ? <InlineName className="boards-chip boards-chip--input" label="New collection name" value=""
            cancel={() => setNaming(undefined)}
            commit={(name) => { props.createCollection(name); setNaming(undefined); }} />
        : <button type="button" className="boards-chip boards-chip--add" aria-label="New collection" title="New collection"
            onClick={() => setNaming("new")}><IconPlus size={14} /></button>}
    </div>

    <ul className="boards-list" aria-label="Boards">
      {filtered.map((board) => <li key={board.id} className="boards-item" data-active={board.id === activeId}>
        {renaming === board.id
          ? <div className="boards-open">
              <Thumbnail board={board} />
              <span className="boards-meta">
                <InlineName label="Board name" value={board.name} cancel={() => setRenaming(undefined)}
                  commit={(name) => { props.rename(board.id, name); setRenaming(undefined); }} />
                <EditedTime time={board.updatedAt} />
              </span>
            </div>
          : <button type="button" className="boards-open" aria-current={board.id === activeId ? "page" : undefined}
              title="Open board. Double-click the name to rename."
              onClick={() => props.open(board.id)}>
              <Thumbnail board={board} />
              <span className="boards-meta">
                <strong onDoubleClick={(event) => { event.stopPropagation(); setRenaming(board.id); }}>{board.name}</strong>
                <EditedTime time={board.updatedAt} />
              </span>
            </button>}
        <button type="button" className="boards-more" aria-label={`Options for ${board.name}`} aria-haspopup="menu"
          aria-expanded={menu?.board.id === board.id}
          onClick={(event) => setMenu(menu?.board.id === board.id ? undefined : { board, anchor: event.currentTarget })}>
          <IconDots size={16} />
        </button>
      </li>)}
    </ul>
    {!filtered.length && <p className="boards-empty">
      {boards.length ? "No boards match the current search or collection." : "No boards yet."}
    </p>}

    <div className="boards-footer">
      <button type="button" className="boards-button" onClick={props.importFiles}>
        <IconFileImport size={16} aria-hidden /> Import drawings or libraries
      </button>
      <small>{boards.length === 1 ? "1 board" : `${boards.length} boards`} · stored in this browser</small>
    </div>

    {menu && <Menu anchor={menu.anchor} close={() => setMenu(undefined)}>
      <button type="button" role="menuitem" onClick={() => { setMenu(undefined); setRenaming(menu.board.id); }}>
        <IconPencil size={16} aria-hidden /> Rename
      </button>
      <button type="button" role="menuitem" onClick={() => { setMenu(undefined); props.duplicate(menu.board.id); }}>
        <IconCopy size={16} aria-hidden /> Duplicate
      </button>
      {collections.length > 0 && <>
        <div className="boards-menu-label">Collections</div>
        {collections.map((collection) => {
          const member = menu.board.collectionIds.includes(collection.id);
          return <button type="button" role="menuitemcheckbox" aria-checked={member} key={collection.id}
            onClick={() => {
              props.toggleCollection(menu.board, collection.id, !member);
              setMenu({ ...menu, board: { ...menu.board, collectionIds: member
                ? menu.board.collectionIds.filter((id) => id !== collection.id)
                : [...menu.board.collectionIds, collection.id] } });
            }}>
            <span className="boards-menu-check">{member && <IconCheck size={15} />}</span>{collection.name}
          </button>;
        })}
      </>}
      <hr />
      <button type="button" role="menuitem" className="is-danger" onClick={() => { setMenu(undefined); props.remove(menu.board); }}>
        <IconTrash size={16} aria-hidden /> Delete board
      </button>
    </Menu>}

    {collectionMenu && <Menu anchor={collectionMenu.anchor} close={() => setCollectionMenu(undefined)}>
      <button type="button" role="menuitem" onClick={() => { setCollectionMenu(undefined); setNaming(collectionMenu.collection.id); }}>
        <IconPencil size={16} aria-hidden /> Rename collection
      </button>
      <button type="button" role="menuitem" className="is-danger" onClick={() => {
        setCollectionMenu(undefined);
        props.removeCollection(collectionMenu.collection);
      }}>
        <IconTrash size={16} aria-hidden /> Delete collection
      </button>
    </Menu>}
  </div>;
}

function Thumbnail({ board }: { board: DrawingMetadata }) {
  return <span className="boards-thumb" aria-hidden>
    {board.thumbnail ? <img src={board.thumbnail} alt="" draggable={false} />
      : <span className="boards-thumb-empty">{board.name.trim().charAt(0).toUpperCase() || "·"}</span>}
  </span>;
}
