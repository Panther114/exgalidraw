import {
  useDeferredValue, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState,
  type KeyboardEvent as ReactKeyboardEvent, type ReactNode, type RefObject,
} from "react";
import { createPortal } from "react-dom";
import { atom, createStore, useAtomValue } from "jotai";
import { DndContext, MouseSensor, TouchSensor, useSensor, useSensors } from "@dnd-kit/core";
import { SortableContext, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import {
  IconArrowDown, IconArrowUp, IconCheck, IconCopy, IconDots, IconFileImport, IconFolder, IconGripVertical, IconListCheck, IconPencil, IconPin, IconPinnedOff, IconPlus,
  IconSearch, IconTrash, IconX,
} from "@tabler/icons-react";
import type { Collection, DrawingMetadata } from "../editor/utils/indexdb";

const relative = new Intl.RelativeTimeFormat("en", { numeric: "auto" });
const absolute = new Intl.DateTimeFormat("en", { dateStyle: "medium" });

const short = new Intl.RelativeTimeFormat("en", { numeric: "always", style: "narrow" });
const shortDate = new Intl.DateTimeFormat("en", { month: "short", day: "numeric" });

/** Edit time for the narrow column of the board list. */
export function shortTime(time: number, now = Date.now()) {
  const minutes = Math.floor(Math.max(0, now - time) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return short.format(-minutes, "minute");
  if (minutes < 24 * 60) return short.format(-Math.floor(minutes / 60), "hour");
  if (minutes < 7 * 24 * 60) return short.format(-Math.floor(minutes / 60 / 24), "day");
  return shortDate.format(time);
}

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
  const now = useAtomValue(clockAtom);
  return <small title={editedLabel(time, now)}><span className="sr-only">Edited </span>{shortTime(time, now)}</small>;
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
    maxLength={100} spellCheck={false} data-autofocus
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
  const onArrow = (event: ReactKeyboardEvent) => {
    const items = Array.from(menu.current?.querySelectorAll<HTMLElement>("button:not(:disabled)") ?? []);
    const current = items.indexOf(document.activeElement as HTMLElement);
    const next = event.key === "ArrowDown" ? (current + 1) % items.length
      : event.key === "ArrowUp" ? (current - 1 + items.length) % items.length
        : event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 : -1;
    if (next < 0) return;
    event.preventDefault();
    event.stopPropagation();
    items[next].focus();
  };
  return createPortal(<div ref={menu} role="menu" className="boards-menu" onKeyDown={onArrow}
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
    of: ({ id, updatedAt }: DrawingMetadata) => {
      const edit = store.get(editsAtom).get(id);
      return edit && edit.updatedAt >= updatedAt ? edit : undefined;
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

export const BOARD_SORTS = { edited: "Last edited", name: "Name", created: "Date created", manual: "Manual order" } as const;
export type BoardSort = keyof typeof BOARD_SORTS;
const byName = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

/** Pinned boards first, then the chosen order. */
export function sortBoards(boards: DrawingMetadata[], sort: BoardSort) {
  return [...boards].sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) ||
    (sort === "name" ? byName.compare(a.name, b.name) : sort === "created" ? b.createdAt - a.createdAt
      // Boards added after the last move come first, the newest on top.
      : sort === "manual" ? (a.order ?? -1) - (b.order ?? -1) || b.createdAt - a.createdAt
        : b.updatedAt - a.updatedAt));
}

/** The place of a moved board: next to a board that is on screen. Others may be hidden by a search or collection. */
export type BoardTarget = { before: string } | { after: string };

/**
 * All boards in their new order. Pinned boards stay together at the top, so a
 * board dropped among them is pinned, and a pinned one dropped below the others is not.
 */
export function moveInOrder(boards: DrawingMetadata[], sort: BoardSort, id: string, target: BoardTarget) {
  const sorted = sortBoards(boards, sort);
  const moved = sorted.find((board) => board.id === id);
  const rest = sorted.filter((board) => board !== moved);
  const next = "before" in target ? rest.findIndex((board) => board.id === target.before)
    : rest.findIndex((board) => board.id === target.after) + 1;
  if (!moved || next < 0 || ("after" in target && next === 0)) return sorted;
  const pinned = rest.slice(0, next).some((board) => !board.pinned) ? false
    : rest.slice(next).some((board) => board.pinned) ? true : moved.pinned;
  return rest.toSpliced(next, 0, { ...moved, pinned });
}

const termPattern = (terms: string[]) =>
  new RegExp(`(${terms.map((term) => term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`, "gi");

function Highlighted({ text, terms }: { text: string; terms: string[] }) {
  if (!terms.length) return text;
  // A capturing split puts the matches at the odd positions.
  return text.split(termPattern(terms)).map((part, index) => index % 2 ? <mark key={index}>{part}</mark> : part);
}

/** The part of a board's text around the first search term that its name does not explain. */
export function searchExcerpt(name: string, text: string, terms: string[]) {
  const missing = terms.filter((term) => !name.toLocaleLowerCase().includes(term));
  const match = missing.length ? termPattern(missing).exec(text) : null;
  if (!match) return;
  const start = Math.max(0, match.index - 24);
  const end = match.index + match[0].length + 60;
  return `${start ? "…" : ""}${text.slice(start, end).replace(/\s+/g, " ").trim()}${end < text.length ? "…" : ""}`;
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
  remove: (boards: DrawingMetadata[]) => void;
  setPinned: (ids: string[], pinned: boolean) => void;
  setMembership: (ids: string[], collectionId: string, enabled: boolean) => void;
  sort: BoardSort;
  setSort: (sort: BoardSort) => void;
  move: (id: string, target: BoardTarget) => void;
  /** Scroll position of the list, kept while the editor is replaced by another board. */
  scroll: RefObject<number>;
  /** Boards ticked for a joint action, or undefined outside selection mode. */
  picked: ReadonlySet<string> | undefined;
  setPicked: (ids: ReadonlySet<string> | undefined) => void;
  createCollection: (name: string) => void;
  renameCollection: (id: string, name: string) => void;
  removeCollection: (collection: Collection) => void;
  importFiles: () => void;
};

export function BoardsPanel(props: BoardsPanelProps) {
  const { collections, activeId, collectionId, picked } = props;
  const search = useDeferredValue(props.search);
  const edits = useAtomValue(editsAtom, { store: props.edits.store });
  const boards = useMemo(() => props.boards.map((board) => {
    const edit = edits.get(board.id);
    return edit && edit.updatedAt >= board.updatedAt ? { ...board, ...edit } : board;
  }), [props.boards, edits]);
  const [renaming, setRenaming] = useState<string>();
  const [menu, setMenu] = useState<{ board: DrawingMetadata; anchor: HTMLElement }>();
  const [collectionMenu, setCollectionMenu] = useState<{ collection: Collection; anchor: HTMLElement }>();
  const [naming, setNaming] = useState<"new" | string>();
  const [bulkMenu, setBulkMenu] = useState<HTMLElement>();
  const terms = useMemo(() => search.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean), [search]);
  const filtered = useMemo(() => sortBoards(boards.filter((board) => {
    if (collectionId && !board.collectionIds.includes(collectionId)) return false;
    if (!terms.length) return true;
    const text = `${board.name} ${board.searchText ?? ""}`.toLocaleLowerCase();
    return terms.every((term) => text.includes(term));
  }), props.sort), [boards, collectionId, terms, props.sort]);

  // A short press or click still opens the board. Touch scrolls unless the finger rests first.
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 6 } }),
  );
  /** Moves a board to the place of another one in the visible list. */
  const moveTo = (id: string, to: number) => {
    const from = filtered.findIndex((board) => board.id === id);
    const target = filtered[to];
    if (from >= 0 && target && to !== from) props.move(id, to < from ? { before: target.id } : { after: target.id });
  };
  const step = (id: string, offset: number) => moveTo(id, filtered.findIndex((board) => board.id === id) + offset);

  const list = useRef<HTMLUListElement>(null);
  useLayoutEffect(() => { if (list.current) list.current.scrollTop = props.scroll.current; }, [props.scroll]);
  // The first click of a double-click on a name must not open the board yet.
  const opening = useRef<{ id: string; timer: ReturnType<typeof setTimeout> }>(undefined);
  const openPending = useEffectEvent(() => {
    const pending = opening.current;
    if (!pending) return;
    clearTimeout(pending.timer);
    opening.current = undefined;
    props.open(pending.id);
  });
  const cancelPending = () => {
    clearTimeout(opening.current?.timer);
    opening.current = undefined;
  };
  // Closing the panel right after a click still opens the board.
  useEffect(() => () => openPending(), []);
  const lastPicked = useRef<string>(undefined);
  const pick = (id: string, range: boolean) => {
    const next = new Set(picked);
    const from = range ? filtered.findIndex((board) => board.id === lastPicked.current) : -1;
    const to = filtered.findIndex((board) => board.id === id);
    if (from >= 0) for (const board of filtered.slice(Math.min(from, to), Math.max(from, to) + 1)) next.add(board.id);
    else if (!next.delete(id)) next.add(id);
    lastPicked.current = id;
    props.setPicked(next);
  };
  const chosen = picked ? boards.filter((board) => picked.has(board.id)) : [];
  const allPinned = chosen.length > 0 && chosen.every((board) => board.pinned);

  return <div className="boards-panel">
    <div className="boards-toolbar">
      <label className="boards-search">
        <IconSearch size={16} aria-hidden />
        <input aria-label="Search boards" placeholder="Search boards" value={props.search}
          onFocus={props.refresh}
          onKeyDown={(event) => { event.stopPropagation(); if (event.key === "Escape" && props.search) props.setSearch(""); }}
          onChange={(event) => props.setSearch(event.target.value)} />
        {props.search && <button type="button" className="boards-search-clear" aria-label="Clear search"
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
        : <span key={collection.id} className="boards-chip-group">
            <button type="button" className="boards-chip" aria-pressed={collectionId === collection.id}
              onClick={() => props.selectCollection(collection.id)}
              onDoubleClick={() => setNaming(collection.id)}
              onContextMenu={(event) => { event.preventDefault(); setCollectionMenu({ collection, anchor: event.currentTarget }); }}>
              {collection.name}
            </button>
            {collectionId === collection.id && <button type="button" className="boards-chip-more" aria-haspopup="menu"
              aria-label={`Options for collection ${collection.name}`} title="Rename or delete the collection"
              aria-expanded={collectionMenu?.collection.id === collection.id}
              onClick={(event) => setCollectionMenu(collectionMenu ? undefined : { collection, anchor: event.currentTarget })}>
              <IconDots size={14} />
            </button>}
          </span>)}
      {naming === "new"
        ? <InlineName className="boards-chip boards-chip--input" label="New collection name" value=""
            cancel={() => setNaming(undefined)}
            commit={(name) => { props.createCollection(name); setNaming(undefined); }} />
        : <button type="button" className="boards-chip boards-chip--add" aria-label="New collection" title="New collection"
            onClick={() => setNaming("new")}><IconPlus size={14} /></button>}
    </div>

    <div className="boards-arrange">
      <label>Sort by <select aria-label="Sort boards" value={props.sort}
        onKeyDown={(event) => event.stopPropagation()}
        onChange={(event) => props.setSort(event.target.value as BoardSort)}>
        {Object.entries(BOARD_SORTS).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
      </select></label>
      <button type="button" aria-pressed={!!picked} onClick={() => props.setPicked(picked ? undefined : new Set())}>
        <IconListCheck size={15} aria-hidden /> {picked ? "Done" : "Select"}
      </button>
    </div>

    <ul ref={list} className="boards-list" aria-label="Boards" onScroll={(event) => { props.scroll.current = event.currentTarget.scrollTop; }}>
      <DndContext sensors={sensors} modifiers={[({ transform }) => ({ ...transform, x: 0 })]}
        onDragStart={cancelPending}
        onDragEnd={({ active, over }) => { if (over) moveTo(String(active.id), filtered.findIndex((board) => board.id === over.id)); }}>
      <SortableContext items={filtered.map((board) => board.id)} strategy={verticalListSortingStrategy}>
      {filtered.map((board) => <Row key={board.id} id={board.id} active={board.id === activeId}
        fixed={!!picked || renaming === board.id} step={(offset) => step(board.id, offset)}>
        {renaming === board.id
          ? <div className="boards-open">
              <Thumbnail board={board} />
              <span className="boards-meta">
                <InlineName label="Board name" value={board.name} cancel={() => setRenaming(undefined)}
                  commit={(name) => { props.rename(board.id, name); setRenaming(undefined); }} />
                <EditedTime time={board.updatedAt} />
              </span>
            </div>
          : <button type="button" className="boards-open" aria-current={!picked && board.id === activeId ? "page" : undefined}
              role={picked ? "checkbox" : undefined} aria-checked={picked ? picked.has(board.id) : undefined}
              title={picked ? undefined : `${board.name}\nDouble-click the name to rename. Drag to move, or press Alt+↑ or Alt+↓.`}
              onClick={(event) => {
                if (picked) return pick(board.id, event.shiftKey);
                cancelPending();
                const onName = event.detail > 0 && event.target instanceof Element && event.target.closest("strong");
                if (!onName) props.open(board.id);
                else if (event.detail === 1 && board.id !== activeId) {
                  opening.current = { id: board.id, timer: setTimeout(() => openPending(), 250) };
                }
              }}>
              {picked && <span className="boards-tick" data-checked={picked.has(board.id)} aria-hidden>
                {picked.has(board.id) && <IconCheck size={13} stroke={3} />}
              </span>}
              <Thumbnail board={board} />
              <span className="boards-meta">
                <strong onDoubleClick={() => { if (!picked) { cancelPending(); setRenaming(board.id); } }}>
                  {board.pinned && <IconPin size={13} className="boards-pin" aria-label="Pinned" />}
                  <Highlighted text={board.name} terms={terms} />
                </strong>
                <Excerpt board={board} terms={terms} />
                <EditedTime time={board.updatedAt} />
              </span>
            </button>}
        {!picked && <button type="button" className="boards-more" aria-label={`Options for ${board.name}`} aria-haspopup="menu"
          aria-expanded={menu?.board.id === board.id}
          onClick={(event) => setMenu(menu?.board.id === board.id ? undefined : { board, anchor: event.currentTarget })}>
          <IconDots size={16} />
        </button>}
      </Row>)}
      </SortableContext>
      </DndContext>
    </ul>
    {!filtered.length && <p className="boards-empty">
      {boards.length ? "No boards match the current search or collection." : "No boards yet."}
    </p>}

    {picked && <div className="boards-bulk" role="toolbar" aria-label="Selected boards">
      <button type="button" className="boards-bulk-all" onClick={() =>
        props.setPicked(filtered.every((board) => picked.has(board.id)) ? new Set() : new Set(filtered.map((board) => board.id)))}>
        {chosen.length} selected
      </button>
      <button type="button" disabled={!chosen.length} aria-label={allPinned ? "Unpin selected boards" : "Pin selected boards"}
        title={allPinned ? "Unpin" : "Pin"} onClick={() => props.setPinned(chosen.map((board) => board.id), !allPinned)}>
        {allPinned ? <IconPinnedOff size={17} /> : <IconPin size={17} />}
      </button>
      <button type="button" disabled={!chosen.length || !collections.length} aria-haspopup="menu" aria-label="Collections of selected boards"
        title="Collections" onClick={(event) => setBulkMenu(bulkMenu ? undefined : event.currentTarget)}><IconFolder size={17} /></button>
      <button type="button" className="is-danger" disabled={!chosen.length} aria-label="Delete selected boards" title="Delete"
        onClick={() => props.remove(chosen)}><IconTrash size={17} /></button>
    </div>}
    {bulkMenu && <Menu anchor={bulkMenu} close={() => setBulkMenu(undefined)}>
      <div className="boards-menu-label">Collections</div>
      {collections.map((collection) => {
        const member = chosen.length > 0 && chosen.every((board) => board.collectionIds.includes(collection.id));
        return <button type="button" role="menuitemcheckbox" aria-checked={member} key={collection.id}
          onClick={() => props.setMembership(chosen.map((board) => board.id), collection.id, !member)}>
          <span className="boards-menu-check">{member && <IconCheck size={15} />}</span>{collection.name}
        </button>;
      })}
    </Menu>}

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
      <button type="button" role="menuitem" onClick={() => { setMenu(undefined); props.setPinned([menu.board.id], !menu.board.pinned); }}>
        {menu.board.pinned ? <IconPinnedOff size={16} aria-hidden /> : <IconPin size={16} aria-hidden />}
        {menu.board.pinned ? "Unpin" : "Pin to top"}
      </button>
      <button type="button" role="menuitem" disabled={filtered[0]?.id === menu.board.id}
        onClick={() => { setMenu(undefined); step(menu.board.id, -1); }}>
        <IconArrowUp size={16} aria-hidden /> Move up
      </button>
      <button type="button" role="menuitem" disabled={filtered.at(-1)?.id === menu.board.id}
        onClick={() => { setMenu(undefined); step(menu.board.id, 1); }}>
        <IconArrowDown size={16} aria-hidden /> Move down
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
              props.setMembership([menu.board.id], collection.id, !member);
              setMenu({ ...menu, board: { ...menu.board, collectionIds: member
                ? menu.board.collectionIds.filter((id) => id !== collection.id)
                : [...menu.board.collectionIds, collection.id] } });
            }}>
            <span className="boards-menu-check">{member && <IconCheck size={15} />}</span>{collection.name}
          </button>;
        })}
      </>}
      <hr />
      <button type="button" role="menuitem" className="is-danger" onClick={() => { setMenu(undefined); props.remove([menu.board]); }}>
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

function Row({ id, active, fixed, step, children }: {
  id: string; active: boolean; fixed: boolean; step: (offset: number) => void; children: ReactNode;
}) {
  const { setNodeRef, listeners, transform, transition, isDragging } = useSortable({ id, disabled: fixed });
  return <li ref={setNodeRef} className="boards-item" data-active={active} data-dragging={isDragging} {...listeners}
    style={{ transform: transform ? `translateY(${transform.y}px)` : undefined, transition }}
    onKeyDown={(event) => {
      if (fixed || !event.altKey || (event.key !== "ArrowUp" && event.key !== "ArrowDown")) return;
      event.preventDefault();
      event.stopPropagation();
      step(event.key === "ArrowUp" ? -1 : 1);
    }}>
    {!fixed && <IconGripVertical size={14} className="boards-grip" aria-hidden />}
    {children}
  </li>;
}

function Excerpt({ board, terms }: { board: DrawingMetadata; terms: string[] }) {
  const excerpt = terms.length ? searchExcerpt(board.name, board.searchText ?? "", terms) : undefined;
  return excerpt ? <span className="boards-excerpt"><Highlighted text={excerpt} terms={terms} /></span> : null;
}

function Thumbnail({ board }: { board: DrawingMetadata }) {
  return <span className="boards-thumb" aria-hidden>
    {board.thumbnail ? <img src={board.thumbnail} alt="" draggable={false} />
      : <span className="boards-thumb-empty">{board.name.trim().charAt(0).toUpperCase() || "·"}</span>}
  </span>;
}
