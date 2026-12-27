import { describe, expect, test } from "vitest";
import type { ExcalidrawArrowElement, ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { DrawingMetadata } from "@/features/editor/utils/indexdb";
import { getLocalStorage } from "@/features/editor/utils/local";
import { slideKeyTarget } from "@/features/editor/components/slide-navigation";
import { expiredBackups } from "@/features/workspace/auto-backup";
import { moveInOrder, searchExcerpt, shortTime, sortBoards } from "@/features/workspace/boards-panel";
import { moveAnnotations, newAnnotation } from "@/features/workspace/code-annotations";
import { codeTokens, languages, parseFence, printable, resolveLanguage, type CodeBlock } from "@/features/workspace/code-block";
import { toggleComment } from "@/features/workspace/code-editor";
import { findMatches, replaceMatches } from "@/features/workspace/code-find";
import { formatElapsed } from "@/features/workspace/presenter";
import { covers, followBox } from "@/features/workspace/scene-geometry";
import { formatBytes, isLowSpace } from "@/features/workspace/storage-dialog";
import { backupName, canvasContent, fitScale } from "@/features/workspace/workspace-files";

const box = (extra: object) => ({
  id: "box", type: "rectangle", x: 0, y: 0, width: 100, height: 100, angle: 0, backgroundColor: "transparent", ...extra,
}) as unknown as ExcalidrawElement;

describe("hit testing", () => {
  test("the inside of an unfilled shape is see-through, its outline is not", () => {
    expect(covers(box({}), { x: 50, y: 50 }, 8)).toBe(false);
    expect(covers(box({}), { x: 2, y: 50 }, 8)).toBe(true);
    expect(covers(box({ backgroundColor: "#fff" }), { x: 50, y: 50 }, 8)).toBe(true);
    expect(covers(box({ type: "ellipse", backgroundColor: "#fff" }), { x: 3, y: 3 }, 1)).toBe(false);
    expect(covers(box({ type: "image" }), { x: 50, y: 50 }, 8)).toBe(true);
  });
  test("lines are hit along their segments, including negative points", () => {
    const line = box({ type: "line", x: 100, y: 100, points: [[0, 0], [-100, -100]] });
    expect(covers(line, { x: 50, y: 50 }, 5)).toBe(true);
    expect(covers(line, { x: 50, y: 90 }, 5)).toBe(false);
    expect(covers(line, { x: 150, y: 150 }, 5)).toBe(false);
  });
  test("rotation is taken into account", () => {
    const image = box({ type: "image", width: 200, height: 20, angle: Math.PI / 2 });
    expect(covers(image, { x: 100, y: 100 }, 0)).toBe(true);
    expect(covers(image, { x: 180, y: 10 }, 0)).toBe(false);
  });
});

describe("bound arrows", () => {
  const arrow = {
    id: "arrow", type: "arrow", x: 300, y: 50, width: 195, height: 0, angle: 0, elbowed: false,
    points: [[0, 0], [-195, 0]], startBinding: null, endBinding: { elementId: "box" },
  } as unknown as ExcalidrawArrowElement;
  test("the attached end keeps its gap when the box grows", () => {
    const grown = followBox(arrow, box({}), box({ width: 200 }));
    // The tip was 5 beside the right edge at 100 and stays 5 beside the edge at 200.
    expect(grown.x + grown.points[1][0]).toBeCloseTo(205);
    expect(grown.x).toBe(300);
    expect(grown.width).toBeCloseTo(95);
  });
  test("a moved start keeps the first point at the origin", () => {
    const start = { ...arrow, startBinding: { elementId: "box" }, endBinding: null, x: 105, points: [[0, 0], [100, 0]] } as unknown as ExcalidrawArrowElement;
    const grown = followBox(start, box({}), box({ width: 200, height: 200 }));
    expect(grown.points[0]).toEqual([0, 0]);
    expect(grown.x).toBeCloseTo(205);
    expect(grown.x + grown.points[1][0]).toBeCloseTo(205);
  });
  test("elbow arrows and other boxes are left alone", () => {
    expect(followBox({ ...arrow, elbowed: true } as ExcalidrawArrowElement, box({}), box({ width: 200 }))).toMatchObject({ x: 300 });
    expect(followBox(arrow, box({ id: "other" }), box({ id: "other", width: 200 }))).toBe(arrow);
  });
});

describe("code", () => {
  const code = (source: string, language: CodeBlock["language"] = "python") => ({ source, language, theme: "auto", lineNumbers: true }) as CodeBlock;
  test("tokens reproduce the source exactly in every language", () => {
    const source = 'if (a < b && c > "d\'s") { // <span class="x">&amp;</span>\n\treturn `é 😀`;\n}\n';
    for (const language of Object.keys(languages) as CodeBlock["language"][]) {
      expect(codeTokens(code(source, language)).map(({ text }) => text).join(""), language).toBe(source);
    }
    expect(codeTokens(code("def f(): pass")).find(({ text }) => text === "def")?.syntax).toMatch(/^keyword/);
  });
  test("added languages resolve from their common names", () => {
    expect(resolveLanguage("kt")).toBe("kotlin");
    expect(resolveLanguage("toml")).toBe("ini");
    expect(resolveLanguage("ps1")).toBe("powershell");
    expect(Object.keys(languages).length).toBeGreaterThan(35);
  });
  test("control characters become visible symbols that XML accepts", () => {
    expect(printable("\x1b[31mred\x00\x7f\ud800")).toBe("␛[31mred␀\ufffd\ufffd");
    expect(printable("a\tb\n😀")).toBe("a\tb\n😀");
  });
  test("only complete fences with code are converted", () => {
    expect(parseFence("```js\nlet a\n```")).toEqual({ language: "javascript", source: "let a" });
    expect(parseFence("```")).toBeUndefined();
    expect(parseFence("```py\n\n```")).toBeUndefined();
    expect(parseFence("```py\nx\n```\nand prose")).toBeUndefined();
  });
  test("indenting several lines does not widen an annotation", () => {
    const before = "one\ntwo\nthree\nfour";
    const note = newAnnotation(4, 7);
    const [moved] = moveAnnotations([note], before, before.split("\n").map((line) => `    ${line}`).join("\n"));
    const after = before.split("\n").map((line) => `    ${line}`).join("\n");
    expect(after.slice(moved.start, moved.end)).toBe("two");
    const [back] = moveAnnotations([moved], after, before);
    expect(before.slice(back.start, back.end)).toBe("two");
  });
  test("comments toggle for line and block comment languages", () => {
    expect(toggleComment("a\n  b", "python")).toBe("# a\n#   b");
    expect(toggleComment("# a\n#   b", "python")).toBe("a\n  b");
    expect(toggleComment("  <p>\n  </p>", "html")).toBe("  <!-- <p> -->\n  <!-- </p> -->");
    expect(toggleComment("  <!-- <p> -->\n  <!-- </p> -->", "html")).toBe("  <p>\n  </p>");
    expect(toggleComment("a: b;", "css")).toBe("/* a: b; */");
    expect(toggleComment("{}", "json")).toBeUndefined();
  });
  test("find treats the query literally, and replace all is one edit", () => {
    const source = "a.b A.B axb";
    expect(findMatches(source, "a.b", false)).toEqual([[0, 3], [4, 7]]);
    expect(findMatches(source, "a.b", true)).toEqual([[0, 3]]);
    expect(findMatches(source, "", true)).toEqual([]);
    const edit = replaceMatches(source, findMatches(source, "a.b", false), "$&");
    expect(source.slice(0, edit.from) + edit.text + source.slice(edit.to)).toBe("$& $& axb");
  });
  test("a code block without code is not stored", () => {
    const blank = { id: "c", type: "image", version: 1, versionNonce: 1, customData: { exgalidrawCode: code("  \n") } } as unknown as ExcalidrawElement;
    expect(canvasContent([blank, box({ version: 1 })], {}, {}).elements).toBe(JSON.stringify([box({ version: 1 })]));
  });
});

describe("boards", () => {
  const board = (id: string, extra: Partial<DrawingMetadata>) => ({ id, name: id, createdAt: 0, updatedAt: 0, collectionIds: [], ...extra }) as DrawingMetadata;
  test("pinned boards lead every order", () => {
    const boards = [board("b10", { updatedAt: 3 }), board("b9", { updatedAt: 2, createdAt: 5 }), board("z", { pinned: true })];
    expect(sortBoards(boards, "edited").map(({ id }) => id)).toEqual(["z", "b10", "b9"]);
    expect(sortBoards(boards, "name").map(({ id }) => id)).toEqual(["z", "b9", "b10"]);
    expect(sortBoards(boards, "created").map(({ id }) => id)).toEqual(["z", "b9", "b10"]);
  });
  test("moving a board turns the order on screen into the manual order", () => {
    const boards = [board("a", { updatedAt: 9, pinned: true }), board("b", { updatedAt: 8 }), board("c", { updatedAt: 7 }), board("d", { updatedAt: 6 })];
    const show = (moved: DrawingMetadata[]) => moved.map(({ id, pinned }) => id + (pinned ? "*" : "")).join(" ");
    expect(show(moveInOrder(boards, "edited", "d", { before: "b" }))).toBe("a* d b c");
    expect(show(moveInOrder(boards, "edited", "b", { after: "d" }))).toBe("a* c d b");
    // Pinned boards stay together, so crossing the border changes the pin.
    expect(show(moveInOrder(boards, "edited", "c", { before: "a" }))).toBe("c* a* b d");
    expect(show(moveInOrder(boards, "edited", "a", { after: "c" }))).toBe("b c a d");
    expect(show(moveInOrder(boards, "edited", "c", { after: "a" }))).toBe("a* c b d");
    // The target disappeared in another window.
    expect(show(moveInOrder(boards, "edited", "c", { after: "gone" }))).toBe("a* b c d");
    const saved = moveInOrder(boards, "edited", "d", { before: "b" }).map((item, order) => ({ ...item, order, updatedAt: 0 }));
    expect(show(sortBoards([...saved, board("new", { createdAt: 1 })].reverse(), "manual"))).toBe("a* new d b c");
  });
  test("edit times fit a narrow column", () => {
    const now = Date.UTC(2026, 11, 27, 12);
    expect(shortTime(now - 5_000, now)).toBe("just now");
    expect(shortTime(now + 5_000, now)).toBe("just now");
    expect(shortTime(now - 90 * 60_000, now)).toMatch(/^1\s?hr?\.? ago$/);
    expect(shortTime(now - 9 * 86_400_000, now)).toBe("Dec 18");
  });
  test("excerpts show text around terms that the name does not contain", () => {
    expect(searchExcerpt("Plan", "plan only", ["plan"])).toBeUndefined();
    expect(searchExcerpt("Plan", `${"x".repeat(50)} budget (2026) ${"y".repeat(90)}`, ["(2026)"])).toMatch(/^…x+ budget \(2026\) y+…$/);
  });
});

describe("export, backup and storage", () => {
  test("the scale only shrinks when the image exceeds the canvas limits", () => {
    expect(fitScale(12_100, 40, 1)).toBe(1);
    expect(fitScale(1000, 1000, 4)).toBe(4);
    expect(12_100 * fitScale(12_100, 40, 4)).toBeCloseTo(16_000);
    expect((20_000 * fitScale(20_000, 20_000, 1)) ** 2).toBeLessThanOrEqual(120_000_001);
  });
  test("only surplus backup files are removed", () => {
    const names = [1, 2, 3].map((day) => backupName(new Date(2026, 0, day, 9, 5, 7)));
    expect(names[0]).toBe("exgalidraw-backup-2026-01-01-090507.zip");
    expect(expiredBackups(names, 2)).toEqual([names[0]]);
    expect(expiredBackups(names, 5)).toEqual([]);
    expect(expiredBackups(names, 0)).toEqual([]);
  });
  test("low space is reported by remaining bytes and by share", () => {
    const gb = 1024 ** 3;
    expect(isLowSpace(1 * gb, 100 * gb)).toBe(false);
    expect(isLowSpace(90 * gb, 100 * gb)).toBe(true);
    expect(isLowSpace(.3 * gb, .4 * gb)).toBe(true);
    expect(formatBytes(1536)).toBe("1.5 KB");
  });
  test("damaged stored JSON falls back and is kept aside", () => {
    localStorage.setItem("items", "{broken");
    expect(getLocalStorage("items", ["default"])).toEqual(["default"]);
    expect(localStorage.getItem("items.damaged")).toBe("{broken");
  });
});

describe("presenting", () => {
  test("presenter remotes and keyboards move between slides", () => {
    expect(slideKeyTarget("PageDown", 0, 3)).toBe(1);
    expect(slideKeyTarget(" ", 2, 3)).toBe(2);
    expect(slideKeyTarget("PageUp", 0, 3)).toBe(0);
    expect(slideKeyTarget("End", 0, 3)).toBe(2);
    expect(slideKeyTarget("Home", 2, 3)).toBe(0);
    expect(slideKeyTarget("x", 0, 3)).toBeUndefined();
  });
  test("elapsed time shows hours only when needed", () => {
    expect(formatElapsed(65_000)).toBe("1:05");
    expect(formatElapsed(3_661_000)).toBe("1:01:01");
  });
});
