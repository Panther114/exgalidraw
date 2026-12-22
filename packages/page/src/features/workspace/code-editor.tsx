import { AnnotationTools } from "./annotation-tools";
import { moveAnnotations, noteFonts, type Annotation } from "./code-annotations";
import { sceneCoordsToViewportCoords } from "@excalidraw/excalidraw";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import {
  memo, useCallback, useEffect, useEffectEvent, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState,
  type KeyboardEvent, type Ref,
} from "react";
import { CodeFind } from "./code-find";
import {
  CODE_FONT_SIZE, CODE_LINE_HEIGHT, CODE_PADDING_X, CODE_PADDING_Y, CODE_GUTTER_GAP, CODE_RADIUS,
  codeMetrics, codeScale, getCode, languages, splitLines, surfaceFor, tokenColor, tokenFontStyle, type CodeBlock, type Token,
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

/** Line comment marker, or the start and end of a block comment. JSON and plain text have no comments. */
const COMMENT: Partial<Record<CodeBlock["language"], string | [string, string]>> = {
  python: "#", r: "#", bash: "#", yaml: "#", ruby: "#", perl: "#", elixir: "#", julia: "#", powershell: "#",
  dockerfile: "#", makefile: "#", ini: "#", graphql: "#",
  javascript: "//", typescript: "//", java: "//", c: "//", cpp: "//", csharp: "//", go: "//", rust: "//",
  kotlin: "//", swift: "//", php: "//", scala: "//", dart: "//", scss: "//",
  sql: "--", lua: "--", haskell: "--", matlab: "%", latex: "%",
  css: ["/*", "*/"], html: ["<!--", "-->"], markdown: ["<!--", "-->"],
};

export function toggleComment(text: string, language: CodeBlock["language"]) {
  const comment = COMMENT[language];
  const lines = text.split("\n");
  const filled = lines.filter((line) => line.trim());
  if (!comment || !filled.length) return;
  const [open, end] = Array.isArray(comment) ? comment : [comment, ""];
  const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
  const pattern = new RegExp(`^(\\s*)${escape(open)} ?(.*?)${end ? ` ?${escape(end)}` : ""}(\\s*)$`);
  const commented = filled.every((line) => pattern.test(line));
  const indent = Math.min(...filled.map((line) => /^\s*/.exec(line)![0].length));
  return lines.map((line) => !line.trim() ? line : commented
    ? line.replace(pattern, "$1$2$3")
    : `${line.slice(0, indent)}${open} ${line.slice(indent)}${end && ` ${end}`}`).join("\n");
}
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
    event.preventDefault();
    const [from, to] = lineBounds(value, start, end);
    const text = toggleComment(value.slice(from, to), language);
    if (text === undefined) return true;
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

export function CodeEditor({ api, element, initial, save, close, discard, font, canvasTheme, draftRef }: {
  api: ExcalidrawImperativeAPI;
  element: ExcalidrawElement;
  initial: CodeBlock;
  save: (code: CodeBlock) => void;
  close: () => void;
  /** Called instead of save when the block is left empty, so blank blocks do not linger. */
  discard: () => void;
  font: string;
  canvasTheme: "light" | "dark";
  /** Writes the open draft to the scene. Returns whether there was anything to write. */
  draftRef: Ref<() => boolean>;
}) {
  const [source, setSource] = useState(initial.source);
  const [error, setError] = useState("");
  const [notes, setNotes] = useState<Annotation[]>(() => initial.annotations ?? []);
  const [range, setRange] = useState<[number, number]>();
  const gutterStart = useRef<number | null>(null);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    void document.fonts.load("8px Excalifont").then(() => setReady(true)).catch(() => {});
  }, []);
  const [position, setPosition] = useState(() => anchor(api, element));
  const input = useRef<HTMLTextAreaElement>(null);
  const editor = useRef<HTMLDivElement>(null);
  const finished = useRef(false);
  const [finding, setFinding] = useState<{ query: string; replacing: boolean }>();
  // Annotations as they were for each version of the text, so that the native undo brings them back.
  const versions = useRef(new Map<string, Annotation[]>());
  const changeNotes = (next: Annotation[]) => {
    versions.current.clear();
    setNotes(next);
  };
  const face = useCallback(() => editor.current?.querySelector(".code-preview > span"), []);
  const draft = useMemo(() => ({ ...initial, source, annotations: notes }), [initial, source, notes]);

  const layout = useMemo(() => codeMetrics(draft, font), [draft, font, ready]);
  const surface = surfaceFor(draft.theme);
  // Mirror Excalidraw's dark-mode treatment of adaptive (SVG) blocks.
  const inverted = draft.theme === "auto" && canvasTheme === "dark";
  useLayoutEffect(() => {
    const reposition = () => {
      const next = anchor(api, element);
      setPosition((old) => old.x === next.x && old.y === next.y && old.zoom === next.zoom ? old : next);
    };
    reposition();
    return api.onChange(reposition);
  }, [api, element]);

  useEffect(() => {
    const textarea = input.current;
    if (!textarea) return;
    textarea.focus({ preventScroll: true });
    textarea.setSelectionRange(textarea.value.length, textarea.value.length);
  }, []);

  const stored = () => {
    const current = api.getSceneElements().find((item) => item.id === element.id);
    return current && getCode(current);
  };
  const differs = (code: CodeBlock | undefined) => !code || source !== code.source ||
    JSON.stringify(notes) !== JSON.stringify(code.annotations ?? []);
  useImperativeHandle(draftRef, () => () => {
    const code = stored();
    if (finished.current || !code || !differs(code)) return false;
    try { save(draft); } catch { return false; /* Reported when editing ends. */ }
    return true;
  });

  const finish = () => {
    if (finished.current) return;
    try {
      if (!source.trim()) discard();
      else if (differs(stored())) save(draft);
      finished.current = true;
      close();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "The code block could not be saved.");
      input.current?.focus();
    }
  };
  const finishOutside = useEffectEvent((event: PointerEvent) => {
    if (event.target instanceof Element && !editor.current?.contains(event.target) &&
        !event.target.closest(".code-properties, .annotation-tools, .code-find")) finish();
  });
  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => finishOutside(event);
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => document.removeEventListener("pointerdown", onPointerDown, true);
  }, []);

  const scale = position.zoom * codeScale(element);
  const shared = textPadding(layout);
  const bounds = new DOMRect(position.x, position.y, Math.min(layout.width, 320) * scale, layout.height * scale);
  const selectLine = (field: HTMLTextAreaElement, offset: number) => {
    const lines = source.split("\n");
    const line = Math.min(lines.length - 1, Math.max(0, Math.floor((offset - shared.paddingTop) / CODE_LINE_HEIGHT)));
    gutterStart.current ??= line;
    const first = Math.min(gutterStart.current, line);
    const last = Math.max(gutterStart.current, line);
    const start = first ? lines.slice(0, first).join("\n").length + 1 : 0;
    const end = lines.slice(0, last + 1).join("\n").length;
    field.setSelectionRange(start, end);
    setRange([start, end]);
  };
  const selectRange = () => {
    const field = input.current!;
    if (document.activeElement !== field) return;
    const { selectionStart: start, selectionEnd: end } = field;
    setRange(start !== end || notes.some(n => n.start <= start && n.end > start) ? [start, end] : undefined);
  };
  const dismiss = () => {
    setRange(undefined);
    input.current?.focus({ preventScroll: true });
  };

  return <><div ref={editor} className="code-inline-editor" data-theme={draft.theme}
    onBlur={(event) => {
      if (event.relatedTarget instanceof Element && !event.relatedTarget.closest(".code-properties, .annotation-tools, .code-find")) finish();
    }}
    onPointerDown={(event) => event.stopPropagation()}
    onWheel={(event) => {
      // The editor is a sibling of Excalidraw, outside its wheel listener.
      const canvas = editor.current?.closest(".canvas-host")?.querySelector("canvas.interactive");
      canvas?.dispatchEvent(new WheelEvent("wheel", event.nativeEvent));
    }}
    style={{
      left: position.x + layout.width * scale / 2, top: position.y + layout.height * scale / 2,
      width: layout.width, height: layout.height,
      transform: `translate(-50%, -50%) rotate(${element.angle}rad) scale(${scale})`,
      filter: inverted ? "invert(93%) hue-rotate(180deg)" : undefined,
      fontFamily: font, fontSize: CODE_FONT_SIZE, lineHeight: `${CODE_LINE_HEIGHT}px`,
      background: surface.background, borderColor: surface.border, borderRadius: CODE_RADIUS,
      ["--code-caret" as string]: surface.caret, ["--code-selection" as string]: surface.selection,
    }}>
    {!range && <span className="code-inline-badge" aria-hidden>
      {languages[draft.language]} · Esc to finish
    </span>}
    <CodeFace code={draft} layout={layout} />
    <textarea ref={input} aria-label="Code source" spellCheck={false}
      autoCapitalize="off" autoCorrect="off" autoComplete="off" wrap="off" value={source} style={shared}
      onSelect={selectRange}
      onPointerUp={selectRange}
      onPointerDown={event => {
        setRange(undefined);
        if (!draft.lineNumbers || event.nativeEvent.offsetX > layout.gutter) return;
        event.preventDefault();
        event.currentTarget.focus({ preventScroll: true });
        event.currentTarget.setPointerCapture(event.pointerId);
        selectLine(event.currentTarget, event.nativeEvent.offsetY);
      }}
      onPointerMove={event => {
        if (gutterStart.current !== null) selectLine(event.currentTarget, event.nativeEvent.offsetY);
      }}
      onLostPointerCapture={() => { gutterStart.current = null; }}
      onScroll={({ currentTarget }) => {
        currentTarget.parentElement!.style.setProperty("--code-x", `${-currentTarget.scrollLeft}px`);
        currentTarget.parentElement!.style.setProperty("--code-y", `${-currentTarget.scrollTop}px`);
      }}
      onChange={(event) => {
        const next = event.currentTarget.value;
        const undone = (event.nativeEvent as InputEvent).inputType?.startsWith("history") && versions.current.get(next);
        if (versions.current.size >= 300) versions.current.delete(versions.current.keys().next().value!);
        versions.current.set(source, notes);
        setNotes(undone || moveAnnotations(notes, source, next));
        setRange(undefined);
        setSource(next);
        setError("");
      }}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.nativeEvent.isComposing) return;
        if (event.key === "Escape" || (event.key === "Enter" && (event.ctrlKey || event.metaKey))) {
          event.preventDefault();
          finish();
          return;
        }
        const key = event.key.toLowerCase();
        if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && (key === "f" || key === "h")) {
          event.preventDefault();
          const selected = source.slice(event.currentTarget.selectionStart, event.currentTarget.selectionEnd);
          setRange(undefined);
          setFinding({ query: selected.includes("\n") ? "" : selected, replacing: key === "h" });
          return;
        }
        handleEditingKey(event, draft.language);
      }} />
    {error && <span className="code-error" role="alert">{error}</span>}
  </div>
    {finding && <CodeFind api={api} source={source} initialQuery={finding.query} replacing={finding.replacing}
      setReplacing={(replacing) => setFinding({ ...finding, replacing })} field={input} face={face}
      replace={(start, end, text) => replaceRange(input.current!, start, end, text)} close={() => setFinding(undefined)} />}
    {range && <AnnotationTools range={range} notes={notes} change={changeNotes} dismiss={dismiss} anchor={bounds} dark={draft.theme === "dark"} />}
  </>;
}

type Layout = ReturnType<typeof codeMetrics>;

function textPadding(layout: Layout) {
  const shift = layout.notes.marks.length ? 3 : 0;
  return { paddingTop: CODE_PADDING_Y - shift, paddingBottom: CODE_PADDING_Y + shift,
    paddingLeft: layout.origin, paddingRight: CODE_PADDING_X };
}

// Typing changes one line at a time. The other lines keep their DOM.
const CodeLine = memo(function CodeLine({ tokens, theme, last }: { tokens: Token[]; theme: CodeBlock["theme"]; last: boolean }) {
  // The browser lays out only the lines near the window, which keeps typing in long code quick.
  return <span style={{ display: "block", height: CODE_LINE_HEIGHT, contentVisibility: "auto" }}>
    {tokens.map((token, index) => <span key={index}
      style={{ color: tokenColor(token, theme), ...tokenFontStyle(token) }}>{token.text}</span>)}
    {!last && "\n"}
  </span>;
}, (old, next) => old.theme === next.theme && old.last === next.last && old.tokens.length === next.tokens.length &&
  old.tokens.every((token, index) => token.text === next.tokens[index].text && token.syntax === next.tokens[index].syntax));

function CodeFace({ code, layout }: { code: CodeBlock; layout: Layout }) {
  const lines = useMemo(() => splitLines(code), [code.source, code.language]);
  const surface = surfaceFor(code.theme);
  const padding = textPadding(layout);
  return <>
    {code.lineNumbers && <pre aria-hidden className="code-gutter"
      style={{ width: layout.gutter, color: surface.gutter, borderColor: surface.divider,
        paddingTop: padding.paddingTop, paddingRight: CODE_GUTTER_GAP * .7 }}>
      <span style={{ display: "block", transform: "translateY(var(--code-y, 0px))" }}>
        {Array.from({ length: code.source.split("\n").length }, (_, index) => index + 1).join("\n")}
      </span>
    </pre>}
    {layout.notes.marks.length > 0 && <svg className="code-marks" aria-hidden width="100%" height="100%">
      {layout.notes.marks.map(({ path, note }, index) => note.mark === "outline"
        ? <path key={index} d={path} fill="none" stroke={note.ink} strokeWidth={note.stroke} strokeLinejoin="round" />
        : <path key={index} d={path} fill={note.ink} opacity={note.opacity / 100} />)}
      {layout.notes.labels.map(({ note, x, y }, index) =>
        <text key={index} x={x + 1} y={y} fill={note.color} dominantBaseline="central"
          fontFamily={noteFonts[note.font]} fontSize={8}>{note.text}</text>)}
    </svg>}
    <pre className="code-preview" aria-hidden style={padding}>
      <span style={{ display: "block", transform: "translate(var(--code-x, 0px), var(--code-y, 0px))" }}>
        {lines.map((tokens, index) => <CodeLine key={index} tokens={tokens} theme={code.theme} last={index === lines.length - 1} />)}
      </span>
    </pre>
  </>;
}

export function CodePreview({ code, font, scale, style, dark }: {
  code: CodeBlock; font: string; scale: number; style: React.CSSProperties; dark: boolean;
}) {
  const layout = codeMetrics(code, font);
  const surface = surfaceFor(code.theme);
  return <div className="code-inline-editor code-resize-preview" aria-hidden style={{
    ...style, width: layout.width, height: layout.height, transform: `${style.transform} scale(${scale})`,
    background: surface.background, borderColor: surface.border, borderRadius: CODE_RADIUS,
    fontFamily: font, fontSize: CODE_FONT_SIZE, lineHeight: `${CODE_LINE_HEIGHT}px`,
    filter: dark && code.theme === "auto" ? "invert(93%) hue-rotate(180deg)" : undefined,
  }}><CodeFace code={code} layout={layout} /></div>;
}


// Excalidraw paints its handles on a separate animation timer. During a pan,
// position the outline in the same viewport update as the underlying image.
export function ScrollingCodeSelection({ api, element }: {
  api: ExcalidrawImperativeAPI; element: ExcalidrawElement;
}) {
  const [position, setPosition] = useState<ReturnType<typeof anchor>>();
  useLayoutEffect(() => {
    let idle: ReturnType<typeof setTimeout>;
    const unsubscribe = api.onScrollChange(() => {
      const state = api.getAppState();
      if (!state.selectedElementIds[element.id] || state.viewModeEnabled || state.isResizing) return;
      setPosition(anchor(api, element));
      clearTimeout(idle);
      idle = setTimeout(() => setPosition(undefined), 120);
    });
    return () => { clearTimeout(idle); unsubscribe(); setPosition(undefined); };
  }, [api, element]);
  if (!position) return null;
  return <div className="code-scroll-selection" aria-hidden style={{
    left: position.x, top: position.y, width: element.width * position.zoom,
    height: element.height * position.zoom, transform: `rotate(${element.angle}rad)`,
  }}>
    <i /><i /><i /><i /><i />
  </div>;
}
