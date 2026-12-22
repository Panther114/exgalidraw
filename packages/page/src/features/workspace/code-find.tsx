import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { IconArrowDown, IconArrowUp, IconChevronDown, IconChevronRight, IconX } from "@tabler/icons-react";

const MATCH_LIMIT = 5000;

export function findMatches(source: string, query: string, matchCase: boolean): [number, number][] {
  if (!query) return [];
  const pattern = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), matchCase ? "g" : "gi");
  const matches: [number, number][] = [];
  for (const match of source.matchAll(pattern)) {
    matches.push([match.index, match.index + match[0].length]);
    if (matches.length === MATCH_LIMIT) break;
  }
  return matches;
}

/** The smallest single edit that replaces all matches, so that one undo reverts it. */
export function replaceMatches(source: string, matches: [number, number][], text: string) {
  const from = matches[0][0];
  const to = matches.at(-1)![1];
  let result = "";
  let offset = from;
  for (const [start, end] of matches) {
    result += source.slice(offset, start) + text;
    offset = end;
  }
  return { from, to, text: result };
}

/** Maps character offsets of the source to positions in the rendered code. */
function textRanges(root: Element, matches: [number, number][]) {
  const nodes: { node: Text; start: number }[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let length = 0;
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    nodes.push({ node, start: length });
    length += node.length;
  }
  let index = 0;
  return matches.flatMap(([start, end]) => {
    if (end > length) return [];
    while (index + 1 < nodes.length && nodes[index + 1].start <= start) index++;
    let last = index;
    while (last + 1 < nodes.length && nodes[last + 1].start < end) last++;
    const range = document.createRange();
    range.setStart(nodes[index].node, start - nodes[index].start);
    range.setEnd(nodes[last].node, end - nodes[last].start);
    return [range];
  });
}

export function CodeFind({ api, source, initialQuery, replacing, setReplacing, field, face, replace, close }: {
  api: ExcalidrawImperativeAPI;
  source: string;
  initialQuery: string;
  replacing: boolean;
  setReplacing: (value: boolean) => void;
  field: RefObject<HTMLTextAreaElement | null>;
  face: () => Element | null | undefined;
  replace: (start: number, end: number, text: string) => void;
  close: () => void;
}) {
  const [query, setQuery] = useState(initialQuery);
  const [replacement, setReplacement] = useState("");
  const [matchCase, setMatchCase] = useState(false);
  const [index, setIndex] = useState(0);
  const search = useRef<HTMLInputElement>(null);
  const matches = useMemo(() => findMatches(source, query, matchCase), [source, query, matchCase]);
  const current = matches.length ? Math.min(index, matches.length - 1) : -1;

  useEffect(() => { search.current?.focus({ preventScroll: true }); search.current?.select(); }, []);
  // Start at the first match after the caret.
  useEffect(() => {
    const caret = field.current?.selectionStart ?? 0;
    const next = findMatches(source, query, matchCase).findIndex(([start]) => start >= caret);
    setIndex(Math.max(0, next));
    // Editing the code keeps the current position.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, matchCase]);

  useLayoutEffect(() => {
    const root = face();
    if (!root || typeof Highlight === "undefined") return;
    const ranges = textRanges(root, matches);
    CSS.highlights.set("code-find", new Highlight(...ranges.filter((_, item) => item !== current)));
    if (ranges[current]) CSS.highlights.set("code-find-current", new Highlight(ranges[current]));
    return () => { CSS.highlights.delete("code-find"); CSS.highlights.delete("code-find-current"); };
  }, [matches, current, face]);

  // Pan the canvas when the current match is outside the view.
  useEffect(() => {
    const root = face();
    const [range] = root && current >= 0 ? textRanges(root, [matches[current]]) : [];
    if (!range) return;
    const rect = range.getBoundingClientRect();
    const { scrollX, scrollY, zoom, offsetLeft, offsetTop, width, height } = api.getAppState();
    const shift = (start: number, end: number, from: number, to: number) => start < from || end > to ? (from + to - start - end) / 2 : 0;
    const dx = shift(rect.left, rect.right, offsetLeft + 24, offsetLeft + width - 24);
    const dy = shift(rect.top, rect.bottom, offsetTop + 130, offsetTop + height - 70);
    if (dx || dy) api.updateScene({ appState: { scrollX: scrollX + dx / zoom.value, scrollY: scrollY + dy / zoom.value } });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current, query, matchCase]);

  const step = (offset: number) => { if (matches.length) setIndex((current + offset + matches.length) % matches.length); };
  const leave = () => {
    const match = matches[current];
    close();
    field.current?.focus({ preventScroll: true });
    if (match) field.current?.setSelectionRange(...match);
  };
  const write = (start: number, end: number, text: string, focus: HTMLElement) => {
    replace(start, end, text);
    focus.focus({ preventScroll: true });
  };
  const replaceCurrent = (focus: HTMLElement) => {
    if (current >= 0) write(...matches[current], replacement, focus);
  };
  const replaceAll = (focus: HTMLElement) => {
    if (!matches.length) return;
    const edit = replaceMatches(source, matches, replacement);
    write(edit.from, edit.to, edit.text, focus);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    event.stopPropagation();
    if (event.nativeEvent.isComposing) return;
    const command = event.ctrlKey || event.metaKey;
    if (event.key === "Escape") { event.preventDefault(); leave(); }
    else if (command && event.key.toLowerCase() === "f") { event.preventDefault(); search.current?.select(); }
    else if (command && event.key.toLowerCase() === "h") { event.preventDefault(); setReplacing(!replacing); }
  };

  return <div className="code-find" role="search" aria-label="Find in code" onKeyDown={onKeyDown}
    onPointerDown={(event) => event.stopPropagation()}>
    <button type="button" className="code-find-toggle" aria-expanded={replacing} aria-label="Replace options"
      title="Replace (Ctrl+H)" onClick={() => setReplacing(!replacing)}>
      {replacing ? <IconChevronDown size={16} /> : <IconChevronRight size={16} />}
    </button>
    <div className="code-find-rows">
      <div className="code-find-row">
        <input ref={search} aria-label="Find" placeholder="Find" value={query} spellCheck={false}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
            event.preventDefault();
            step(event.shiftKey ? -1 : 1);
          }} />
        <button type="button" aria-label="Match case" title="Match case" aria-pressed={matchCase}
          onClick={() => setMatchCase(!matchCase)}>Aa</button>
        <span className="code-find-count" role="status">
          {query ? matches.length ? `${current + 1} of ${matches.length}${matches.length === MATCH_LIMIT ? "+" : ""}` : "No results" : ""}
        </span>
        <button type="button" aria-label="Previous match" title="Previous match (Shift+Enter)" disabled={!matches.length}
          onClick={() => step(-1)}><IconArrowUp size={15} /></button>
        <button type="button" aria-label="Next match" title="Next match (Enter)" disabled={!matches.length}
          onClick={() => step(1)}><IconArrowDown size={15} /></button>
        <button type="button" aria-label="Close find" title="Close (Esc)" onClick={leave}><IconX size={15} /></button>
      </div>
      {replacing && <div className="code-find-row">
        <input aria-label="Replace with" placeholder="Replace with" value={replacement} spellCheck={false}
          onChange={(event) => setReplacement(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
            event.preventDefault();
            replaceCurrent(event.currentTarget);
          }} />
        <button type="button" disabled={!matches.length} onClick={(event) => replaceCurrent(event.currentTarget)}>Replace</button>
        <button type="button" disabled={!matches.length} onClick={(event) => replaceAll(event.currentTarget)}>Replace all</button>
      </div>}
    </div>
  </div>;
}
