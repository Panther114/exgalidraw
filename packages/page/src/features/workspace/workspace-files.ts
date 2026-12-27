import { exportToBlob, exportToCanvas, exportToSvg, getCommonBounds, loadFromBlob, restoreElements } from "@excalidraw/excalidraw";
import type { ExcalidrawElement, NonDeletedExcalidrawElement } from "@excalidraw/excalidraw/element/types";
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

/*
 * Joining large images into one string takes a while and rarely gives a new
 * result, so the previous string is reused while a board shows the same files.
 */
let joinedFiles: { files: BinaryFiles[string][]; ids: string[]; json: string } = { files: [], ids: [], json: "{}" };
function filesJson(ids: string[], files: BinaryFiles) {
  if (ids.length !== joinedFiles.ids.length ||
      !ids.every((id, index) => id === joinedFiles.ids[index] && files[id] === joinedFiles.files[index])) {
    joinedFiles = {
      ids, files: ids.map((id) => files[id]),
      json: `{${ids.map((id) => `${JSON.stringify(id)}:${fileJson(files[id])}`).join(",")}}`,
    };
  }
  return joinedFiles.json;
}

/** The parts of the editor state that are stored with a board. */
const VIEW_KEYS = ["scrollX", "scrollY", "zoom", "viewBackgroundColor", "gridSize", "gridStep", "gridModeEnabled",
  "objectsSnapModeEnabled",
  "zenModeEnabled", "bindingPreference", "isMidpointSnappingEnabled"] as const;
const TOOL_KEYS = ["currentItemStrokeColor", "currentItemBackgroundColor", "currentItemFillStyle",
  "currentItemStrokeWidthKey", "currentItemStrokeStyle", "currentItemStrokeVariability", "currentItemRoughness",
  "currentItemOpacity", "currentItemRoundness", "currentItemArrowType", "currentItemStartArrowhead",
  "currentItemEndArrowhead", "currentItemFontFamily", "currentItemFontSize", "currentItemTextAlign"] as const;
const STORED_KEYS = [...VIEW_KEYS, ...TOOL_KEYS] as const;

const pick = (state: Partial<AppState>, keys: readonly (keyof AppState)[]) =>
  Object.fromEntries(keys.map((key) => [key, state[key]]));
/** Changes whenever a stored part of the editor state does. */
export const viewKey = (state: AppState) => STORED_KEYS
  .map((key) => key === "zoom" ? state.zoom.value : state[key]).join();
/** The state of a new board that continues with the tools of the current one. */
export const inheritedState = (state: AppState) =>
  JSON.stringify(pick(state, [...TOOL_KEYS, "gridModeEnabled", "gridSize", "gridStep", "objectsSnapModeEnabled",
    "zenModeEnabled", "bindingPreference", "isMidpointSnappingEnabled"]));

export function canvasContent(elements: readonly ExcalidrawElement[], state: Partial<AppState>, files: BinaryFiles) {
  const parts: string[] = [];
  const seenFiles = new Set<string>();
  const search: string[] = [];
  for (const element of elements) {
    if (element.isDeleted) continue;
    const code = getCode(element);
    // A code block that has just been inserted or cleared holds nothing yet.
    // Storing it would leave a blank box behind if the window closes now.
    if (code && !code.source.trim()) continue;
    parts.push(elementJson(element));
    if (element.type === "image" && element.fileId && files[element.fileId] && !seenFiles.has(element.fileId)) {
      seenFiles.add(element.fileId);
    }
    if (element.type === "text") search.push(element.originalText ?? element.text);
    if (code) search.push(code.source);
  }
  return {
    elements: `[${parts.join(",")}]`,
    appState: JSON.stringify(pick(state, STORED_KEYS)),
    files: filesJson([...seenFiles], files),
    searchText: search.join("\n"),
  };
}

const THUMBNAIL_ELEMENT_LIMIT = 5000;

export type SceneSnapshot = { elements: readonly NonDeletedExcalidrawElement[]; appState: AppState; files: BinaryFiles };

export function sceneSnapshot(api: ExcalidrawImperativeAPI): SceneSnapshot {
  return { elements: api.getSceneElements(), appState: api.getAppState(), files: api.getFiles() };
}

/** Renders a small WebP preview of the scene for the board list. */
export async function canvasThumbnail({ elements, appState, files }: SceneSnapshot): Promise<string | undefined> {
  if (!elements.length) return "";
  if (elements.length > THUMBNAIL_ELEMENT_LIMIT) return undefined;
  const canvas = await exportToCanvas({
    elements,
    appState: { ...appState, exportBackground: true, exportWithDarkMode: false },
    files,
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

/** Whether a dropped picture carries an Excalidraw scene, in which case it opens as a board. */
export async function hasEmbeddedScene(file: File) {
  if (!/\.(png|svg)$/i.test(file.name) && !/^image\/(png|svg)/.test(file.type)) return false;
  return new TextDecoder("latin1").decode(await file.arrayBuffer()).includes("application/vnd.excalidraw+json");
}

export type ExportFormat = "excalidraw" | "png" | "svg" | "pdf";
export type ExportOptions = {
  dark: boolean;
  background: boolean;
  /** Pixels per canvas unit for PNG and PDF. */
  scale: number;
  /** Export these elements instead of the whole board. */
  selection?: ReadonlySet<string>;
  /** Write code blocks as plain text, for editing in upstream Excalidraw. */
  plainCode: boolean;
  /** Add the drawing itself to PNG and SVG files, so that they can be opened as a board again. */
  embedScene: boolean;
};
export type ExportResult = { blob: Blob; filename: string; /** The scale after size limits. */ scale: number };

// Browsers refuse larger canvases, or return them empty.
const MAX_SIDE = 16_000;
const MAX_AREA = 120_000_000;
export const fitScale = (width: number, height: number, scale: number, side = MAX_SIDE, area = MAX_AREA) =>
  Math.min(scale, side / Math.max(width, height, 1), Math.sqrt(area / Math.max(width * height, 1)));

/** Selected elements, with the contents of selected frames and the labels of selected shapes. */
export function selectedElements(elements: readonly NonDeletedExcalidrawElement[], ids: ReadonlySet<string>) {
  return elements.filter((element) => ids.has(element.id) || (element.frameId && ids.has(element.frameId)) ||
    (element.type === "text" && element.containerId && ids.has(element.containerId)));
}

export async function renderExport(
  { elements: all, appState, files }: SceneSnapshot, name: string, format: ExportFormat, options: ExportOptions,
): Promise<ExportResult> {
  const filename = `${sanitizeFilename(name) || "drawing"}.${format}`;
  const elements = options.selection ? selectedElements(all, options.selection) : all;
  if (format === "excalidraw") {
    const compatible = options.plainCode ? elements.map((element) => {
      const code = getCode(element);
      return code ? toPlainText(element, code.source) : element;
    }) : elements;
    const plain = canvasContent(compatible, appState, files);
    const payload = {
      type: "excalidraw", version: 2, source: location.origin,
      elements: JSON.parse(plain.elements), appState: JSON.parse(plain.appState), files: JSON.parse(plain.files),
    };
    return { blob: new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" }), filename, scale: 1 };
  }
  if (!elements.length) throw new Error("Add something to the canvas before exporting.");
  const data = {
    elements, files,
    appState: { ...appState, exportBackground: options.background, exportWithDarkMode: options.dark,
      exportEmbedScene: options.embedScene && (format === "png" || format === "svg") },
  };
  if (format === "svg") {
    const svg = await exportToSvg(data);
    return { blob: new Blob([svg.outerHTML], { type: "image/svg+xml" }), filename, scale: 1 };
  }
  let used = options.scale;
  const dimensions = (side?: number, area?: number) => (width: number, height: number) => {
    const scale = fitScale(width, height, options.scale, side, area);
    used = Math.min(used, scale);
    return { width: Math.max(1, Math.ceil(width * scale)), height: Math.max(1, Math.ceil(height * scale)), scale };
  };
  if (format === "png") {
    const blob = await exportToBlob({ ...data, mimeType: "image/png", getDimensions: dimensions() })
      .catch((cause: unknown) => { throw new Error("The browser could not encode this image. Choose a lower scale.", { cause }); });
    return { blob, filename, scale: used };
  }
  const frames = elements
    .filter((element) => element.type === "frame")
    .sort((a, b) => (a.customData?.[orderAttributeLabel] ?? Infinity) - (b.customData?.[orderAttributeLabel] ?? Infinity));
  const { jsPDF } = await import("jspdf");
  let pdf: InstanceType<typeof jsPDF> | undefined;
  for (const frame of frames.length ? frames : [undefined]) {
    const canvas = await exportToCanvas({
      ...data,
      exportingFrame: frame,
      exportPadding: frame ? 0 : 12,
      getDimensions: dimensions(8_000, 40_000_000),
    });
    const [minX, minY, maxX, maxY] = getCommonBounds(frame ? [frame] : elements);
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
  return { blob: pdf!.output("blob"), filename, scale: used };
}

const two = (value: number) => String(value).padStart(2, "0");
export const backupName = (date = new Date()) => `exgalidraw-backup-${date.getFullYear()}-${two(date.getMonth() + 1)}-` +
  `${two(date.getDate())}-${two(date.getHours())}${two(date.getMinutes())}${two(date.getSeconds())}.zip`;

export async function createBackup(): Promise<Blob> {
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
  return zip.generateAsync({ type: "blob", compression: "DEFLATE" });
}

export async function exportBackup() {
  downloadBlob(await createBackup(), backupName());
}

/**
 * Restores a workspace backup, or returns the drawings and libraries of any
 * other ZIP. `warnings` lists the parts that could not be restored.
 */
export async function importBackup(file: File): Promise<{ entries: File[] } | { warnings: string[] }> {
  const { default: JSZip } = await import("jszip");
  const zip = await JSZip.loadAsync(await file.arrayBuffer());
  const manifest = await zip.file("workspace.json")?.async("string");
  if (!manifest) {
    const entries = zip.file(/^(?!__MACOSX\/).*\.(excalidraw|excalidrawlib)$/i);
    if (!entries.length) throw new Error("The ZIP contains no Excalidraw drawings or libraries.");
    return { entries: await Promise.all(entries.map(async (entry) => {
      const name = entry.name.split("/").at(-1)!;
      return new File([await entry.async("arraybuffer")], name, { type: "application/json" });
    })) };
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
      ...(drawing.pinned === true ? { pinned: true } : {}),
      ...(typeof drawing.order === "number" ? { order: drawing.order } : {}),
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
  // The boards are restored. A problem with the rest is reported, because
  // failing here would invite a second import that duplicates every board.
  const warnings: string[] = [];
  try {
    const library = getLocalStorage<LibraryItems>(KeyForLibraryItems, []);
    const known = new Set(library.map((item) => item.id));
    setLocalStorage(KeyForLibraryItems, [...library, ...data.library.filter((item: { id: string }) => !known.has(item.id))]);
  } catch { warnings.push("The shape library did not fit in the browser storage."); }
  try { await saveFontConfig(fonts); }
  catch { warnings.push("The custom fonts could not be saved."); }
  return { warnings };
}
