import { useMemo, useRef, useState, type KeyboardEvent } from "react";
import { codeTokens, languages, tokenColor, type CodeBlock } from "./code-block";

export function CodeEditor({
  initial, save, close, font,
}: { initial: CodeBlock; save: (code: CodeBlock) => Promise<void>; close: () => void; font: string }) {
  const [draft, setDraft] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [scroll, setScroll] = useState([0, 0]);
  const input = useRef<HTMLTextAreaElement>(null);
  const tokens = useMemo(() => codeTokens(draft), [draft]);

  const indent = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== "Tab" || event.shiftKey) return;
    event.preventDefault();
    const { selectionStart, selectionEnd } = event.currentTarget;
    setDraft({ ...draft, source: draft.source.slice(0, selectionStart) + "    " + draft.source.slice(selectionEnd) });
    requestAnimationFrame(() => input.current?.setSelectionRange(selectionStart + 4, selectionStart + 4));
  };

  return (
    <form className="workspace-form code-form" onSubmit={async (event) => {
      event.preventDefault();
      setBusy(true);
      setError("");
      try { await save(draft); close(); }
      catch (failure) { setError(failure instanceof Error ? failure.message : "The code block could not be saved."); }
      finally { setBusy(false); }
    }}>
      <div className="code-options">
        <label>Language<select aria-label="Language" value={draft.language} onChange={(event) =>
          setDraft({ ...draft, language: event.target.value as CodeBlock["language"] })}>
          {Object.entries(languages).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </select></label>
        <label>Theme<select aria-label="Theme" value={draft.theme} onChange={(event) =>
          setDraft({ ...draft, theme: event.target.value as CodeBlock["theme"] })}>
          <option value="light">Light</option><option value="dark">Dark</option>
        </select></label>
        <label className="code-checkbox">
          <input type="checkbox" checked={draft.lineNumbers} onChange={(event) =>
            setDraft({ ...draft, lineNumbers: event.target.checked })} /> Line numbers
        </label>
      </div>
      <div className="code-input" data-theme={draft.theme} style={{ fontFamily: font }}>
        {draft.lineNumbers && <pre aria-hidden className="code-gutter">
          <span style={{ display: "block", transform: `translateY(-${scroll[1]}px)` }}>
            {draft.source.split("\n").map((_, index) => index + 1).join("\n")}
          </span>
        </pre>}
        <div className="code-content">
          <pre className="code-preview" aria-hidden>
            <span style={{ display: "block", transform: `translate(-${scroll[0]}px, -${scroll[1]}px)` }}>
              {tokens.map((token, index) => <span key={index} style={{ color: tokenColor(token, draft.theme) }}>
                {token.text}
              </span>)}{"\n "}
            </span>
          </pre>
          <textarea ref={input} autoFocus aria-label="Code source" spellCheck={false}
            autoCapitalize="off" autoCorrect="off" wrap="off" value={draft.source}
            onScroll={(event) => setScroll([event.currentTarget.scrollLeft, event.currentTarget.scrollTop])}
            onKeyDown={indent}
            onChange={(event) => setDraft({ ...draft, source: event.target.value })} />
        </div>
      </div>
      {error && <p role="alert">{error}</p>}
      <div className="workspace-dialog-actions">
        <button type="button" onClick={close}>Cancel</button>
        <button className="workspace-primary" disabled={busy}>Save code block</button>
      </div>
    </form>
  );
}
