import { useCallback } from "react";
import { getDrawingsFilesOnly, getFiles, deleteFiles } from "../../editor/utils/indexdb";
import { KeyForElements } from "../../editor/utils/local";
import { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";

const LAST_CLEANUP_KEY = "gallery_last_cleanup";
const CLEANUP_INTERVAL = 24 * 60 * 60 * 1000;

export function useFileCleanup(excalidrawAPI: ExcalidrawImperativeAPI | null) {
  const shouldRunCleanup = useCallback(() => {
    const lastCleanup = localStorage.getItem(LAST_CLEANUP_KEY);
    if (!lastCleanup) return true;
    
    const timeSinceLastCleanup = Date.now() - parseInt(lastCleanup, 10);
    return timeSinceLastCleanup >= CLEANUP_INTERVAL;
  }, []);

  const cleanupOrphanedFiles = useCallback(async () => {
    try {
      const drawings = await getDrawingsFilesOnly();
      const allFiles = await getFiles();
      
      const referencedFileIds = new Set<string>();
      
      // Get files from saved drawings
      drawings.forEach((drawing: { id: string; files: string }) => {
        // An unreadable record throws, since its files cannot be told from orphans.
        Object.keys(JSON.parse(drawing.files)).forEach((fileId) => {
          referencedFileIds.add(fileId);
        });
      });

      // The stored canvas of the local editor, which this page may not have open.
      const storedElements: Array<{ fileId?: string | null }> =
        JSON.parse(localStorage.getItem(KeyForElements) ?? "[]");
      storedElements.forEach(({ fileId }) => {
        if (fileId) referencedFileIds.add(fileId);
      });
      
      // Get files from current working canvas
      if (excalidrawAPI) {
        Object.keys(excalidrawAPI.getFiles()).forEach((fileId) => {
          referencedFileIds.add(fileId);
        });
      }
      
      const orphanedFiles = allFiles.filter(
        (file) => !referencedFileIds.has(file.id)
      );
      
      if (orphanedFiles.length > 0) {
        await deleteFiles(orphanedFiles.map((file) => file.id));
        
        console.log(`Cleaned up ${orphanedFiles.length} orphaned files`);
      }
      
      localStorage.setItem(LAST_CLEANUP_KEY, Date.now().toString());
      
      return {
        cleaned: orphanedFiles.length,
        total: allFiles.length,
      };
    } catch (error) {
      console.error("Failed to cleanup orphaned files:", error);
      throw error;
    }
  }, [excalidrawAPI]);

  const runCleanupIfNeeded = useCallback(async () => {
    if (shouldRunCleanup()) {
      return await cleanupOrphanedFiles();
    }
    return null;
  }, [shouldRunCleanup, cleanupOrphanedFiles]);

  return {
    cleanupOrphanedFiles,
    runCleanupIfNeeded,
    shouldRunCleanup,
  };
}
