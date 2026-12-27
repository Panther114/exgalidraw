import { expect, test, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { extname, resolve } from "node:path";

type Json = Record<string, any>;
const uid = () => Math.random().toString(36).slice(2);

const shape = (extra: Json): Json => ({
  id: uid(), x: 0, y: 0, width: 100, height: 100, angle: 0, strokeColor: "#1e1e1e", backgroundColor: "transparent",
  fillStyle: "solid", strokeWidth: 2, strokeStyle: "solid", roughness: 0, opacity: 100, groupIds: [], frameId: null, index: null,
  roundness: null, seed: 1, version: 1, versionNonce: 1, isDeleted: false, boundElements: null, updated: 1, link: null, locked: false, ...extra,
});
const file = (name: string, elements: Json[]) => ({
  name: `${name}.excalidraw`, mimeType: "application/json",
  buffer: Buffer.from(JSON.stringify({ type: "excalidraw", version: 2, source: "test", elements, appState: {}, files: {} })),
});
const slides = (count: number) => Array.from({ length: count }, (_, index) => {
  const frame = shape({ id: `frame${index}`, type: "frame", name: `Slide ${index + 1}`, x: index * 900, width: 800, height: 450,
    customData: { excali_local_order: index } });
  return [shape({ type: "rectangle", x: index * 900 + 300, y: 150, frameId: frame.id }), frame];
}).flat();

async function start(page: Page) {
  await page.goto("./");
  await page.getByRole("button", { name: "Selection", exact: true }).waitFor();
}
const boardName = (page: Page) => page.locator(".board-title-button");
async function open(page: Page, name: string, elements: Json[]) {
  await page.locator("input[type=file][multiple]").setInputFiles(file(name, elements));
  await expect(boardName(page)).toHaveText(name);
  await page.getByRole("button", { name: "Selection", exact: true }).waitFor();
}
const boards = (page: Page) => page.locator(".boards-item");
const boardsPanel = (page: Page) => page.getByTitle("Boards", { exact: true }).click();

/** Reads the open board from the database, once the autosave has run. */
async function stored(page: Page, name: string): Promise<{ elements: Json[]; appState: Json; revision: number }> {
  return page.evaluate(async (name) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("excali");
      request.onsuccess = () => resolve(request.result);
      request.onerror = reject;
    });
    const all = await new Promise<any[]>((resolve) => {
      const request = db.transaction("drawings").objectStore("drawings").getAll();
      request.onsuccess = () => resolve(request.result);
    });
    db.close();
    const board = all.find((item) => item.name === name);
    return { elements: JSON.parse(board.elements), appState: JSON.parse(board.appState), revision: board.revision };
  }, name);
}
const codeOf = (board: { elements: Json[] }) => board.elements.find((element) => element.customData?.exgalidrawCode)?.customData.exgalidrawCode;
const editor = (page: Page) => page.getByRole("textbox", { name: "Code source" });
async function insertCode(page: Page, source: string) {
  await page.getByTestId("toolbar-code").click();
  await editor(page).fill(source);
}
/** The centre of the only code block, in window coordinates. */
async function blockCentre(page: Page, name = "Untitled canvas") {
  await expect.poll(async () => !!codeOf(await stored(page, name))).toBe(true);
  const { elements, appState } = await stored(page, name);
  const block = elements.find((element) => element.customData?.exgalidrawCode)!;
  const zoom = appState.zoom.value;
  return [(block.x + block.width / 2 + appState.scrollX) * zoom, (block.y + block.height / 2 + appState.scrollY) * zoom] as const;
}
/** A press away from every element, to give the canvas the keyboard. */
const focusCanvas = (page: Page) => page.mouse.click(1000, 640);

test("open editors survive a reload and a board switch", async ({ page }) => {
  page.on("dialog", (dialog) => dialog.accept());
  await start(page);
  await insertCode(page, "draft = 1");
  await page.reload();
  await expect.poll(async () => codeOf(await stored(page, "Untitled canvas"))?.source).toBe("draft = 1");
  await page.getByRole("button", { name: "Selection", exact: true }).waitFor();

  await open(page, "Other", []);
  await insertCode(page, "second = 2");
  await editor(page).press("Escape");
  await page.mouse.dblclick(...await blockCentre(page, "Other"));
  await editor(page).fill("second = 3");
  await page.evaluate(() => window.dispatchEvent(new KeyboardEvent("keydown", { key: "s", ctrlKey: true, bubbles: true, cancelable: true })));
  await expect(page.getByText("Saved in this browser.")).toBeVisible();
  await expect(editor(page)).toHaveValue("second = 3");
  expect(codeOf(await stored(page, "Other")).source).toBe("second = 3");
});

test("tracked text edits are kept when the keyboard switches boards", async ({ page }) => {
  await start(page);
  await open(page, "Text", [shape({ id: "t", type: "text", x: 0, y: 0, width: 160, height: 25, text: "Original", originalText: "Original",
    fontSize: 20, fontFamily: 5, textAlign: "left", verticalAlign: "top", containerId: null, lineHeight: 1.25, autoResize: true })]);
  const canvas = page.viewportSize()!;
  await page.mouse.click(canvas.width / 2 - 50, canvas.height / 2, { button: "right" });
  await page.getByRole("menuitem", { name: "Enable changes" }).click();
  await page.mouse.dblclick(canvas.width / 2 - 50, canvas.height / 2);
  const field = page.getByRole("textbox", { name: "Text with tracked changes" });
  await field.press("End");
  await field.pressSequentially(" edited");
  await page.keyboard.press("Control+Alt+ArrowLeft");
  await expect(boardName(page)).toHaveText("Untitled canvas");
  expect((await stored(page, "Text")).elements[0].originalText).toBe("Original edited");
});

test("a new code block that stays empty leaves nothing behind", async ({ page }) => {
  page.on("dialog", (dialog) => dialog.accept());
  await start(page);
  await page.getByTestId("toolbar-code").click();
  await editor(page).waitFor();
  await page.waitForTimeout(700);
  await page.reload();
  await page.getByRole("button", { name: "Selection", exact: true }).waitFor();
  expect((await stored(page, "Untitled canvas")).elements).toEqual([]);
});

test("a dropped drawing opens as a new board and a plain picture is inserted", async ({ page }) => {
  await start(page);
  await page.getByRole("button", { name: "Rectangle", exact: true }).click();
  await page.mouse.move(400, 300);
  await page.mouse.down();
  await page.mouse.move(500, 380, { steps: 3 });
  await page.mouse.up();
  const drop = (name: string, type: string, content: string) => page.evaluate(async ({ name, type, content }) => {
    const data = new DataTransfer();
    const body = type === "image/png" ? await (await fetch(content)).blob() : content;
    data.items.add(new File([body], name, { type }));
    document.querySelector("canvas.interactive")!.dispatchEvent(new DragEvent("drop", {
      bubbles: true, cancelable: true, clientX: 600, clientY: 400, dataTransfer: data }));
  }, { name, type, content });
  await drop("Dropped.excalidraw", "", file("x", [shape({ type: "ellipse" })]).buffer.toString());
  await expect(boardName(page)).toHaveText("Dropped");
  expect((await stored(page, "Untitled canvas")).elements).toMatchObject([{ type: "rectangle" }]);
  await page.getByRole("button", { name: "Selection", exact: true }).waitFor();
  await drop("dot.png", "image/png", "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==");
  await expect.poll(async () => (await stored(page, "Dropped")).elements.map(({ type }) => type).sort()).toEqual(["ellipse", "image"]);
});

test("a typed fence converts at once, and undoing the conversion lasts", async ({ page }) => {
  await start(page);
  await page.getByRole("button", { name: "Text", exact: true }).click();
  await page.mouse.click(410, 285);
  await page.locator(".excalidraw-wysiwyg").fill("```js\nlet a = 1\n```");
  await page.keyboard.press("Escape");
  await expect.poll(async () => codeOf(await stored(page, "Untitled canvas"))).toMatchObject({ source: "let a = 1", language: "javascript" });
  await page.getByRole("button", { name: "Undo" }).click();
  await expect.poll(async () => (await stored(page, "Untitled canvas")).elements.map(({ type }) => type)).toEqual(["text"]);
  await page.getByRole("button", { name: "Rectangle", exact: true }).click();
  await page.mouse.move(700, 450);
  await page.mouse.down();
  await page.mouse.move(800, 520, { steps: 3 });
  await page.mouse.up();
  await expect.poll(async () => (await stored(page, "Untitled canvas")).elements.map(({ type }) => type)).toEqual(["text", "rectangle"]);
});

test("a name is renamed by double-click without opening the board, and the list keeps its place", async ({ page }) => {
  await start(page);
  await page.locator("input[type=file][multiple]").setInputFiles(Array.from({ length: 25 }, (_, index) => file(`Board ${index + 1}`, [])));
  await expect(boardName(page)).toHaveText("Board 25");
  await boardsPanel(page);
  const list = page.locator(".boards-list");
  await list.evaluate((element) => { element.scrollTop = 500; });
  const target = page.getByRole("button", { name: /^Board 12 ?Edited/ });
  await target.locator("strong").dblclick();
  await expect(page.locator(".boards-inline-name")).toHaveValue("Board 12");
  await page.locator(".boards-inline-name").fill("Renamed");
  await page.keyboard.press("Enter");
  await expect(boardName(page)).toHaveText("Board 25");
  const before = await list.evaluate((element) => element.scrollTop);
  expect(before).toBeGreaterThan(150);
  await page.getByRole("button", { name: /^Renamed/ }).locator("strong").click();
  await expect(boardName(page)).toHaveText("Renamed");
  await expect.poll(() => list.evaluate((element) => element.scrollTop)).toBeCloseTo(before, -1);
});

test("boards are sorted, pinned, selected and searched", async ({ page }) => {
  await start(page);
  await open(page, "Beta", [shape({ type: "text", width: 200, height: 25, text: "quarterly budget", originalText: "quarterly budget",
    fontSize: 20, fontFamily: 5, textAlign: "left", verticalAlign: "top", containerId: null, lineHeight: 1.25, autoResize: true })]);
  await open(page, "Alpha", []);
  await open(page, "Gamma", []);
  await boardsPanel(page);
  const names = () => boards(page).locator("strong").allInnerTexts();
  await page.getByLabel("Sort boards").selectOption("name");
  expect(await names()).toEqual(["Alpha", "Beta", "Gamma", "Untitled canvas"]);
  await page.getByRole("button", { name: "Options for Gamma" }).click();
  await page.keyboard.press("ArrowDown");
  await expect(page.getByRole("menuitem", { name: "Pin to top" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect.poll(names).toEqual(["Gamma", "Alpha", "Beta", "Untitled canvas"]);

  await page.getByRole("textbox", { name: "Search boards" }).fill("budget");
  await expect(boards(page)).toHaveCount(1);
  await expect(page.locator(".boards-excerpt mark")).toHaveText("budget");
  await page.getByRole("button", { name: "Clear search" }).click();

  await page.getByRole("button", { name: "New collection" }).click();
  await page.keyboard.type("Work");
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "All boards" }).click();
  await page.getByRole("button", { name: "Select", exact: true }).click();
  await page.getByRole("checkbox", { name: /Alpha/ }).click();
  await page.getByRole("checkbox", { name: /Untitled/ }).click({ modifiers: ["Shift"] });
  await expect(page.getByRole("button", { name: "3 selected" })).toBeVisible();
  await page.getByRole("button", { name: "Collections of selected boards" }).click();
  await page.getByRole("menuitemcheckbox", { name: "Work" }).click();
  await page.keyboard.press("Escape");
  await page.getByRole("checkbox", { name: /Untitled/ }).click();
  await page.getByRole("button", { name: "Delete selected boards" }).click();
  await page.locator("dialog").getByRole("button", { name: "Delete", exact: true }).click();
  await expect.poll(names).toEqual(["Gamma", "Untitled canvas"]);
  await page.getByRole("button", { name: "Work", exact: true }).click();
  await expect.poll(names).toEqual(["Untitled canvas"]);
  await page.getByRole("button", { name: "Options for collection Work" }).click();
  await expect(page.getByRole("menuitem", { name: "Delete collection" })).toBeVisible();
});

test("a shape with an empty inside does not block the code block below it", async ({ page }) => {
  await start(page);
  await insertCode(page, "covered = True\nmore = 1\nlines = 2");
  await editor(page).press("Escape");
  await page.getByRole("button", { name: "Rectangle", exact: true }).click();
  await page.mouse.move(420, 200);
  await page.mouse.down();
  await page.mouse.move(900, 560, { steps: 4 });
  await page.mouse.up();
  await focusCanvas(page);
  await page.mouse.dblclick(...await blockCentre(page));
  await expect(editor(page)).toHaveValue(/covered = True/);
});

test("arrows stay attached when an edit changes the size of a code block", async ({ page }) => {
  await start(page);
  await insertCode(page, "x = 1");
  await editor(page).press("Escape");
  await expect.poll(async () => codeOf(await stored(page, "Untitled canvas"))?.source).toBe("x = 1");
  const [block] = (await stored(page, "Untitled canvas")).elements;
  await page.getByRole("button", { name: "Arrow", exact: true }).click();
  const box = (await page.locator("canvas.interactive").boundingBox())!;
  const { appState } = await stored(page, "Untitled canvas");
  const right = (block.x + block.width + appState.scrollX) * appState.zoom.value + box.x;
  const middle = (block.y + block.height / 2 + appState.scrollY) * appState.zoom.value + box.y;
  await page.mouse.move(right + 260, middle);
  await page.mouse.down();
  await page.mouse.move(right + 3, middle, { steps: 8 });
  await page.mouse.up();
  const arrow = async () => (await stored(page, "Untitled canvas")).elements.find(({ type }) => type === "arrow")!;
  await expect.poll(async () => (await arrow())?.endBinding?.elementId).toBe(block.id);
  const gap = async () => {
    const { elements } = await stored(page, "Untitled canvas");
    const line = elements.find(({ type }) => type === "arrow")!;
    const image = elements.find(({ type }) => type === "image")!;
    return { width: image.width, gap: line.x + line.points.at(-1)![0] - image.x - image.width };
  };
  const before = await gap();
  await page.keyboard.press("Escape");
  await page.mouse.dblclick(right - 20, middle);
  await editor(page).fill(`x = "${"wide ".repeat(8)}"`);
  await editor(page).press("Escape");
  await expect.poll(async () => (await gap()).width).toBeGreaterThan(before.width + 50);
  expect((await gap()).gap).toBeCloseTo(before.gap, 0);
});

test("undo in the code editor brings back a deleted annotation", async ({ page }) => {
  await start(page);
  await insertCode(page, "alpha beta gamma");
  await editor(page).press("Home");
  for (let i = 0; i < 5; i++) await editor(page).press("Shift+ArrowRight");
  await page.locator(".annotation-add").click();
  await page.locator(".annotation-done").click();
  await expect(page.locator(".code-marks path")).toHaveCount(1);
  await editor(page).press("Control+a");
  await editor(page).press("Delete");
  await expect(page.locator(".code-marks path")).toHaveCount(0);
  await editor(page).press("Control+z");
  await expect(editor(page)).toHaveValue("alpha beta gamma");
  await expect(page.locator(".code-marks path")).toHaveCount(1);
});

test("finds and replaces in a code block with one undo step", async ({ page }) => {
  await start(page);
  await insertCode(page, "foo = 1\nbar = foo\nFoo = 2");
  await editor(page).press("Control+h");
  const find = page.getByRole("search", { name: "Find in code" });
  await find.getByRole("textbox", { name: "Find" }).fill("foo");
  await expect(find.getByRole("status")).toHaveText(/of 3$/);
  await find.getByRole("button", { name: "Match case" }).click();
  await expect(find.getByRole("status")).toHaveText(/of 2$/);
  await find.getByRole("textbox", { name: "Replace with" }).fill("total");
  await find.getByRole("button", { name: "Replace all" }).click();
  await expect(editor(page)).toHaveValue("total = 1\nbar = total\nFoo = 2");
  await find.getByRole("textbox", { name: "Find" }).press("Escape");
  await expect(find).toHaveCount(0);
  await editor(page).press("Control+z");
  await expect(editor(page)).toHaveValue("foo = 1\nbar = foo\nFoo = 2");
  await editor(page).press("Escape");
  await expect(editor(page)).toHaveCount(0);
});

test("tool defaults, including a stroke width in pixels, survive reloads and reach new boards", async ({ page }) => {
  await start(page);
  await page.getByRole("button", { name: "Rectangle", exact: true }).click();
  const width = page.getByRole("spinbutton", { name: "Stroke width in pixels" });
  await width.fill("7.5");
  await width.press("Enter");
  const draw = async (x: number) => {
    await page.mouse.move(x, 300);
    await page.mouse.down();
    await page.mouse.move(x + 90, 390, { steps: 3 });
    await page.mouse.up();
  };
  await draw(400);
  await page.getByTitle(/^Dashed/).click();
  await expect.poll(async () => (await stored(page, "Untitled canvas")).elements).toMatchObject([{ strokeWidth: 7.5, strokeStyle: "dashed" }]);
  await expect.poll(async () => (await stored(page, "Untitled canvas")).appState.currentItemStrokeStyle).toBe("dashed");
  await page.reload();
  await page.getByRole("button", { name: "Rectangle", exact: true }).click();
  await draw(600);
  await expect.poll(async () => (await stored(page, "Untitled canvas")).elements.at(-1)).toMatchObject({ strokeWidth: 7.5, strokeStyle: "dashed" });
  await page.getByTestId("main-menu-trigger").click();
  await page.getByRole("menuitem", { name: "New board", exact: true }).click();
  await expect(boardName(page)).toHaveText("Untitled canvas 2");
  await page.getByRole("button", { name: "Rectangle", exact: true }).click();
  await page.locator("label:has([data-testid=strokeWidth-bold])").click();
  await draw(500);
  await expect.poll(async () => (await stored(page, "Untitled canvas 2")).elements).toHaveLength(1);
  const [drawn] = (await stored(page, "Untitled canvas 2")).elements;
  expect(drawn.strokeStyle).toBe("dashed");
  expect(drawn.strokeWidth).not.toBe(7.5);
});

test("boards are moved by dragging, by keyboard and from the menu, and the order lasts", async ({ page }) => {
  await start(page);
  for (const name of ["C", "B", "A"]) await open(page, name, []);
  await boardsPanel(page);
  const names = () => boards(page).locator("strong").allInnerTexts();
  await expect.poll(names).toEqual(["A", "B", "C", "Untitled canvas"]);
  const drag = async (from: number, to: number) => {
    const [start, end] = await Promise.all([from, to].map((index) => boards(page).nth(index).boundingBox()));
    await page.mouse.move(start!.x + 80, start!.y + start!.height / 2);
    await page.mouse.down();
    await page.mouse.move(start!.x + 80, start!.y + start!.height / 2 + Math.sign(to - from) * 10);
    await page.mouse.move(end!.x + 80, end!.y + end!.height / 2, { steps: 8 });
    await page.mouse.up();
  };
  await drag(2, 0);
  await expect.poll(names).toEqual(["C", "A", "B", "Untitled canvas"]);
  await expect(page.getByLabel("Sort boards")).toHaveValue("manual");
  // The drop is not a click that opens the board.
  await expect(boardName(page)).toHaveText("A");
  await drag(0, 2);
  await expect.poll(names).toEqual(["A", "B", "C", "Untitled canvas"]);

  await boards(page).nth(1).locator(".boards-open").press("Alt+ArrowUp");
  await expect.poll(names).toEqual(["B", "A", "C", "Untitled canvas"]);
  await expect(boards(page).nth(0).locator(".boards-open")).toBeFocused();
  await page.getByRole("button", { name: "Options for C" }).click();
  await page.getByRole("menuitem", { name: "Move down" }).click();
  await expect.poll(names).toEqual(["B", "A", "Untitled canvas", "C"]);
  // A compact row holds the name and the time on one line.
  expect((await boards(page).nth(0).boundingBox())!.height).toBeLessThan(38);

  await expect.poll(() => page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve) => {
      const request = indexedDB.open("excali");
      request.onsuccess = () => resolve(request.result);
    });
    const all = await new Promise<any[]>((resolve) => {
      const request = db.transaction("drawings").objectStore("drawings").getAll();
      request.onsuccess = () => resolve(request.result);
    });
    db.close();
    return all.sort((a, b) => a.order - b.order).map((board) => board.name);
  })).toEqual(["B", "A", "Untitled canvas", "C"]);
  await page.reload();
  await boardsPanel(page);
  await expect.poll(names).toEqual(["B", "A", "Untitled canvas", "C"]);
});

test("panning in one window leaves the other window alone", async ({ page, context }) => {
  await start(page);
  await open(page, "Shared", [shape({ type: "rectangle" })]);
  const other = await context.newPage();
  await start(other);
  await expect(boardName(other)).toHaveText("Shared");
  await other.locator(".canvas-host").evaluate((element) => { element.id = "same-instance"; });
  const { revision, appState } = await stored(page, "Shared");
  await page.mouse.move(600, 400);
  await page.mouse.wheel(0, 300);
  await expect.poll(async () => (await stored(page, "Shared")).appState.scrollY).not.toBe(appState.scrollY);
  expect((await stored(page, "Shared")).revision).toBe(revision);
  await other.waitForTimeout(700);
  await expect(other.locator("#same-instance")).toHaveCount(1);
});

test("a board deleted in another window is named as deleted, and its edits can be kept", async ({ page, context }) => {
  await start(page);
  await open(page, "Doomed", [shape({ type: "rectangle" })]);
  await page.getByRole("button", { name: "Text", exact: true }).click();
  await page.mouse.click(300, 200);
  await page.locator(".excalidraw-wysiwyg").fill("pending");
  const other = await context.newPage();
  await start(other);
  await boardsPanel(other);
  await other.getByRole("button", { name: "Options for Doomed" }).click();
  await other.getByRole("menuitem", { name: "Delete board" }).click();
  await other.locator("dialog").getByRole("button", { name: "Delete", exact: true }).click();
  await expect(boardName(other)).toHaveText("Untitled canvas");
  await page.locator(".excalidraw-wysiwyg").fill("pending edit");
  await page.keyboard.press("Escape");
  await expect(page.getByText("Board was deleted")).toBeVisible();
  await page.getByRole("button", { name: "Save a copy" }).click();
  await expect(boardName(page)).toHaveText("Doomed (recovered)");
  expect((await stored(page, "Doomed (recovered)")).elements).toHaveLength(2);
});

test("a damaged shape library does not stop the app, and windows share one library", async ({ page, context }) => {
  await page.addInitScript(() => { if (!sessionStorage.seen) { sessionStorage.seen = "1"; localStorage.setItem("excalidraw-libraryItems", "[{"); } });
  await start(page);
  const other = await context.newPage();
  await start(other);
  const item = { id: "item", status: "unpublished", created: 1, elements: [shape({ type: "rectangle" })] };
  await other.evaluate((value) => localStorage.setItem("excalidraw-libraryItems", value), JSON.stringify([item]));
  await page.locator("input[type=file][multiple]").setInputFiles({ name: "more.excalidrawlib", mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({ type: "excalidrawlib", version: 2, source: "test", libraryItems: [{ ...item, id: "second", elements: [shape({ type: "ellipse" })] }] })) });
  await expect(page.getByText("Excalidraw library imported.")).toBeVisible();
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem("excalidraw-libraryItems")!).length)).toBe(2);
});

test("exports honour theme, scale, background and selection, and code stays editable", async ({ page }) => {
  await start(page);
  await insertCode(page, "kept = True");
  await editor(page).press("Escape");
  await page.getByRole("button", { name: "Rectangle", exact: true }).click();
  await page.mouse.move(900, 500);
  await page.mouse.down();
  await page.mouse.move(1000, 550, { steps: 3 });
  await page.mouse.up();
  const dialog = page.getByRole("dialog", { name: "Export board" });
  const save = async (prepare: () => Promise<void>) => {
    await page.keyboard.press("Control+Shift+E");
    await prepare();
    const [download] = await Promise.all([page.waitForEvent("download"), dialog.getByRole("button", { name: "Download" }).click()]);
    await expect(dialog).toHaveCount(0);
    return readFile(await download.path());
  };
  const png = await save(async () => {
    await dialog.getByRole("radio", { name: "PNG image" }).check();
    await dialog.getByRole("button", { name: "4×" }).click();
    await dialog.getByRole("checkbox", { name: "Selected elements only" }).check();
  });
  // The rectangle is 100 × 50 with 10 units of padding, at four times its size.
  expect(png.readUInt32BE(16)).toBeGreaterThan(470);
  expect(png.readUInt32BE(16)).toBeLessThan(500);
  const svg = (await save(async () => {
    await dialog.getByRole("radio", { name: "SVG image" }).check();
    await dialog.getByRole("button", { name: "Dark" }).click();
    await dialog.getByRole("checkbox", { name: "Embed the drawing" }).check();
  })).toString();
  expect(svg).toContain("payload-type:application/vnd.excalidraw+json");
  const drawing = await save(async () => { await dialog.getByRole("radio", { name: "Excalidraw drawing" }).check(); });
  expect(codeOf(JSON.parse(drawing.toString())).source).toBe("kept = True");
  const plain = JSON.parse((await save(async () => {
    await dialog.getByRole("checkbox", { name: /Convert code blocks/ }).check();
  })).toString());
  expect(plain.elements.map(({ type }: Json) => type)).toEqual(["text", "rectangle"]);
  await page.locator("input[type=file][multiple]").setInputFiles({ name: "Back.svg", mimeType: "image/svg+xml", buffer: Buffer.from(svg) });
  await expect(boardName(page)).toHaveText("Back");
  expect(codeOf(await stored(page, "Back")).source).toBe("kept = True");
});

test("slides follow the keyboard, show notes and return to the earlier view", async ({ page }) => {
  await start(page);
  await open(page, "Talk", slides(3));
  await page.getByRole("button", { name: "Edit Slides" }).click();
  const notes = page.getByRole("textbox", { name: /Speaker notes/ });
  await expect(notes).toBeVisible();
  await page.locator(".slide-navbar img").nth(1).click();
  await expect(page.getByText("Speaker notes · Slide 2")).toBeVisible();
  await notes.fill("Mention the deadline");
  await expect.poll(async () => (await stored(page, "Talk")).elements.find(({ id }) => id === "frame1")?.customData.exgalidrawNotes).toBe("Mention the deadline");
  // The open strip follows changes of the board.
  await expect(page.locator(".slide-navbar img")).toHaveCount(3);
  await page.locator(".slide-navbar").locator("xpath=ancestor::div[contains(@class,'h-80')]").getByRole("button").first().click();
  await page.waitForTimeout(900);
  const { scrollX, scrollY, zoom } = (await stored(page, "Talk")).appState;

  await page.getByTestId("main-menu-trigger").click();
  await page.getByRole("menuitem", { name: "Present", exact: true }).click();
  const counter = page.getByLabel(/^Slide \d of 3$/);
  await expect(counter).toHaveText("1 / 3");
  await page.keyboard.press("PageDown");
  await expect(counter).toHaveText("2 / 3");
  await page.keyboard.press("n");
  await expect(page.locator(".presenter-panel")).toHaveText("Mention the deadline");
  await page.keyboard.press("End");
  await expect(counter).toHaveText("3 / 3");
  await page.keyboard.press("o");
  await page.getByRole("dialog", { name: "Slide overview" }).getByRole("button", { name: "1. Slide 1" }).click();
  await expect(counter).toHaveText("1 / 3");
  await page.keyboard.press("Space");
  await expect(counter).toHaveText("2 / 3");
  await expect(page.locator(".presenter-timer")).not.toHaveText("0:00");
  const [popup] = await Promise.all([page.waitForEvent("popup"), page.getByRole("button", { name: "Presenter window" }).click()]);
  await expect(popup.getByText("Mention the deadline")).toBeVisible();
  await popup.getByRole("button", { name: "Next" }).click();
  await expect(counter).toHaveText("3 / 3");
  await popup.close();
  await page.getByRole("button", { name: "Exit presentation" }).click();
  await expect(counter).toHaveCount(0);
  await expect.poll(async () => {
    const view = (await stored(page, "Talk")).appState;
    return [Math.round(view.scrollX), Math.round(view.scrollY), view.zoom.value.toFixed(3)];
  }).toEqual([Math.round(scrollX), Math.round(scrollY), zoom.value.toFixed(3)]);
});

test("phones can rename a board and insert code", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 780 });
  await page.goto("./");
  await page.getByTestId("main-menu-trigger").click();
  await page.getByRole("menuitem", { name: "Rename board" }).click();
  const name = page.getByRole("textbox", { name: "Board name" });
  await expect(name).toBeFocused();
  await name.fill("Pocket");
  await name.press("Enter");
  await expect.poll(() => page.title()).toBe("Pocket · Exgalidraw");
  await page.getByRole("button", { name: "Insert code block" }).first().click();
  await expect(editor(page)).toBeVisible();
});

test("backups are written to a chosen folder and old ones are removed", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium", "The File System Access API exists only in Chromium.");
  await page.addInitScript(() => {
    (window as any).showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle("backups", { create: true });
  });
  await start(page);
  await insertCode(page, "safe = True");
  await page.evaluate(async () => {
    const folder = await (await navigator.storage.getDirectory()).getDirectoryHandle("backups", { create: true });
    for (const name of [...Array(10).keys()].map((day) => `exgalidraw-backup-2020-01-${10 + day}-000000.zip`).concat("holiday.zip")) {
      await folder.getFileHandle(name, { create: true });
    }
  });
  await focusCanvas(page);
  await page.getByTestId("main-menu-trigger").click();
  await page.getByRole("menuitem", { name: /^Storage and backups/ }).click();
  const dialog = page.getByRole("dialog", { name: "Storage and backups" });
  await expect(dialog.getByRole("meter")).toBeVisible();
  await expect(dialog.getByRole("row", { name: /Untitled canvas/ })).toBeVisible();
  await dialog.getByRole("button", { name: "Back up to a folder automatically" }).click();
  await expect(dialog.getByText(/^Last backup: /)).toBeVisible();
  const names = await page.evaluate(async () => {
    const folder: any = await (await navigator.storage.getDirectory()).getDirectoryHandle("backups");
    const result: string[] = [];
    for await (const name of folder.keys()) result.push(name);
    return result.sort();
  });
  // Files that this plan did not write stay, whatever their name.
  expect(names).toHaveLength(12);
  await dialog.getByRole("combobox", { name: "Files to keep" }).selectOption("5");
  for (let count = 0; count < 6; count++) {
    await dialog.getByRole("button", { name: "Back up now" }).click();
    await expect(dialog.getByRole("button", { name: "Back up now" })).toBeEnabled();
  }
  const kept = await page.evaluate(async () => {
    const folder: any = await (await navigator.storage.getDirectory()).getDirectoryHandle("backups");
    const result: string[] = [];
    for await (const name of folder.keys()) result.push(name);
    return result;
  });
  expect(kept.filter((name) => name.includes("-2020-") || name === "holiday.zip")).toHaveLength(11);
  expect(kept).toHaveLength(16);
});

test("a stalled connection does not hold up an app that is stored on the device", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium", "Service worker control on the first visit differs in Playwright's Firefox.");
  let stalled = false;
  const types: Record<string, string> = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml" };
  const dist = resolve(import.meta.dirname, "../dist");
  const server = createServer(async (request, response) => {
    if (stalled) return; // Accepts the connection and never answers.
    const path = decodeURIComponent(new URL(request.url!, "http://localhost").pathname).replace(/^\/exgalidraw\//, "") || "index.html";
    try {
      const body = await readFile(resolve(dist, path));
      response.writeHead(200, { "content-type": types[extname(path)] ?? "application/octet-stream" }).end(body);
    } catch { response.writeHead(404).end(); }
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  try {
    await page.goto(`http://127.0.0.1:${(server.address() as AddressInfo).port}/exgalidraw/`);
    await page.getByRole("button", { name: "Selection", exact: true }).waitFor();
    await page.waitForFunction(() => navigator.serviceWorker.controller || navigator.serviceWorker.ready.then(({ active }) => active?.state === "activated"));
    stalled = true;
    await page.reload({ waitUntil: "commit", timeout: 8000 });
    await page.getByRole("button", { name: "Selection", exact: true }).waitFor({ timeout: 8000 });
  } finally {
    server.closeAllConnections();
    server.close();
  }
});
