import { describe, expect, test } from "vitest";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import {
  acceptAll, finalText, fromRuns, getChanges, hasPending, originalText, paste, plain,
  reconcile, rejectAll, toRuns, withChanges, withoutChanges, type ChangeState,
} from "@/features/workspace/text-changes";

const caret = (start: number) => ({ start, end: start });
const replace = (state: ChangeState, text: string) => paste(state, text, { start: 0, end: state.value.length })!;

describe("tracked changes", () => {
  test("preserves distant matches when replacing an entire essay", () => {
    const essay = Array.from({ length: 500 }, (_, i) => "Paragraph " + i + " describes the original sample.").join("\n");
    const addition = "New words about the sample. ".repeat(200);
    const revised = essay.replace("Paragraph 0", "Section 0").replace("249 describes", "249 described")
      .replace("Paragraph 94", addition + "Paragraph 94").replace("499 describes", "499 details");
    const { state, selection } = replace(plain(essay), revised);
    expect(finalText(state)).toBe(revised);
    expect(originalText(state)).toBe(essay);
    expect(state.marks.filter(mark => mark !== "=").length).toBeLessThan(addition.length + 50);
    expect(selection.start).toBe(state.value.length);
  });

  test("recomputes only the selected passage against its baseline", () => {
    const first = paste(plain("a cat here"), "cats", { start: 2, end: 5 })!;
    expect(first.state.marks.join("")).toBe("=====+=====");
    expect(first.selection.start).toBe(6);
    const second = replace(first.state, "a dog here").state;
    expect(second.value).toBe("a catdog here");
    expect(rejectAll(second)).toEqual(plain("a cat here"));
    expect(acceptAll(second)).toEqual(plain("a dog here"));
    expect(hasPending(replace(second, "a cat here").state)).toBe(false);
  });

  test("preserves grapheme boundaries and normalizes clipboard whitespace", () => {
    const state = replace(plain("你好世界🙂"), "你好世界🙃").state;
    expect(toRuns(state.marks)).toEqual([["=", 4], ["-", 2], ["+", 2]]);
    expect(paste(state, "\r\n\t", caret(0))!.state.value.startsWith("\n        ")).toBe(true);
  });

  test("backspace skips already deleted text and erases pending insertions", () => {
    const edit = (state: ChangeState) => reconcile(state, state.value.slice(0, -1), caret(state.value.length - 1),
      { selection: caret(state.value.length), inputType: "deleteContentBackward" })!.state;
    const base = plain("🙂ab");
    expect(edit(paste(base, "c", caret(4))!.state)).toEqual(base);
    expect(edit(edit(base)).marks.join("")).toBe("==--");
    expect(finalText(edit(edit(edit(base))))).toBe("");
  });

  test("round-trips compact marks, preserves unrelated metadata and rejects corrupt history", () => {
    const state = replace(plain("abc"), "adc").state;
    const customData = withChanges({ other: 7 }, state);
    const box = { type: "text", originalText: "adc", customData } as unknown as ExcalidrawElement;
    expect(getChanges(box)).toEqual(state);
    expect(getChanges({ ...box, originalText: "stale" } as ExcalidrawElement)).toBeUndefined();
    expect(withoutChanges(customData)).toEqual({ other: 7 });
    expect(fromRuns([["+", 1e10]], 1)).toBeUndefined();
    expect(fromRuns([["?", 1]], 1)).toBeUndefined();
  });
});
