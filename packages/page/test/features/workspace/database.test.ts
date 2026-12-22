import { openDB } from "idb";
import { beforeEach, expect, test, vi } from "vitest";
import type { Drawing } from "@/features/editor/utils/indexdb";

const board = (id: string, extra: Partial<Drawing> = {}): Drawing => ({
  id, name: id, elements: "[]", appState: "{}", files: `{"${id}":1}`, thumbnail: "", collectionIds: [],
  createdAt: 1, updatedAt: 1, revision: 0, searchText: "", ...extra,
});
const load = async () => {
  vi.resetModules();
  return import("@/features/editor/utils/indexdb");
};

beforeEach(async () => {
  await new Promise<void>((resolve, reject) => {
    const request = indexedDB.deleteDatabase("excali");
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
  });
});

test("the v5 upgrade moves images out of scene records without losing any", async () => {
  const old = await openDB("excali", 4, {
    upgrade(db) {
      db.createObjectStore("files", { keyPath: "id" });
      const drawings = db.createObjectStore("drawings", { keyPath: "id" });
      drawings.createIndex("updatedAt", "updatedAt");
      drawings.createIndex("collectionIds", "collectionIds", { multiEntry: true });
      db.createObjectStore("collections", { keyPath: "id" }).createIndex("createdAt", "createdAt");
      db.createObjectStore("rooms", { keyPath: "id" }).createIndex("lastJoined", "lastJoined");
      db.createObjectStore("collab-session", { keyPath: "roomId" });
    },
  });
  await old.put("drawings", board("a"));
  await old.put("drawings", board("b", { collectionIds: ["c"] }));
  old.close();
  const db = await load();
  expect(await db.getCanvas("a")).toEqual(board("a"));
  expect((await db.readWorkspace()).drawings).toEqual([board("a"), board("b", { collectionIds: ["c"] })]);
  const raw = await openDB("excali", 5);
  expect(await raw.get("drawings", "a")).not.toHaveProperty("files");
  raw.close();
});

test("saves skip unchanged images and view-only saves are not edits", async () => {
  const db = await load();
  await db.saveDrawing(board("a"));
  const view = await db.writeCanvas("a", 0, { elements: "[]", appState: '{"scrollX":5}', searchText: "" }, true);
  expect(view).toMatchObject({ revision: 0, updatedAt: 1 });
  const edit = await db.writeCanvas("a", 0, { elements: "[1]", appState: "{}", searchText: "" });
  expect(edit!.revision).toBe(1);
  expect(edit!.updatedAt).toBeGreaterThan(1);
  expect((await db.getCanvas("a"))!.files).toBe('{"a":1}');
  expect(await db.writeCanvas("a", 0, { elements: "[2]", appState: "{}" })).toBeNull();
});

test("organizing boards keeps their edit times, and removing a collection keeps its boards", async () => {
  const db = await load();
  await db.createCollection({ id: "c", name: "C", createdAt: 1 });
  await db.saveDrawing(board("a"));
  await db.saveDrawing(board("b"));
  await db.organizeBoards(["a", "b"], ({ collectionIds }) => ({ collectionIds: [...collectionIds, "c"], pinned: true }));
  expect(await db.getCanvas("a")).toMatchObject({ collectionIds: ["c"], pinned: true, updatedAt: 1 });
  await db.dissolveCollection("c");
  expect(await db.getCollections()).toEqual([]);
  expect(await db.getCanvas("b")).toMatchObject({ collectionIds: [], updatedAt: 1 });
});

test("deleting and replacing boards also removes their images", async () => {
  const db = await load();
  await db.saveDrawing(board("a"));
  await db.saveDrawing(board("b"));
  await db.deleteDrawing("a");
  expect((await db.getDrawingsFilesOnly()).map(({ id }) => id)).toEqual(["b"]);
  expect(await db.updateDrawing("a", { name: "gone" })).toBe(false);
  await db.replaceWorkspace([board("z")], []);
  expect((await db.getDrawingsFilesOnly()).map(({ id }) => id)).toEqual(["z"]);
  expect((await db.getBoardSizes()).get("z")).toBe(4 + '{"z":1}'.length);
});

test("a window with an open connection does not block a newer release", async () => {
  const db = await load();
  await db.saveDrawing(board("a"));
  const outdated = vi.fn();
  window.addEventListener(db.DB_OUTDATED, outdated);
  const newer = await openDB("excali", 6);
  expect(newer.version).toBe(6);
  expect(outdated).toHaveBeenCalledOnce();
  newer.close();
});

test("edits kept while the page closed are applied, or become a copy when the board moved on", async () => {
  const db = await load();
  localStorage.clear();
  for (const drawing of [board("a"), board("b", { revision: 3 }), board("c", { revision: 1, elements: "[7]" })]) await db.saveDrawing(drawing);
  const content = { elements: "[7]", appState: "{}", searchText: "" };
  db.stashCanvas("one", "a", 0, content);
  db.stashCanvas("two", "b", 2, content);
  db.stashCanvas("three", "c", 0, content); // Saved after all.
  db.stashCanvas("four", "deleted", 0, content);
  localStorage.setItem("exgalidraw-unsaved:five", "{broken");
  expect(await db.recoverStashes()).toBe(1);
  expect(await db.getCanvas("a")).toMatchObject({ elements: "[7]", revision: 1, files: '{"a":1}' });
  expect(await db.getCanvas("b")).toMatchObject({ elements: "[]", revision: 3 });
  expect(await db.getCanvas("two")).toMatchObject({ name: "b (recovered)", elements: "[7]", files: '{"b":1}' });
  expect(await db.getDrawings()).toHaveLength(4);
  expect(localStorage.length).toBe(0);
});

test("an edit that cannot be recovered yet neither blocks the start nor disappears", async () => {
  const db = await load();
  localStorage.clear();
  await db.saveDrawing(board("a"));
  db.stashCanvas("one", "a", 0, { elements: "[7]", appState: "{}", searchText: "" });
  vi.spyOn(console, "error").mockImplementation(() => {});
  const put = vi.spyOn(IDBObjectStore.prototype, "put").mockImplementation(() => { throw new DOMException("Full", "QuotaExceededError"); });
  expect(await db.recoverStashes()).toBe(0);
  put.mockRestore();
  expect(localStorage.length).toBe(1);
  await db.recoverStashes();
  expect(await db.getCanvas("a")).toMatchObject({ elements: "[7]" });
});

test("replacing the gallery keeps the images of the local editor's own canvas", async () => {
  const db = await load();
  await db.batchSaveFile([{ id: "image", content: {} as never }]);
  await db.replaceWorkspace([board("new")], []);
  expect(await db.getFiles()).toHaveLength(1);
});
