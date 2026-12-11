import { sceneCoordsToViewportCoords } from "@excalidraw/excalidraw";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { useEffect, useEffectEvent, useMemo, useRef, useState, type KeyboardEvent } from "react";
import {
  CODE_FONT_SIZE, CODE_LINE_HEIGHT, CODE_PADDING_X, CODE_PADDING_Y, CODE_GUTTER_GAP, CODE_RADIUS,
  codeMetrics, codeTokens, languages, surfaceFor, tokenColor, tokenFontStyle, type CodeBlock,
} from "./code-block";

const SunIcon = <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" aria-hidden>
  <circle cx="10" cy="10" r="3.25" /><path d="M10 2.5v1.67M10 15.83v1.67M4.7 4.7l1.18 1.18M14.12 14.12l1.18 1.18M2.5 10h1.67M15.83 10h1.67M4.7 15.3l1.18-1.18M14.12 5.88l1.18-1.18" />
</svg>;
const MoonIcon = <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinejoin="round" aria-hidden>
  <path d="M16.25 11.6A6.67 6.67 0 1 1 8.4 3.75a5.2 5.2 0 0 0 7.85 7.85Z" />
</svg>;
const AutoIcon = <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.25" aria-hidden>
  <circle cx="10" cy="10" r="6.25" /><path d="M10 3.75a6.25 6.25 0 0 1 0 12.5Z" fill="currentColor" />
</svg>;
const THEMES = [
  { value: "auto", label: "Follow canvas theme", icon: AutoIcon },
  { value: "light", label: "Always light", icon: SunIcon },
  { value: "dark", label: "Always dark", icon: MoonIcon },
] as const;
const NumbersIcon = <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" aria-hidden>
  <path d="M3.5 5h1.2v4M3.3 9h2.6M3.4 12.4c.3-.5.8-.7 1.3-.7.7 0 1.2.4 1.2 1 0 .9-2.5 1.8-2.5 2.8H6M9 5.5h7.5M9 10h7.5M9 14.5h7.5" />
</svg>;

export function CodeProperties({ code, change }: { code: CodeBlock; change: (code: CodeBlock) => void }) {
  return <div className="code-properties">
    <fieldset>
      <legend>Code language</legend>
      <select aria-label="Language" value={code.language} onChange={(event) =>
        change({ ...code, language: event.target.value as CodeBlock["language"] })}>
        {Object.entries(languages).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
      </select>
    </fieldset>
    <fieldset>
      <legend>Code style</legend>
      <div className="buttonList">
        {THEMES.map(({ value, label, icon }) => <label key={value} title={label}
          className={code.theme === value ? "active" : ""}>
          <input type="radio" name="exgalidraw-code-theme" aria-label={label}
            checked={code.theme === value} onChange={() => change({ ...code, theme: value })} />
          {icon}
        </label>)}
        <span className="code-properties-separator" aria-hidden />
        <label title="Line numbers" className={code.lineNumbers ? "active" : ""}>
          <input type="checkbox" aria-label="Line numbers" checked={code.lineNumbers}
            onChange={(event) => change({ ...code, lineNumbers: event.target.checked })} />
          {NumbersIcon}
        </label>
      </div>
    </fieldset>
  </div>;
}

const COMMENT_PREFIX: Partial<Record<CodeBlock["language"], string>> = {
  python: "#", r: "#", bash: "#", yaml: "#",
  javascript: "//", typescript: "//", java: "//", c: "//", cpp: "//", csharp: "//", go: "//", rust: "//",
  sql: "--",
};
const INDENT = "    ";
const OPENERS = /[:{[(]\s*$/;

/** Replaces a range through the browser's editing pipeline so Ctrl+Z keeps working. */
function replaceRange(input: HTMLTextAreaElement, start: number, end: number, text: string, select?: [number, number]) {
  input.focus();
  input.setSelectionRange(start, end);
  if (!document.execCommand("insertText", false, text)) {
    input.setRangeText(text, start, end, "end");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  }
  if (select) input.setSelectionRange(...select);
}

function lineBounds(value: string, start: number, end: number) {
  const from = value.lastIndexOf("\n", start - 1) + 1;
  let to = value.indexOf("\n", end > start && value[end - 1] === "\n" ? end - 1 : end);
  if (to < 0) to = value.length;
  return [from, to] as const;
}

function handleEditingKey(event: KeyboardEvent<HTMLTextAreaElement>, language: CodeBlock["language"]) {
  const input = event.currentTarget;
  const { value, selectionStart: start, selectionEnd: end } = input;
  if (event.key === "Enter" && !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey) {
    // Keep the current indentation; indent one level after an opening ":", "{", "[" or "(".
    const lineStart = value.lastIndexOf("\n", start - 1) + 1;
    const before = value.slice(lineStart, start);
    const indent = /^[ \t]*/.exec(before)![0] + (OPENERS.test(before) ? INDENT : "");
    event.preventDefault();
    replaceRange(input, start, end, `\n${indent}`);
    return true;
  }
  if (event.key === "Tab") {
    event.preventDefault();
    const multiline = value.slice(start, end).includes("\n");
    if (!event.shiftKey && !multiline) {
      const column = start - (value.lastIndexOf("\n", start - 1) + 1);
      replaceRange(input, start, end, " ".repeat(4 - column % 4));
      return true;
    }
    const [from, to] = lineBounds(value, start, end);
    const lines = value.slice(from, to).split("\n");
    const changed = lines.map((line) => event.shiftKey ? line.replace(/^( {1,4}|\t)/, "") : INDENT + line);
    const text = changed.join("\n");
    const firstDelta = changed[0].length - lines[0].length;
    replaceRange(input, from, to, text, multiline
      ? [from, from + text.length]
      : [Math.max(from, start + firstDelta), Math.max(from, end + firstDelta)]);
    return true;
  }
  if (event.key === "Backspace" && start === end && start > 0) {
    // Delete a whole indentation step when the caret sits in leading spaces.
    const lineStart = value.lastIndexOf("\n", start - 1) + 1;
    const before = value.slice(lineStart, start);
    if (before.length && /^ +$/.test(before)) {
      event.preventDefault();
      const remove = before.length % 4 || 4;
      replaceRange(input, start - remove, start, "");
      return true;
    }
  }
  if (event.key === "/" && (event.ctrlKey || event.metaKey)) {
    const prefix = COMMENT_PREFIX[language];
    if (!prefix) return false;
    event.preventDefault();
    const [from, to] = lineBounds(value, start, end);
    const lines = value.slice(from, to).split("\n");
    const pattern = new RegExp(`^(\\s*)${prefix.replace(/[/]/g, "\\/")} ?`);
    const commented = lines.filter((line) => line.trim()).every((line) => pattern.test(line));
    const indent = Math.min(...lines.filter((line) => line.trim()).map((line) => /^\s*/.exec(line)![0].length));
    const text = lines.map((line) => !line.trim() ? line : commented
      ? line.replace(pattern, "$1")
      : `${line.slice(0, indent)}${prefix} ${line.slice(indent)}`).join("\n");
    replaceRange(input, from, to, text, [from, from + text.length]);
    return true;
  }
  return false;
}

function anchor(api: ExcalidrawImperativeAPI, element: ExcalidrawElement): { x: number; y: number; zoom: number } {
  const state = api.getAppState();
  const point = sceneCoordsToViewportCoords({ sceneX: element.x, sceneY: element.y }, state);
  return { ...point, zoom: state.zoom.value };
}

export function CodeEditor({ api, element, initial, save, close, discard, font, canvasTheme }: {
  api: ExcalidrawImperativeAPI;
  element: ExcalidrawElement;
  initial: CodeBlock;
  save: (code: CodeBlock) => void;
  close: () => void;
  /** Called instead of save when the block is left empty, so blank blocks do not linger. */
  discard: () => void;
  font: string;
  canvasTheme: "light" | "dark";
}) {
  const [source, setSource] = useState(initial.source);
  const [error, setError] = useState("");
  const [scroll, setScroll] = useState([0, 0]);
  const [position, setPosition] = useState(() => anchor(api, element));
  const input = useRef<HTMLTextAreaElement>(null);
  const editor = useRef<HTMLDivElement>(null);
  const finished = useRef(false);
  const draft = useMemo(() => ({ ...initial, source }), [initial, source]);
  const tokens = useMemo(() => codeTokens(draft), [draft]);
  const layout = useMemo(() => codeMetrics(draft, font), [draft, font]);
  const surface = surfaceFor(draft.theme);
  // Mirror Excalidraw's dark-mode treatment of adaptive (SVG) blocks.
  const inverted = draft.theme === "auto" && canvasTheme === "dark";
  const natural = element.customData?.exgalidrawCodeWidth;
  const blockScale = typeof natural === "number" && natural > 0 ? element.width / natural : 1;

  useEffect(() => {
    const reposition = () => {
      const next = anchor(api, element);
      setPosition((old) => old.x === next.x && old.y === next.y && old.zoom === next.zoom ? old : next);
    };
    return api.onChange(reposition);
  }, [api, element]);

  useEffect(() => {
    const textarea = input.current;
    if (!textarea) return;
    textarea.focus({ preventScroll: true });
    textarea.setSelectionRange(textarea.value.length, textarea.value.length);
  }, []);

  const finish = () => {
    if (finished.current) return;
    try {
      if (!source.trim()) discard();
      else if (source !== initial.source) save(draft);
      finished.current = true;
      close();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "The code block could not be saved.");
      input.current?.focus();
    }
  };
  const finishOutside = useEffectEvent((event: PointerEvent) => {
    if (event.target instanceof Element && !editor.current?.contains(event.target) &&
        !event.target.closest(".code-properties")) finish();
  });
  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => finishOutside(event);
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => document.removeEventListener("pointerdown", onPointerDown, true);
  }, []);

  const scale = position.zoom * blockScale;
  const left = Math.max(0, Math.min(position.x, window.innerWidth - 100));
  const top = Math.max(0, Math.min(position.y, window.innerHeight - 52));
  const lineCount = source.split("\n").length;
  const shared = {
    paddingTop: CODE_PADDING_Y, paddingBottom: CODE_PADDING_Y,
    paddingLeft: layout.origin, paddingRight: CODE_PADDING_X,
  };

  return <div ref={editor} className="code-inline-editor" data-theme={draft.theme}
    onBlur={(event) => {
      if (!(event.relatedTarget instanceof Element && event.relatedTarget.closest(".code-properties"))) finish();
    }}
    onPointerDown={(event) => event.stopPropagation()}
    onWheel={(event) => event.stopPropagation()}
    style={{
      left, top,
      width: Math.min(layout.width, (window.innerWidth - left) / scale),
      height: Math.min(layout.height, (window.innerHeight - top) / scale),
      transform: `scale(${scale})`,
      filter: inverted ? "invert(93%) hue-rotate(180deg)" : undefined,
      fontFamily: font, fontSize: CODE_FONT_SIZE, lineHeight: `${CODE_LINE_HEIGHT}px`,
      background: surface.background, borderColor: surface.border, borderRadius: CODE_RADIUS,
      ["--code-caret" as string]: surface.caret, ["--code-selection" as string]: surface.selection,
    }}>
    <span className="code-inline-badge" aria-hidden>
      {languages[draft.language]} · Esc to finish
    </span>
    {draft.lineNumbers && <pre aria-hidden className="code-gutter"
      style={{ width: layout.gutter, color: surface.gutter, borderColor: surface.divider,
        paddingTop: CODE_PADDING_Y, paddingRight: CODE_GUTTER_GAP * .7 }}>
      <span style={{ display: "block", transform: `translateY(-${scroll[1]}px)` }}>
        {Array.from({ length: lineCount }, (_, index) => index + 1).join("\n")}
      </span>
    </pre>}
    <pre className="code-preview" aria-hidden style={shared}>
      <span style={{ display: "block", transform: `translate(-${scroll[0]}px, -${scroll[1]}px)` }}>
        {tokens.map((token, index) => <span key={index}
          style={{ color: tokenColor(token, draft.theme), ...tokenFontStyle(token) }}>{token.text}</span>)}
        {"\n "}
      </span>
    </pre>
    <textarea ref={input} aria-label="Code source" spellCheck={false}
      autoCapitalize="off" autoCorrect="off" autoComplete="off" wrap="off" value={source} style={shared}
      onScroll={(event) => setScroll([event.currentTarget.scrollLeft, event.currentTarget.scrollTop])}
      onChange={(event) => { setSource(event.target.value); setError(""); }}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.nativeEvent.isComposing) return;
        if (event.key === "Escape" || (event.key === "Enter" && (event.ctrlKey || event.metaKey))) {
          event.preventDefault();
          finish();
          return;
        }
        handleEditingKey(event, draft.language);
      }} />
    {error && <span className="code-error" role="alert">{error}</span>}
  </div>;
}
