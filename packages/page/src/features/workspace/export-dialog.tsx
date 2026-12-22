import { useMemo, useState } from "react";
import { getCommonBounds } from "@excalidraw/excalidraw";
import { toast } from "sonner";
import { downloadBlob } from "../gallery/utils/export-helpers";
import { getCode } from "./code-block";
import { WorkspaceDialog } from "./dialog";
import {
  fitScale, renderExport, selectedElements, type ExportFormat, type ExportOptions, type SceneSnapshot,
} from "./workspace-files";

const SETTINGS_KEY = "exgalidraw-export";
const FORMATS: { id: ExportFormat; label: string; detail: string }[] = [
  { id: "png", label: "PNG image", detail: "Pixels, for documents and chats" },
  { id: "svg", label: "SVG image", detail: "Vector graphic, sharp at every size" },
  { id: "pdf", label: "Presentation PDF", detail: "One page per frame, or one page for the board" },
  { id: "excalidraw", label: "Excalidraw drawing", detail: "Editable file, opens as a board" },
];
const SCALES = [1, 2, 3, 4];
type Saved = { format: ExportFormat; scale: number; background: boolean; embedScene: boolean; plainCode: boolean };

function savedSettings(): Saved {
  const defaults: Saved = { format: "png", scale: 2, background: true, embedScene: false, plainCode: false };
  try {
    const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? "{}");
    return {
      format: FORMATS.some(({ id }) => id === saved.format) ? saved.format : defaults.format,
      scale: SCALES.includes(saved.scale) ? saved.scale : defaults.scale,
      background: saved.background !== false,
      embedScene: saved.embedScene === true,
      plainCode: saved.plainCode === true,
    };
  } catch { return defaults; }
}

export function ExportDialog({ scene, name, dark: canvasDark, close }: {
  scene: SceneSnapshot; name: string; dark: boolean; close: () => void;
}) {
  const [settings, setSettings] = useState(savedSettings);
  const [dark, setDark] = useState(canvasDark);
  const [onlySelection, setOnlySelection] = useState(false);
  const [busy, setBusy] = useState(false);
  const { format, scale } = settings;
  const change = (next: Partial<Saved>) => {
    const value = { ...settings, ...next };
    setSettings(value);
    try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(value)); } catch { /* Preference only. */ }
  };

  const selection = useMemo(() => {
    const ids = scene.appState.selectedElementIds;
    return new Set(scene.elements.filter((element) => ids[element.id]).map((element) => element.id));
  }, [scene]);
  const elements = useMemo(() => onlySelection ? selectedElements(scene.elements, selection) : scene.elements,
    [scene, onlySelection, selection]);
  const hasCode = useMemo(() => elements.some((element) => getCode(element)), [elements]);
  const size = useMemo(() => {
    if (!elements.length) return;
    const [left, top, right, bottom] = getCommonBounds(elements);
    // Excalidraw adds 10 units of padding on every side.
    const width = right - left + 20;
    const height = bottom - top + 20;
    const used = fitScale(width, height, scale);
    return { width: Math.ceil(width * used), height: Math.ceil(height * used), reduced: used < scale };
  }, [elements, scale]);

  const options: ExportOptions = {
    dark, background: settings.background, scale, embedScene: settings.embedScene, plainCode: settings.plainCode,
    selection: onlySelection ? selection : undefined,
  };
  const work = async (action: () => Promise<void>) => {
    setBusy(true);
    try { await action(); }
    catch (error) { toast.error(error instanceof Error ? error.message : "The export failed."); }
    finally { setBusy(false); }
  };
  const save = () => work(async () => {
    const result = await renderExport(scene, name, format, options);
    downloadBlob(result.blob, result.filename);
    if (result.scale < scale && (format === "png" || format === "pdf")) {
      toast.info(`The board is too large for ${scale}×. It was exported at ${result.scale.toFixed(2)}×.`);
    }
    close();
  });
  const copy = () => work(async () => {
    // Safari and Firefox require the clipboard write to start within the click.
    await navigator.clipboard.write([new ClipboardItem({
      "image/png": renderExport(scene, name, "png", { ...options, embedScene: false }).then((result) => result.blob),
    })]);
    toast.success("Image copied to the clipboard.");
    close();
  });

  return <WorkspaceDialog title="Export board" close={close}>
    <form className="workspace-form export-form" onSubmit={(event) => { event.preventDefault(); void save(); }}>
      <fieldset className="export-formats">
        <legend>Format</legend>
        {FORMATS.map(({ id, label, detail }) => <label key={id} data-active={format === id}>
          <input type="radio" name="export-format" aria-label={label} checked={format === id} onChange={() => change({ format: id })} />
          <span><strong>{label}</strong><small>{detail}</small></span>
        </label>)}
      </fieldset>
      {format !== "excalidraw" && <div className="export-row">
        <span>Theme</span>
        <div className="export-segments" role="group" aria-label="Theme">
          <button type="button" aria-pressed={!dark} onClick={() => setDark(false)}>Light</button>
          <button type="button" aria-pressed={dark} onClick={() => setDark(true)}>Dark</button>
        </div>
      </div>}
      {(format === "png" || format === "pdf") && <div className="export-row">
        <span>Scale</span>
        <div className="export-segments" role="group" aria-label="Scale">
          {SCALES.map((value) => <button type="button" key={value} aria-pressed={scale === value}
            onClick={() => change({ scale: value })}>{value}×</button>)}
        </div>
      </div>}
      {format !== "excalidraw" && <label className="export-check">
        <input type="checkbox" checked={settings.background} onChange={(event) => change({ background: event.target.checked })} />
        Canvas background
      </label>}
      {(format === "png" || format === "svg") && <label className="export-check">
        <input type="checkbox" checked={settings.embedScene} onChange={(event) => change({ embedScene: event.target.checked })} />
        <span>Embed the drawing<small>The image can be opened as an editable board. The file is larger.</small></span>
      </label>}
      {selection.size > 0 && <label className="export-check">
        <input type="checkbox" checked={onlySelection} onChange={(event) => setOnlySelection(event.target.checked)} />
        Selected elements only
      </label>}
      {format === "excalidraw" && hasCode && <label className="export-check">
        <input type="checkbox" checked={settings.plainCode} onChange={(event) => change({ plainCode: event.target.checked })} />
        <span>Convert code blocks to plain text<small>Code blocks otherwise stay editable in Exgalidraw. Other
          Excalidraw editors show them as images.</small></span>
      </label>}
      {format === "png" && size && <p>{size.width} × {size.height} pixels
        {size.reduced ? ". The scale is reduced to the largest image a browser can create." : ""}</p>}
      <div className="workspace-dialog-actions">
        {format === "png" && "ClipboardItem" in window && <button type="button" className="workspace-button" disabled={busy || !elements.length}
          onClick={() => void copy()}>Copy image</button>}
        <button type="submit" className="workspace-button workspace-primary"
          disabled={busy || (!elements.length && format !== "excalidraw")}>{busy ? "Exporting…" : "Download"}</button>
      </div>
    </form>
  </WorkspaceDialog>;
}
