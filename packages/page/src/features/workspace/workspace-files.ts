import { exportToCanvas, exportToSvg, getCommonBounds, loadFromBlob, restoreElements } from "@excalidraw/excalidraw";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { AppState, BinaryFiles, ExcalidrawImperativeAPI, LibraryItems } from "@excalidraw/excalidraw/types";
import { getFontConfig, saveFontConfig, type FontConfig } from "excali-shared";
import { getCode, toPlainText } from "./code-block";
import { orderAttributeLabel } from "../editor/type";
import { readWorkspace, importWorkspace, type Drawing } from "../editor/utils/indexdb";
import { KeyForLibraryItems, getLocalStorage, setLocalStorage } from "../editor/utils/local";
import { downloadBlob, sanitizeFilename } from "../gallery/utils/export-helpers";

export function newCanvas(name = "Untitled canvas", snapshot?: ReturnType<typeof canvasContent>): Drawing {
  return {
    id: crypto.randomUUID(),
    name,
    collectionIds: [],
    thumbnail: "",
    createdAt: Date.now(),
    updatedAt: Date.now(),
    revision: 0,
    ...(snapshot ?? { elements: "[]", appState: "{}", files: "{}", searchText: "" }),
  };
}

/*
 * Serialization cache. Excalidraw bumps `version`/`versionNonce` whenever an
 * element changes (including in-place mutation), so a cached JSON string is
 * reused until either value moves. Binary files are immutable per object.
 * Autosave on large scenes therefore re-serializes only the changed elements.
 */
const elementCache = new WeakMap<object, { version: number; nonce: number; json: string }>();
const fileCache = new WeakMap<object, string>();

function elementJson(element: ExcalidrawElement) {
  const cached = elementCache.get(element);
  if (cached && cached.version === element.version && cached.nonce === element.versionNonce) return cached.json;
  const json = JSON.stringify(element);
  elementCache.set(element, { version: element.version, nonce: element.versionNonce, json });
  return json;
}

function fileJson(file: BinaryFiles[string]) {
  let json = fileCache.get(file);
  if (json === undefined) {
    json = JSON.stringify(file);
    fileCache.set(file, json);
  }
  return json;
}

export function canvasContent(elements: readonly ExcalidrawElement[], state: Partial<AppState>, files: BinaryFiles) {
  const parts: string[] = [];
  const fileParts: string[] = [];
  const seenFiles = new Set<string>();
  const search: string[] = [];
  for (const element of elements) {
    if (element.isDeleted) continue;
    parts.push(elementJson(element));
    if (element.type === "image" && element.fileId && files[element.fileId] && !seenFiles.has(element.fileId)) {
      seenFiles.add(element.fileId);
      fileParts.push(`${JSON.stringify(element.fileId)}:${fileJson(files[element.fileId])}`);
    }
    if (element.type === "text") search.push(element.originalText ?? element.text);
    const code = getCode(element);
    if (code) search.push(code.source);
  }
  const {
    scrollX, scrollY, zoom, viewBackgroundColor, gridSize, gridStep, gridModeEnabled,
    currentItemStrokeColor, currentItemBackgroundColor, currentItemStrokeWidthKey,
    currentItemFontFamily, currentItemFontSize, currentItemStrokeStyle, currentItemRoughness,
  } = state;
  return {
    elements: `[${parts.join(",")}]`,
    appState: JSON.stringify({
      scrollX, scrollY, zoom, viewBackgroundColor, gridSize, gridStep, gridModeEnabled,
      currentItemStrokeColor, currentItemBackgroundColor, currentItemStrokeWidthKey,
      currentItemFontFamily, currentItemFontSize, currentItemStrokeStyle, currentItemRoughness,
    }),
    files: `{${fileParts.join(",")}}`,
    searchText: search.join("\n"),
  };
}

const THUMBNAIL_ELEMENT_LIMIT = 5000;

/** Renders a small WebP preview of the scene for the board list. */
export async function canvasThumbnail(api: ExcalidrawImperativeAPI): Promise<string | undefined> {
  const elements = api.getSceneElements();
  if (!elements.length) return "";
  if (elements.length > THUMBNAIL_ELEMENT_LIMIT) return undefined;
  const canvas = await exportToCanvas({
    elements,
    appState: { ...api.getAppState(), exportBackground: true, exportWithDarkMode: false },
    files: api.getFiles(),
    exportPadding: 16,
    getDimensions: (width: number, height: number) => {
      const scale = Math.min(2 * 96 / width, 2 * 64 / height, 2);
      return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)), scale };
    },
  });
  return canvas.toDataURL("image/webp", .8);
}

export async function importCanvasFile(file: File) {
  const { elements, appState, files } = await loadFromBlob(file, null, null);
  return newCanvas(file.name.replace(/\.(excalidraw|png|svg)$/i, ""),
    canvasContent(elements, { ...appState, scrollX: undefined, scrollY: undefined, zoom: undefined }, files));
}

function scene(api: ExcalidrawImperativeAPI) {
  const appState = api.getAppState();
  return {
    elements: api.getSceneElements(),
    appState: { ...appState, exportBackground: true, exportWithDarkMode: appState.theme === "dark" },
    files: api.getFiles(),
  };
}

export async function exportCanvas(api: ExcalidrawImperativeAPI, name: string, format: "excalidraw" | "png" | "svg" | "pdf") {
  const filename = sanitizeFilename(name) || "drawing";
  const data = scene(api);
  if (format === "excalidraw") {
    const compatible = data.elements.map((element) => {
      const code = getCode(element);
      return code ? toPlainText(element, code.source) : element;
    });
    const plain = canvasContent(compatible, data.appState, data.files);
    const payload = {
      type: "excalidraw", version: 2, source: location.origin,
      elements: JSON.parse(plain.elements), appState: JSON.parse(plain.appState), files: JSON.parse(plain.files),
    };
    downloadBlob(new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" }), `${filename}.excalidraw`);
    return;
  }
  if (!data.elements.length) throw new Error("Add something to the canvas before exporting.");
  if (format === "svg") {
    const svg = await exportToSvg(data);
    downloadBlob(new Blob([svg.outerHTML], { type: "image/svg+xml" }), `${filename}.svg`);
    return;
  }
  const getDimensions = (width: number, height: number) => {
    const scale = Math.min(4, 4096 / Math.max(width, height, 1));
    return { width: Math.max(1, Math.ceil(width * scale)), height: Math.max(1, Math.ceil(height * scale)), scale };
  };
  if (format === "png") {
    const canvas = await exportToCanvas({ ...data, getDimensions });
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve));
    if (!blob) throw new Error("The browser could not encode this canvas.");
    downloadBlob(blob, `${filename}.png`);
    return;
  }
  const frames = data.elements
    .filter((element) => element.type === "frame")
    .sort((a, b) => (a.customData?.[orderAttributeLabel] ?? Infinity) - (b.customData?.[orderAttributeLabel] ?? Infinity));
  const { jsPDF } = await import("jspdf");
  let pdf: InstanceType<typeof jsPDF> | undefined;
  for (const frame of frames.length ? frames : [undefined]) {
    const canvas = await exportToCanvas({
      ...data,
      exportingFrame: frame,
      exportPadding: frame ? 0 : 12,
      getDimensions,
    });
    const [minX, minY, maxX, maxY] = getCommonBounds(frame ? [frame] : data.elements);
    const size = Math.max(maxX - minX, maxY - minY, 1);
    const longest = Math.min(1200, Math.max(240, size));
    const ratio = longest / Math.max(canvas.width, canvas.height);
    const width = Math.max(1, canvas.width * ratio);
    const height = Math.max(1, canvas.height * ratio);
    const orientation = width >= height ? "landscape" : "portrait";
    if (!pdf) pdf = new jsPDF({ orientation, unit: "pt", format: [width, height], compress: true });
    else pdf.addPage([width, height], orientation);
    pdf.addImage(canvas, "PNG", 0, 0, width, height, undefined, "FAST");
  }
  pdf?.save(`${filename}.pdf`);
}

export async function exportBackup() {
  const [{ default: JSZip }, workspace, fonts] = await Promise.all([
    import("jszip"), readWorkspace(), getFontConfig(),
  ]);
  const zip = new JSZip();
  const library = getLocalStorage<LibraryItems>(KeyForLibraryItems, []);
  zip.file("workspace.json", JSON.stringify({ format: "exgalidraw", version: 1, ...workspace, library }));
  if (fonts) {
    for (const slot of ["handwriting", "normal", "code"] as const) {
      const source = fonts[slot];
      if (source?.type === "custom") {
        zip.file(`fonts/${slot}`, source.data);
        zip.file(`fonts/${slot}.json`, JSON.stringify({ family: source.family }));
      }
    }
  }
  downloadBlob(await zip.generateAsync({ type: "blob", compression: "DEFLATE" }), "exgalidraw-workspace.zip");
}

export async function importBackup(file: File) {
  const { default: JSZip } = await import("jszip");
  const zip = await JSZip.loadAsync(await file.arrayBuffer());
  const manifest = await zip.file("workspace.json")?.async("string");
  if (!manifest) {
    const entries = zip.file(/\.(excalidraw|excalidrawlib)$/i);
    if (!entries.length) throw new Error("The ZIP contains no Excalidraw drawings or libraries.");
    return Promise.all(entries.map(async (entry) => {
      const name = entry.name.split("/").at(-1)!;
      return new File([await entry.async("arraybuffer")], name, { type: "application/json" });
    }));
  }
  const data = manifest && JSON.parse(manifest);
  if (data?.format !== "exgalidraw" || data.version !== 1 ||
      !Array.isArray(data.drawings) || !Array.isArray(data.collections) || !Array.isArray(data.library)) {
    throw new Error("This is not a supported Exgalidraw workspace backup.");
  }
  const ids = new Map<string, string>();
  const collections = data.collections.map((collection: { id: string; name: string; createdAt: number }) => {
    const id = crypto.randomUUID();
    ids.set(collection.id, id);
    return { ...collection, id };
  });
  const drawings = data.drawings.map((drawing: Drawing) => {
    if (typeof drawing.name !== "string" || !Array.isArray(drawing.collectionIds)) {
      throw new Error("The backup contains an invalid drawing.");
    }
    const canvas = canvasContent(restoreElements(JSON.parse(drawing.elements), null),
      JSON.parse(drawing.appState), JSON.parse(drawing.files));
    return {
      ...newCanvas(drawing.name, canvas),
      createdAt: typeof drawing.createdAt === "number" ? drawing.createdAt : Date.now(),
      updatedAt: typeof drawing.updatedAt === "number" ? drawing.updatedAt : Date.now(),
      thumbnail: typeof drawing.thumbnail === "string" ? drawing.thumbnail : "",
      collectionIds: drawing.collectionIds.flatMap((id) => ids.get(id) ?? []),
    };
  });
  const fonts: FontConfig = { ...(await getFontConfig() ?? { handwriting: null, normal: null, code: null }) };
  for (const slot of ["handwriting", "normal", "code"] as const) {
    const bytes = await zip.file(`fonts/${slot}`)?.async("uint8array");
    const meta = await zip.file(`fonts/${slot}.json`)?.async("string");
    if (bytes && meta && !fonts[slot]) {
      await new FontFace("Exgalidraw backup font", new Uint8Array(bytes)).load();
      fonts[slot] = { type: "custom", family: JSON.parse(meta).family, data: bytes };
    }
  }
  await importWorkspace(drawings, collections);
  const library = getLocalStorage<LibraryItems>(KeyForLibraryItems, []);
  const known = new Set(library.map((item) => item.id));
  setLocalStorage(KeyForLibraryItems, [...library, ...data.library.filter((item: { id: string }) => !known.has(item.id))]);
  await saveFontConfig(fonts);
  return null;
}
