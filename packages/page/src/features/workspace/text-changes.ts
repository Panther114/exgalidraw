import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";

/** "=" unchanged, "+" inserted, "-" deleted. */
export type Mark = "=" | "+" | "-";

export interface ChangeState {
  /** Every character, deleted ones included, in display order. */
  value: string;
  /** One mark per UTF-16 code unit of `value`. */
  marks: Mark[];
}

export interface Selection {
  start: number;
  end: number;
  direction?: "forward" | "backward" | "none";
}

/** What the browser reported about an edit before it happened. */
export interface Edit {
  /** The textarea selection the edit replaced. */
  selection?: Selection;
  /** `InputEvent.inputType`. */
  inputType?: string;
}

export interface Tracked {
  state: ChangeState;
  selection: Selection;
}

// Excalidraw discards empty text elements on restore. Keep pending deletions selectable.
export const EMPTY_PENDING = "\u200b";
const KEY = "exgalidrawChanges";
const MARKS: readonly string[] = ["=", "+", "-"];

/** Matches Excalidraw's own text normalization, so stored text and canvas text agree. */
export function normalize(text: string) {
  return text.replace(/\r\n?/g, "\n").replace(/\t/g, "        ");
}

export function plain(text: string): ChangeState {
  return { value: text, marks: new Array<Mark>(text.length).fill("=") };
}

function keep(state: ChangeState, live: (mark: Mark) => boolean) {
  let text = "";
  for (let index = 0; index < state.value.length; index++) {
    if (live(state.marks[index])) text += state.value[index];
  }
  return text;
}

/** The text as it reads with every change applied. */
export const finalText = (state: ChangeState) => keep(state, (mark) => mark !== "-");
/** The text as it read before any change. */
export const originalText = (state: ChangeState) => keep(state, (mark) => mark !== "+");
export const hasPending = (state: ChangeState) => state.marks.some((mark) => mark !== "=");
export const acceptAll = (state: ChangeState) => plain(finalText(state));
export const rejectAll = (state: ChangeState) => plain(originalText(state));

export function sameState(a: ChangeState, b: ChangeState) {
  return a.value === b.value && a.marks.every((mark, index) => mark === b.marks[index]);
}

export function toRuns(marks: Mark[]): [Mark, number][] {
  const runs: [Mark, number][] = [];
  for (const mark of marks) {
    const last = runs.at(-1);
    if (last && last[0] === mark) last[1]++;
    else runs.push([mark, 1]);
  }
  return runs;
}

export function fromRuns(runs: unknown, length: number): Mark[] | undefined {
  if (!Array.isArray(runs)) return;
  const marks: Mark[] = [];
  for (const run of runs) {
    if (!Array.isArray(run) || !MARKS.includes(run[0]) || !Number.isSafeInteger(run[1]) ||
        run[1] <= 0 || run[1] > length - marks.length) return;
    for (let count = 0; count < run[1]; count++) marks.push(run[0]);
  }
  return marks.length === length ? marks : undefined;
}

export const changeMode = (element: ExcalidrawElement) =>
  element.type === "text" && !element.containerId && element.customData?.[KEY]?.enabled === true;

/**
 * The tracked history of a text box. Data that no longer fits the element
 * (edited outside the change view, or damaged) is treated as absent, so the
 * next session starts again from the text on the canvas.
 */
export function getChanges(element: ExcalidrawElement): ChangeState | undefined {
  const stored = element.customData?.[KEY];
  if (element.type !== "text" || !stored || typeof stored.value !== "string") return;
  const marks = fromRuns(stored.runs, stored.value.length);
  if (!marks) return;
  const state = { value: stored.value, marks };
  const text = finalText(state);
  return text === element.originalText || (!text && element.originalText === EMPTY_PENDING) ? state : undefined;
}

export function withChanges(customData: Record<string, unknown> | undefined, state: ChangeState) {
  return { ...customData, [KEY]: { enabled: true, value: state.value, runs: toRuns(state.marks) } };
}

export function withoutChanges(customData: Record<string, unknown> | undefined) {
  const next = { ...customData };
  delete next[KEY];
  return next;
}

interface Region {
  /** Offset in the previous value where the edit starts. */
  start: number;
  /** Number of previous characters the edit replaced. */
  removed: number;
  /** The text the edit put in their place. */
  inserted: string;
}

/**
 * Finds the one span a native edit replaced. The selection reported by
 * `beforeinput` gives it exactly. Without that, a pure insertion or deletion
 * follows from the caret and the length change; only as a last resort does it
 * fall back to the first and last differing characters.
 */
function locate(old: string, raw: string, caret: Selection, selection?: Selection): Region | undefined {
  if (old === raw && (!selection || selection.start === selection.end)) return;
  const fits = (start: number, removed: number, inserted: string) =>
    start >= 0 && start + removed <= old.length &&
    raw.length === start + inserted.length + old.length - start - removed &&
    raw.startsWith(old.slice(0, start)) && raw.endsWith(old.slice(start + removed));
  if (selection && selection.end > selection.start) {
    const removed = selection.end - selection.start;
    const inserted = raw.slice(selection.start, raw.length - (old.length - selection.end));
    if (fits(selection.start, removed, inserted)) return { start: selection.start, removed, inserted };
  }
  const delta = raw.length - old.length;
  if (delta < 0 && fits(caret.start, -delta, "")) return { start: caret.start, removed: -delta, inserted: "" };
  if (delta > 0) {
    const inserted = raw.slice(caret.start - delta, caret.start);
    if (fits(caret.start - delta, 0, inserted)) return { start: caret.start - delta, removed: 0, inserted };
  }
  let prefix = 0;
  while (prefix < old.length && prefix < raw.length && old[prefix] === raw[prefix]) prefix++;
  let suffix = 0;
  while (suffix < old.length - prefix && suffix < raw.length - prefix &&
    old[old.length - 1 - suffix] === raw[raw.length - 1 - suffix]) suffix++;
  return { start: prefix, removed: old.length - prefix - suffix, inserted: raw.slice(prefix, raw.length - suffix) };
}

/**
 * Turns one replaced span into marks: unchanged text keeps its mark, removed
 * text stays visible as a deletion unless it was an insertion of this session
 * (which simply goes away), and new text is an insertion.
 *
 * `extend` is the direction in which a Backspace or Delete over already
 * deleted text reaches for the nearest live character, as Word does; 0 means
 * the edit was not a caret deletion.
 */
function track(previous: ChangeState, region: Region, caret: Selection, extend: -1 | 0 | 1): Tracked {
  const old = previous.value;
  const marks = previous.marks;
  const { start, inserted } = region;
  let from = start;
  let to = start + region.removed;
  const deleted = (index: number) => marks[index] === "-";

  if (extend && to > from && !inserted && marks.slice(from, to).every((mark) => mark === "-")) {
    if (extend > 0) {
      let end = to;
      while (end < old.length && deleted(end)) end++;
      if (end < old.length) to = letters.segment(old).containing(end)!.segment.length + end;
    } else {
      let begin = from;
      while (begin > 0 && deleted(begin - 1)) begin--;
      if (begin > 0) from = letters.segment(old).containing(begin - 1)!.index;
    }
  } else if (!region.removed && inserted && from > 0 && from < old.length && deleted(from - 1) && deleted(from)) {
    // Typing inside struck-through text lands after it, as in Word.
    while (from < old.length && deleted(from)) from++;
    to = from;
  }

  let kept = "";
  for (let index = from; index < to; index++) {
    if (marks[index] !== "+") kept += old[index];
  }
  const value = old.slice(0, from) + kept + inserted + old.slice(to);
  const next: Mark[] = [
    ...marks.slice(0, from), ...new Array<Mark>(kept.length).fill("-"),
    ...new Array<Mark>(inserted.length).fill("+"), ...marks.slice(to),
  ];
  // Kept deletions are put back before the new text, so the caret moves over them.
  const shift = from - start + (caret.start > start || (caret.start === start && extend <= 0) ? kept.length : 0);
  const clamp = (offset: number) => Math.max(0, Math.min(value.length, offset + shift));
  return {
    state: { value, marks: next },
    selection: { start: clamp(caret.start), end: clamp(caret.end), direction: caret.direction },
  };
}

/**
 * Maps a native textarea edit onto tracked changes. `raw` is the whole
 * textarea value after the edit and `caret` its selection; `raw` must already
 * be normalized.
 */
export function reconcile(previous: ChangeState, raw: string, caret: Selection, edit: Edit = {}): Tracked | undefined {
  const region = locate(previous.value, raw, caret, edit.selection);
  if (!region) return;
  const collapsed = !edit.selection || edit.selection.start === edit.selection.end;
  const forward = !!edit.inputType?.endsWith("Forward");
  const extend = collapsed && region.removed > 0 && !region.inserted ? (forward ? 1 : -1) : 0;
  if (region.inserted && region.removed) return replaceRange(previous, region, caret);
  return track(previous, region, caret, extend);
}

export function paste(previous: ChangeState, text: string, selection: Selection): Tracked | undefined {
  const inserted = normalize(text);
  if (!inserted) return;
  const caret = selection.start + inserted.length;
  const region = { start: selection.start, removed: selection.end - selection.start, inserted };
  const end = { start: caret, end: caret };
  return region.removed ? replaceRange(previous, region, end) : track(previous, region, end, 0);
}

const words = new Intl.Segmenter("en", { granularity: "word" });
const letters = new Intl.Segmenter("en", { granularity: "grapheme" });
const tokens = (text: string, by: Intl.Segmenter) => Array.from(by.segment(text), part => part.segment);
type Match = [number, number];

// Align whole words before refining spelling changes. Bound the LCS table to
// 4 MB. For essays, split around a shared word near the middle first.
function matches(a: string[], b: string[]) {
  const pairs: Match[] = [];
  function align(i: number, end: number, j: number, stop: number) {
    while (i < end && j < stop && a[i] === b[j]) pairs.push([i++, j++]);
    let tail = 0;
    while (i < end && j < stop && a[end - 1] === b[stop - 1]) {
      end--;
      stop--;
      tail++;
    }
    const rows = end - i;
    const cols = stop - j;
    if (rows * cols > 1_000_000) {
      const mid = i + Math.floor(rows / 2);
      const target = j + Math.floor(cols / 2);
      // Prefer a distinctive anchor over a common word at the midpoint.
      // An inserted page can move the corresponding paragraph far away.
      const candidates = new Map<string, { count: number; index: number }>();
      for (let k = j; k < stop; k++) {
        const candidate = candidates.get(b[k]);
        if (!candidate) candidates.set(b[k], { count: 1, index: k });
        else {
          candidate.count++;
          if (Math.abs(k - target) < Math.abs(candidate.index - target)) candidate.index = k;
        }
      }
      let anchor: Match | undefined;
      let frequency = Infinity;
      for (let d = 0; d <= rows / 2; d++) {
        const x = mid + (d % 2 ? -(d + 1) / 2 : d / 2);
        const candidate = candidates.get(a[x]);
        if (!candidate || !a[x].trim() || candidate.count >= frequency) continue;
        anchor = [x, candidate.index];
        frequency = candidate.count;
        if (frequency === 1) break;
      }
      if (anchor) {
        const [x, y] = anchor;
        align(i, x, j, y);
        pairs.push(anchor);
        align(x + 1, end, y + 1, stop);
      }
    } else if (rows && cols) {
      const stride = cols + 1;
      const score = new Uint32Array((rows + 1) * stride);
      for (let x = rows - 1; x >= 0; x--) {
        for (let y = cols - 1; y >= 0; y--) {
          const k = x * stride + y;
          score[k] = a[i + x] === b[j + y]
            ? score[k + stride + 1] + a[i + x].length
            : Math.max(score[k + stride], score[k + 1]);
        }
      }
      let x = 0, y = 0;
      while (x < rows && y < cols) {
        const k = x * stride + y;
        if (a[i + x] === b[j + y]) pairs.push([i + x++, j + y++]);
        else if (score[k + stride] >= score[k + 1]) x++;
        else y++;
      }
    }
    for (let k = 0; k < tail; k++) pairs.push([end + k, stop + k]);
  }
  align(0, a.length, 0, b.length);
  return pairs;
}

function compare(original: string, revised: string): ChangeState {
  const result: ChangeState = { value: "", marks: [] };
  function add(text: string, mark: Mark) {
    result.value += text;
    for (let i = 0; i < text.length; i++) result.marks.push(mark);
  }
  function diff(left: string, right: string, by: Intl.Segmenter) {
    const a = tokens(left, by), b = tokens(right, by);
    const pairs = matches(a, b);
    // Shared spaces alone should not interleave two unrelated paragraphs.
    if (by === words && !pairs.some(([x]) => a[x].trim()) && left.trim() && right.trim()) {
      diff(left, right, letters);
      return;
    }
    // Avoid highlighting accidental shared letters in unrelated words.
    if (by === letters && pairs.length * 2 < Math.max(a.length, b.length)) {
      add(left, "-");
      add(right, "+");
      return;
    }
    let i = 0, j = 0;
    pairs.push([a.length, b.length]);
    for (const [x, y] of pairs) {
      if (x > i || y > j) {
        const removed = a.slice(i, x).join("");
        const added = b.slice(j, y).join("");
        if (by === words && removed && added) diff(removed, added, letters);
        else {
          add(removed, "-");
          add(added, "+");
        }
      }
      if (x < a.length) add(a[x], "=");
      i = x + 1;
      j = y + 1;
    }
  }
  diff(original, revised, words);
  return result;
}

// Compare against the original selection, so repeated revisions neither
// duplicate old deletions nor count the user's own insertions as deletions.
function replaceRange(previous: ChangeState, { start, removed, inserted }: Region, caret: Selection): Tracked {
  const end = start + removed;
  const selected = { value: previous.value.slice(start, end), marks: previous.marks.slice(start, end) };
  const replacement = compare(originalText(selected), inserted);
  const shift = replacement.value.length - inserted.length;
  return {
    state: {
      value: previous.value.slice(0, start) + replacement.value + previous.value.slice(end),
      marks: previous.marks.slice(0, start).concat(replacement.marks, previous.marks.slice(end)),
    },
    selection: { ...caret, start: caret.start + shift, end: caret.end + shift },
  };
}
