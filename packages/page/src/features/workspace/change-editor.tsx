import { applyDarkModeFilter, sceneCoordsToViewportCoords } from "@excalidraw/excalidraw";
import type { ExcalidrawTextElement } from "@excalidraw/excalidraw/element/types";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import {
  useCallback, useEffect, useEffectEvent, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type Ref,
} from "react";
import { toast } from "sonner";
import { textFontFamily } from "./text-element";
import {
  finalText, normalize, paste, reconcile, sameState, toRuns, type ChangeState, type Mark, type Selection, type Tracked,
} from "./text-changes";

const HISTORY_LIMIT = 200;
const CLASS: Record<Mark, string> = { "=": "change-equal", "+": "change-insert", "-": "change-delete" };

interface Snapshot {
  state: ChangeState;
  selection: Selection;
}

function anchor(api: ExcalidrawImperativeAPI, element: ExcalidrawTextElement) {
  const state = api.getAppState();
  const point = sceneCoordsToViewportCoords({ sceneX: element.x, sceneY: element.y }, state);
  return { x: point.x, y: point.y, zoom: state.zoom.value };
}

function readSelection(field: HTMLTextAreaElement): Selection {
  return { start: field.selectionStart, end: field.selectionEnd, direction: field.selectionDirection };
}

/**
 * The change view of a text box: every edit is shown as a redline instead of
 * rewriting the text. A transparent textarea holds the same characters as the
 * visible face — deleted ones included — so the caret and the selection line
 * up with what is on screen.
 */
export function ChangeEditor({ api, element, initial, commit, close, canvasTheme, draftRef }: {
  api: ExcalidrawImperativeAPI;
  element: ExcalidrawTextElement;
  initial: ChangeState;
  commit: (state: ChangeState) => void;
  close: () => void;
  canvasTheme: "light" | "dark";
  /** Writes the open draft to the scene. Returns whether there was anything to write. */
  draftRef: Ref<() => boolean>;
}) {
  const [state, setState] = useState(initial);
  const [composing, setComposing] = useState<string>();
  const [position, setPosition] = useState(() => anchor(api, element));
  const faceRef = useRef<HTMLPreElement>(null);
  const editor = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const current = useRef(initial);
  const before = useRef<{ selection: Selection; inputType: string } | undefined>(undefined);
  const inComposition = useRef(false);
  const undo = useRef<Snapshot[]>([]);
  const redo = useRef<Snapshot[]>([]);
  const clickedInside = useRef(false);
  const finished = useRef(false);
  const committed = useRef(initial);
  const page = applyDarkModeFilter(api.getAppState().viewBackgroundColor, canvasTheme === "dark");

  const apply = useCallback((result: Tracked, previous: Selection) => {
    const textarea = field.current;
    if (!textarea) return;
    undo.current.push({ state: current.current, selection: previous });
    if (undo.current.length > HISTORY_LIMIT) undo.current.shift();
    redo.current = [];
    current.current = result.state;
    setState(result.state);
    if (textarea.value !== result.state.value) textarea.value = result.state.value;
    textarea.setSelectionRange(result.selection.start, result.selection.end, result.selection.direction ?? "none");
  }, []);

  const step = useCallback((direction: -1 | 1) => {
    const textarea = field.current;
    if (!textarea) return;
    const source = direction < 0 ? undo.current : redo.current;
    const target = direction < 0 ? redo.current : undo.current;
    const snapshot = source.pop();
    if (!snapshot) return;
    target.push({ state: current.current, selection: readSelection(textarea) });
    current.current = snapshot.state;
    setState(snapshot.state);
    textarea.value = snapshot.state.value;
    textarea.setSelectionRange(snapshot.selection.start, snapshot.selection.end, snapshot.selection.direction ?? "none");
  }, []);

  const track = useCallback((textarea: HTMLTextAreaElement) => {
    const raw = normalize(textarea.value);
    if (raw !== textarea.value) textarea.value = raw;
    const caret = readSelection(textarea);
    const edit = before.current;
    before.current = undefined;
    const result = reconcile(current.current, raw, caret, edit);
    if (result) apply(result, edit?.selection ?? caret);
  }, [apply]);

  useEffect(() => {
    const textarea = field.current;
    if (!textarea) return;
    const onBeforeInput = (event: InputEvent) => {
      if (event.inputType === "historyUndo" || event.inputType === "historyRedo") {
        event.preventDefault();
        step(event.inputType === "historyUndo" ? -1 : 1);
        return;
      }
      // A composition is reconciled as a whole, from the selection it started with.
      if (!inComposition.current) before.current = { selection: readSelection(textarea), inputType: event.inputType };
    };
    const onCopy = (event: ClipboardEvent) => {
      const selection = readSelection(textarea);
      const { start, end } = selection;
      if (!event.clipboardData || start === end) return;
      event.preventDefault();
      event.stopPropagation();
      const { value, marks } = current.current;
      event.clipboardData.setData("text/plain", finalText({ value: value.slice(start, end), marks: marks.slice(start, end) }));
      if (event.type === "cut") {
        const result = reconcile(current.current, value.slice(0, start) + value.slice(end),
          { start, end: start }, { selection, inputType: "deleteByCut" });
        if (result) apply(result, selection);
      }
    };
    const onPaste = (event: ClipboardEvent) => {
      event.preventDefault();
      event.stopPropagation();
      const selection = readSelection(textarea);
      const result = paste(current.current, event.clipboardData?.getData("text/plain") ?? "", selection);
      if (result) apply(result, selection);
    };
    textarea.addEventListener("beforeinput", onBeforeInput);
    textarea.addEventListener("copy", onCopy);
    textarea.addEventListener("cut", onCopy);
    textarea.addEventListener("paste", onPaste);
    return () => {
      textarea.removeEventListener("beforeinput", onBeforeInput);
      textarea.removeEventListener("copy", onCopy);
      textarea.removeEventListener("cut", onCopy);
      textarea.removeEventListener("paste", onPaste);
    };
  }, [apply, step]);

  useEffect(() => {
    const textarea = field.current;
    if (!textarea) return;
    textarea.focus({ preventScroll: true });
    textarea.select();
  }, []);

  useLayoutEffect(() => {
    const reposition = () => {
      const next = anchor(api, element);
      setPosition((old) => old.x === next.x && old.y === next.y && old.zoom === next.zoom ? old : next);
    };
    reposition();
    return api.onChange(reposition);
  }, [api, element]);

  // Follow keyboard edits beyond the viewport by panning the canvas itself.
  // Opening the editor, selecting text and scrolling by hand leave the view alone.
  const followCaret = () => {
    const textarea = field.current;
    const preview = faceRef.current;
    if (!textarea || !preview || textarea.selectionStart !== textarea.selectionEnd) return;
    const { scrollX, scrollY, zoom, offsetLeft, offsetTop, width, height } = api.getAppState();
    const bounds = preview.getBoundingClientRect();
    if (bounds.left >= offsetLeft && bounds.top >= offsetTop &&
        bounds.right <= offsetLeft + width && bounds.bottom <= offsetTop + height) return;
    let offset = textarea.selectionStart;
    const nodes = document.createTreeWalker(preview, NodeFilter.SHOW_TEXT);
    for (let node = nodes.nextNode(); node; node = nodes.nextNode()) {
      const length = node.textContent!.length;
      if (offset > length || (offset === length && node.textContent!.endsWith("\n"))) {
        offset -= length;
        continue;
      }
      const range = document.createRange();
      range.setStart(node, offset);
      range.collapse(true);
      const rect = range.getBoundingClientRect();
      if (!rect.height) return;
      const dx = Math.max(24 + offsetLeft - rect.left, 0) - Math.max(rect.right - offsetLeft - width + 24, 0);
      const dy = Math.max(76 + offsetTop - rect.top, 0) - Math.max(rect.bottom - offsetTop - height + 58, 0);
      if (dx || dy) api.updateScene({ appState: { scrollX: scrollX + dx / zoom.value, scrollY: scrollY + dy / zoom.value } });
      break;
    }
  };

  useImperativeHandle(draftRef, () => () => {
    const draft = current.current;
    // Emptying the box deletes it, which waits until editing ends.
    if (finished.current || !draft.value || sameState(draft, committed.current)) return false;
    try { commit(draft); } catch { return false; /* Reported when editing ends. */ }
    committed.current = draft;
    return true;
  });

  const finish = () => {
    if (finished.current) return;
    try {
      if (!sameState(current.current, committed.current)) commit(current.current);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "The changes could not be saved.");
      return;
    }
    finished.current = true;
    close();
  };
  const finishOutside = useEffectEvent((event: PointerEvent) => {
    if (event.target instanceof Element && !editor.current?.contains(event.target)) finish();
  });
  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => finishOutside(event);
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => document.removeEventListener("pointerdown", onPointerDown, true);
  }, []);

  const text = composing ?? state.value;
  const face = useMemo(() => {
    if (composing !== undefined) return composing;
    let offset = 0;
    return toRuns(state.marks).map(([mark, length], index) => {
      const run = state.value.slice(offset, offset + length);
      offset += length;
      return <span key={index} className={CLASS[mark]}>{run}</span>;
    });
  }, [state, composing]);

  return <div ref={editor} className="change-inline-editor" data-theme={canvasTheme}
    onPointerDown={(event) => event.stopPropagation()}
    onWheel={(event) => {
      // The editor is a sibling of Excalidraw, outside its wheel listener.
      const canvas = editor.current?.closest(".canvas-host")?.querySelector("canvas.interactive");
      canvas?.dispatchEvent(new WheelEvent("wheel", event.nativeEvent));
    }}
    style={{
      fontFamily: textFontFamily(element.fontFamily), textAlign: element.textAlign,
      color: applyDarkModeFilter(element.strokeColor, canvasTheme === "dark"),
      ["--change-page" as string]: page,
      left: position.x, top: position.y,
      transformOrigin: `${element.width / 2}px ${element.height / 2}px`,
      transform: `translate(${(position.zoom - 1) * element.width / 2}px, ${(position.zoom - 1) * element.height / 2}px) rotate(${element.angle}rad) scale(${position.zoom})`,
      fontSize: element.fontSize,
      lineHeight: `${element.fontSize * element.lineHeight}px`,
      minWidth: element.width, minHeight: element.height,
      whiteSpace: element.autoResize ? "pre" : "pre-wrap",
      wordBreak: element.autoResize ? "normal" : "break-word",
      width: element.autoResize ? undefined : element.width,
    }}>
    <pre ref={faceRef} className="change-face" aria-hidden>
      {face}{text.endsWith("\n") ? "\u200b" : ""}
    </pre>
    <textarea ref={field} aria-label="Text with tracked changes" spellCheck={false} defaultValue={initial.value}
      onMouseDown={event => {
        // The first click on a selected box may open the editor. The second
        // click belongs to that gesture, not a word selection in the field.
        if (!clickedInside.current && event.detail === 2) event.preventDefault();
        clickedInside.current = true;
      }}
      onBlur={() => { if (document.hasFocus()) finish(); }}
      onInput={(event) => {
        // A composition rewrites the textarea value on every keystroke; it is
        // reconciled once, when the composition ends.
        if (inComposition.current) {
          setComposing(event.currentTarget.value);
          return;
        }
        track(event.currentTarget);
      }}
      onCompositionStart={(event) => {
        inComposition.current = true;
        before.current = { selection: readSelection(event.currentTarget), inputType: "insertCompositionText" };
      }}
      onCompositionEnd={(event) => {
        inComposition.current = false;
        setComposing(undefined);
        track(event.currentTarget);
      }}
      onKeyUp={followCaret}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.nativeEvent.isComposing) return;
        const command = event.ctrlKey || event.metaKey;
        if (event.key === "Escape" || (event.key === "Enter" && command)) {
          event.preventDefault();
          finish();
          return;
        }
        if (command && !event.altKey && event.key.toLowerCase() === "z") {
          event.preventDefault();
          step(event.shiftKey ? 1 : -1);
          return;
        }
        if (command && !event.altKey && event.key.toLowerCase() === "y") {
          event.preventDefault();
          step(1);
        }
      }} />
  </div>;
}
