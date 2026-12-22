import { beforeEach, describe, expect, test, vi } from "vitest";
import { renderHook } from "@testing-library/react";
import { useFileCleanup } from "@/features/gallery/hooks/use-file-cleanup";
import * as indexdb from "@/features/editor/utils/indexdb";

vi.mock("@/features/editor/utils/indexdb", () => ({
  getDrawingsFilesOnly: vi.fn(),
  getFiles: vi.fn(),
  deleteFiles: vi.fn(),
  batchSaveFile: vi.fn(),
}));

describe("useFileCleanup", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    vi.mocked(indexdb.deleteFiles).mockResolvedValue(undefined);
  });

  test("deletes orphaned file ids instead of re-saving kept files", async () => {
    vi.mocked(indexdb.getDrawingsFilesOnly).mockResolvedValue([
      { id: "drawing-1", files: JSON.stringify({ kept: { id: "kept" } }) },
    ]);
    vi.mocked(indexdb.getFiles).mockResolvedValue([
      { id: "kept", content: {} as any },
      { id: "orphan-1", content: {} as any },
      { id: "orphan-2", content: {} as any },
    ]);

    const api = {
      getFiles: vi.fn().mockReturnValue({
        "canvas-file": { id: "canvas-file" },
      }),
    } as any;

    const { result } = renderHook(() => useFileCleanup(api));
    const cleanupResult = await result.current.cleanupOrphanedFiles();

    expect(cleanupResult).toEqual({ cleaned: 2, total: 3 });
    expect(indexdb.deleteFiles).toHaveBeenCalledTimes(1);
    expect(indexdb.deleteFiles).toHaveBeenCalledWith(["orphan-1", "orphan-2"]);
    expect(indexdb.batchSaveFile).not.toHaveBeenCalled();
  });

  test("does not delete files referenced by drawings or the current canvas", async () => {
    vi.mocked(indexdb.getDrawingsFilesOnly).mockResolvedValue([
      { id: "drawing-1", files: JSON.stringify({ kept: { id: "kept" } }) },
    ]);
    vi.mocked(indexdb.getFiles).mockResolvedValue([
      { id: "kept", content: {} as any },
      { id: "canvas-file", content: {} as any },
    ]);

    const api = {
      getFiles: vi.fn().mockReturnValue({
        "canvas-file": { id: "canvas-file" },
      }),
    } as any;

    const { result } = renderHook(() => useFileCleanup(api));
    const cleanupResult = await result.current.cleanupOrphanedFiles();

    expect(cleanupResult).toEqual({ cleaned: 0, total: 2 });
    expect(indexdb.deleteFiles).not.toHaveBeenCalled();
  });

  test("keeps the images of the stored canvas when another editor runs the cleanup", async () => {
    localStorage.setItem("excalidraw", JSON.stringify([{ type: "image", fileId: "unsaved" }, { type: "rectangle" }]));
    vi.mocked(indexdb.getDrawingsFilesOnly).mockResolvedValue([]);
    vi.mocked(indexdb.getFiles).mockResolvedValue([
      { id: "unsaved", content: {} as any },
      { id: "orphan", content: {} as any },
    ]);
    const { result } = renderHook(() => useFileCleanup({ getFiles: () => ({}) } as any));
    await result.current.cleanupOrphanedFiles();
    expect(indexdb.deleteFiles).toHaveBeenCalledWith(["orphan"]);
  });

  test("deletes nothing when a record cannot be read", async () => {
    vi.mocked(indexdb.getFiles).mockResolvedValue([{ id: "file", content: {} as any }]);
    vi.mocked(indexdb.getDrawingsFilesOnly).mockResolvedValue([{ id: "drawing-1", files: "{broken" }]);
    const { result } = renderHook(() => useFileCleanup(null));
    await expect(result.current.cleanupOrphanedFiles()).rejects.toThrow();
    localStorage.setItem("excalidraw", "[broken");
    vi.mocked(indexdb.getDrawingsFilesOnly).mockResolvedValue([]);
    await expect(result.current.cleanupOrphanedFiles()).rejects.toThrow();
    expect(indexdb.deleteFiles).not.toHaveBeenCalled();
  });
});
