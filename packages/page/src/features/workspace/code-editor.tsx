import { sceneCoordsToViewportCoords } from "@excalidraw/excalidraw";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { CODE_SURFACES, codeMetrics, codeTokens, languages, tokenColor, type CodeBlock } from "./code-block";

export function CodeProperties({ code, change }: { code: CodeBlock; change: (code: CodeBlock) => void }) {
  return <fieldset className="code-properties">
    <legend>Code</legend>
    <label>Language<select aria-label="Language" value={code.language} onChange={(event) =>
      change({ ...code, language: event.target.value as CodeBlock["language"] })}>
      {Object.entries(languages).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
    </select></label>
    <label>Theme<select aria-label="Theme" value={code.theme} onChange={(event) =>
      change({ ...code, theme: event.target.value as CodeBlock["theme"] })}>
      <option value="light">Light</option><option value="dark">Dark</option>
    </select></label>
    <label><input type="checkbox" checked={code.lineNumbers} onChange={(event) =>
      change({ ...code, lineNumbers: event.target.checked })} /> Line numbers</label>
  </fieldset>;
}

function anchor(api: ExcalidrawImperativeAPI, element: ExcalidrawElement): { x: number; y: number; zoom: number } {
  const state = api.getAppState();
  const point = sceneCoordsToViewportCoords({ sceneX: element.x, sceneY: element.y }, state);
  return { ...point, zoom: state.zoom.value };
}

export function CodeEditor({ api, element, initial, save, close, font }: {
  api: ExcalidrawImperativeAPI;
  element: ExcalidrawElement;
  initial: CodeBlock;
  save: (code: CodeBlock) => void;
  close: () => void;
  font: string;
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
  const surface = CODE_SURFACES[draft.theme];

  useEffect(() => {
    const reposition = () => {
      const next = anchor(api, element);
      setPosition((old) => old.x === next.x && old.y === next.y && old.zoom === next.zoom ? old : next);
    };
    return api.onChange(reposition);
  }, [api, element]);

  const finish = () => {
    if (finished.current) return;
    try {
      if (source !== initial.source) save(draft);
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

  const scale = position.zoom;
  const left = Math.max(0, Math.min(position.x, window.innerWidth - 100));
  const top = Math.max(0, Math.min(position.y, window.innerHeight - 52));

  return <div ref={editor} className="code-inline-editor" data-theme={draft.theme}
    onBlur={(event) => { if (!(event.relatedTarget instanceof Element && event.relatedTarget.closest(".code-properties"))) finish(); }}
    onPointerDown={(event) => event.stopPropagation()}
    onWheel={(event) => event.stopPropagation()}
    style={{
      left, top, width: Math.min(Math.max(layout.width, element.width), (window.innerWidth - left) / scale),
      height: Math.min(Math.max(layout.height, element.height), (window.innerHeight - top) / scale),
      transform: `scale(${scale}) rotate(${element.angle}rad)`,
      fontFamily: font, background: surface.background, borderColor: surface.border,
    }}>
    {draft.lineNumbers && <pre aria-hidden className="code-gutter" style={{ width: layout.gutter, color: surface.gutter }}>
      <span style={{ display: "block", transform: `translateY(-${scroll[1]}px)` }}>
        {source.split("\n").map((_, index) => index + 1).join("\n")}
      </span>
    </pre>}
    <div className="code-content">
      <pre className="code-preview" aria-hidden>
        <span style={{ display: "block", transform: `translate(-${scroll[0]}px, -${scroll[1]}px)` }}>
          {tokens.map((token, index) => <span key={index} style={{ color: tokenColor(token, draft.theme) }}>{token.text}</span>)}
          {"\n "}
        </span>
      </pre>
      <textarea ref={input} autoFocus aria-label="Code source" spellCheck={false}
        autoCapitalize="off" autoCorrect="off" wrap="off" value={source}
        onScroll={(event) => setScroll([event.currentTarget.scrollLeft, event.currentTarget.scrollTop])}
        onChange={(event) => setSource(event.target.value)}
        onKeyDown={(event) => {
          event.stopPropagation();
          if (event.nativeEvent.isComposing) return;
          if (event.key === "Escape" || (event.key === "Enter" && (event.ctrlKey || event.metaKey))) {
            event.preventDefault();
            finish();
          } else if (event.key === "Tab" && !event.shiftKey) {
            event.preventDefault();
            const { selectionStart, selectionEnd } = event.currentTarget;
            setSource(source.slice(0, selectionStart) + "    " + source.slice(selectionEnd));
            requestAnimationFrame(() => input.current?.setSelectionRange(selectionStart + 4, selectionStart + 4));
          }
        }} />
    </div>
    {error && <span className="code-error" role="alert">{error}</span>}
  </div>;
}
