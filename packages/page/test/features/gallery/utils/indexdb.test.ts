import { beforeEach, describe, expect, it } from "vitest";
import {
  batchSaveFile, clearGalleryData, createCollection, deleteCollection, deleteDrawing, deleteFiles, getCollections,
  getDrawingFullData, getDrawings, getDrawingsFilesOnly, getFiles, saveDrawing, updateCollection, updateDrawing,
  type Drawing,
} from "@/features/editor/utils/indexdb";

// These run against fake-indexeddb, so they check stored results, not call shapes.
const drawing = (id: string, extra: Partial<Drawing> = {}): Drawing => ({
  id, name: `Drawing ${id}`, elements: "[]", appState: "{}", files: "{}", thumbnail: "thumb", collectionIds: [],
  createdAt: 1, updatedAt: 1, ...extra,
});

beforeEach(clearGalleryData);

describe("files", () => {
  it("saves, lists and deletes files", async () => {
    const file = (id: string) => ({ id, content: { id, dataURL: "data:," } as never });
    await batchSaveFile([file("a"), file("b")]);
    expect((await getFiles()).map(({ id }) => id)).toEqual(["a", "b"]);
    await deleteFiles(["a"]);
    expect((await getFiles()).map(({ id }) => id)).toEqual(["b"]);
  });
});

describe("drawings", () => {
  it("lists metadata, newest first, without scene or image data", async () => {
    await saveDrawing(drawing("old", { updatedAt: 1 }));
    await saveDrawing(drawing("new", { updatedAt: 2 }));
    const list = await getDrawings();
    expect(list.map(({ id }) => id)).toEqual(["new", "old"]);
    expect(list[0]).not.toHaveProperty("elements");
    expect(list[0]).not.toHaveProperty("files");
  });

  it("filters by collection", async () => {
    await saveDrawing(drawing("a", { collectionIds: ["c"] }));
    await saveDrawing(drawing("b"));
    expect((await getDrawings("c")).map(({ id }) => id)).toEqual(["a"]);
  });

  it("updates scene and images and stamps the edit time", async () => {
    await saveDrawing(drawing("a"));
    expect(await updateDrawing("a", { name: "Renamed", files: '{"f":1}' })).toBe(true);
    expect((await getDrawings())[0].name).toBe("Renamed");
    expect((await getDrawings())[0].updatedAt).toBeGreaterThan(1);
    expect((await getDrawingFullData("a")).files).toBe('{"f":1}');
  });

  it("reports an update of a missing drawing and does not create it", async () => {
    expect(await updateDrawing("missing", { name: "x" })).toBe(false);
    expect(await getDrawings()).toEqual([]);
  });

  it("deletes a drawing with its images", async () => {
    await saveDrawing(drawing("a"));
    await deleteDrawing("a");
    await expect(getDrawingFullData("a")).rejects.toThrow("Drawing not found");
    expect(await getDrawingsFilesOnly()).toEqual([]);
  });
});

describe("collections", () => {
  it("creates, renames, sorts by creation time and deletes", async () => {
    await createCollection({ id: "2", name: "Second", createdAt: 2 });
    await createCollection({ id: "1", name: "First", createdAt: 1 });
    await updateCollection("2", { name: "Renamed" });
    await updateCollection("missing", { name: "x" });
    expect((await getCollections()).map(({ name }) => name)).toEqual(["First", "Renamed"]);
    await deleteCollection("1");
    expect((await getCollections()).map(({ id }) => id)).toEqual(["2"]);
  });
});
