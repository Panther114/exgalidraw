import { expect, test, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";

const python = '@cache\ndef square(x):\n\t"""Keep the original indent."""\n\treturn x ** 2';

async function writeText(page: Page, source: string) {
  await page.getByRole("button", { name: "Text", exact: true }).click();
  await page.mouse.click(410, 285);
  await page.locator(".excalidraw-wysiwyg").fill(source);
  await page.keyboard.press("Escape");
}

/** Text drawn before its font has loaded changes its shape and width afterwards. */
async function handwritingFont(page: Page) {
  await expect.poll(() => page.evaluate(async () => (await document.fonts.load("20px Excalifont", "First")).length),
    { timeout: 15_000 }).toBeGreaterThan(0);
}

async function workspaceMenu(page: Page) {
  await page.getByTestId("main-menu-trigger").click();
}

async function workspaceCommand(page: Page, name: string) {
  await workspaceMenu(page);
  await page.getByRole("menuitem", { name, exact: true }).click();
}

async function canvasSwitcher(page: Page) {
  await workspaceMenu(page);
  await page.getByRole("menuitem", { name: "Switch board", exact: true }).press("ArrowRight");
  return page.getByRole("menu", { name: "Switch board" });
}

async function openBoards(page: Page) {
  await page.getByTitle("Boards", { exact: true }).click();
}

async function closeBoards(page: Page) {
  await page.locator(".boards-sidebar").getByRole("button", { name: "Close" }).click();
}

async function download(page: Page, button: string) {
  await workspaceMenu(page);
  const backup = button === "Workspace backup";
  await page.getByRole("menuitem", { name: backup ? /^Storage and backups/ : /^Export/ }).click();
  const dialog = page.locator("dialog.workspace-dialog");
  if (!backup) await dialog.getByRole("radio", { name: button }).check();
  const [file] = await Promise.all([
    page.waitForEvent("download"),
    dialog.getByRole("button", { name: backup ? "Download backup" : "Download", exact: true }).click(),
  ]);
  if (backup) await dialog.getByRole("button", { name: "Close dialog" }).click();
  await expect(dialog).toHaveCount(0);
  const path = await file.path();
  return readFile(path);
}

test("preserves pasted images above 1440 pixels and 4 MiB", async ({ page }) => {
  await page.goto("./");
  await page.getByRole("button", { name: "Selection", exact: true }).click();
  await page.mouse.click(360, 260);
  const original = await page.evaluate(async () => {
    const canvas = document.createElement("canvas");
    canvas.width = 2048;
    canvas.height = 1024;
    const ctx = canvas.getContext("2d")!;
    const pixels = ctx.createImageData(canvas.width, canvas.height);
    // Opaque noise keeps the PNG above the old file size limit.
    for (let i = 0; i < pixels.data.length; i += 65536) {
      crypto.getRandomValues(pixels.data.subarray(i, i + 65536));
    }
    for (let i = 3; i < pixels.data.length; i += 4) pixels.data[i] = 255;
    ctx.putImageData(pixels, 0, 0);
    const png = await new Promise<Blob>((resolve) => canvas.toBlob(blob => resolve(blob!)));
    const clipboardData = new DataTransfer();
    clipboardData.items.add(new File([png], "large.png", { type: "image/png" }));
    const paste = new ClipboardEvent("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(paste, "clipboardData", { value: clipboardData });
    document.dispatchEvent(paste);
    return { size: png.size, hash: Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", await png.arrayBuffer()))) };
  });
  expect(original.size).toBeGreaterThan(4 * 1024 * 1024);
  await expect(page.getByRole("button", { name: "Browse boards" })).toBeHidden();
  await expect(page.getByRole("status").filter({ hasText: "Saved" })).toBeVisible({ timeout: 15000 });
  const board = JSON.parse((await download(page, "Excalidraw drawing")).toString());
  const dataURL = board.files[board.elements[0].fileId].dataURL;
  expect([...createHash("sha256").update(Buffer.from(dataURL.split(",")[1], "base64")).digest()]).toEqual(original.hash);
});

test("keeps the text conversion menu item highlighted and clickable", async ({ page }) => {
  const source = `df.sort_values(by=["age", "score"], ascending=[True, False], na_position="last")
df = df.drop_duplicates(subset=["student_id"], keep="last")

# Value frequencies
df["city"].value_counts(normalize=False, sort=True, ascending=False, dropna=True)

# Unique values
df["city"].unique()
df["city"].nunique(dropna=True)

# Data type conversion
df["age"] = df["age"].astype(int)
df = df.astype({"age": int, "score": float})

# Select columns by data type
df.select_dtypes(include=["int64", "float64"])
df.select_dtypes(include="number")
df.select_dtypes(exclude="number")

# Convert numerical data
df["score"] = pd.to_numeric(df["score"], errors="coerce")`;
  await page.goto("./");
  await writeText(page, source);
  await expect(page.locator(".excalidraw-wysiwyg")).toHaveCount(0);
  await page.mouse.click(550, 315, { button: "right" });
  const duplicate = page.locator(".context-menu").getByRole("button", { name: /^Duplicate\b/ });
  await duplicate.hover();
  const highlight = await duplicate.evaluate((button) => getComputedStyle(button).backgroundColor);
  const convert = page.getByRole("menuitem", { name: "Convert to code block" });
  await convert.hover();
  await expect(convert).toHaveCSS("background-color", highlight);
  // Keep the pointer down across animation frames, as in a real click.
  await convert.click({ delay: 150 });
  await expect(page.getByRole("textbox", { name: "Code source" })).toHaveValue(source);
});

test("converts, edits, exports and restores Python code", async ({ page, context }) => {
  const errors: string[] = [];
  const remoteRequests: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("request", (request) => {
    if (/^https?:/.test(request.url()) && !request.url().startsWith("http://127.0.0.1:4173/")) {
      remoteRequests.push(request.url());
    }
  });
  await page.goto("./");
  const plainPython = python.replaceAll("\t", "    ");
  await writeText(page, plainPython);
  await page.mouse.click(425, 290, { button: "right" });
  await expect(page.locator(".context-menu").getByRole("button", { name: /^Duplicate\b/ })).toBeVisible();
  await page.getByRole("menuitem", { name: "Convert to code block" }).click();
  const editor = page.getByRole("textbox", { name: "Code source" });
  await expect(editor).toHaveValue(plainPython);
  await expect(page.getByLabel("Language")).toHaveValue("python");
  const properties = page.getByRole("region", { name: "Selected shape actions" });
  const numbers = properties.getByRole("checkbox", { name: "Line numbers" });
  await expect(numbers).toBeChecked();
  await expect(page.getByRole("dialog", { name: "Edit code block" })).toHaveCount(0);
  await editor.fill(python);
  await editor.press("Escape");
  await expect(editor).toHaveCount(0);
  await page.getByRole("button", { name: "Undo" }).click();
  await page.getByRole("button", { name: "Redo" }).click();
  await page.mouse.dblclick(425, 300);
  await expect(editor).toHaveValue(python);
  await editor.press("Escape");
  await properties.getByTitle("Always dark").click();
  await properties.getByTitle("Line numbers").click();
  await properties.getByRole("button", { name: "Duplicate", exact: true }).click();
  await expect(numbers).not.toBeChecked();
  await expect(properties.getByRole("radio", { name: "Always dark" })).toBeChecked();
  await properties.getByRole("button", { name: "Delete", exact: true }).click();
  const svg = await download(page, "SVG image");
  expect(svg.toString()).toContain("data:image/svg+xml");
  const pdf = await download(page, "Presentation PDF");
  expect(pdf.toString("ascii", 0, 5)).toBe("%PDF-");
  const png = await download(page, "PNG image");
  expect(png.readUInt32BE(0)).toBe(0x89504e47);
  const drawing = JSON.parse((await download(page, "Excalidraw drawing")).toString());
  expect(drawing.elements[0]).toMatchObject({ type: "image", customData: { exgalidrawCode: { source: python } } });

  await workspaceCommand(page, "New board");
  await expect(page.getByRole("button", { name: "Board name: Untitled canvas 2. Rename" })).toBeVisible();
  const switcher = await canvasSwitcher(page);
  await expect(switcher.getByRole("menuitem")).toHaveCount(2);
  await switcher.getByRole("menuitem", { name: "Untitled canvas", exact: true }).click();
  await expect(page.getByRole("button", { name: "Board name: Untitled canvas. Rename", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Selection", exact: true })).toBeVisible();
  await page.mouse.dblclick(425, 300);
  await expect(editor).toHaveValue(python);
  await expect(properties.getByRole("radio", { name: "Always dark" })).toBeChecked();
  await expect(numbers).not.toBeChecked();
  await editor.press("Escape");

  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByRole("tablist")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Selection", exact: true })).toBeVisible();
  await page.mouse.dblclick(425, 300);
  await expect(editor).toHaveValue(python);
  expect(errors).toEqual([]);
  expect(remoteRequests).toEqual([]);
});

test("persists fractional stroke width and restores a workspace backup", async ({ page, browser, baseURL }) => {
  await page.goto("./");
  await page.getByRole("button", { name: "Rectangle", exact: true }).click();
  await page.mouse.move(400, 280);
  await page.mouse.down();
  await page.mouse.move(590, 415);
  await page.mouse.up();
  const width = page.getByRole("group", { name: "Stroke width", exact: true }).getByRole("spinbutton", { name: "Stroke width in pixels" });
  await width.fill("3.75");
  await width.press("Enter");
  const board = JSON.parse((await download(page, "Excalidraw drawing")).toString());
  expect(board.elements[0]).toMatchObject({ type: "rectangle", strokeWidth: 3.75 });
  const backup = await download(page, "Workspace backup");

  const restored = await browser.newPage({ baseURL });
  try {
    await restored.goto("./");
    await openBoards(restored);
    await restored.locator("input[type=file]").setInputFiles({
      name: "exgalidraw-workspace.zip", mimeType: "application/zip", buffer: backup,
    });
    await expect(restored.getByRole("list", { name: "Boards" }).getByRole("listitem")).toHaveCount(2);
    await restored.locator('.boards-item[data-active="false"] .boards-open').evaluate((item) => { item.id = "restored"; });
    await restored.locator("#restored").click();
    await closeBoards(restored);
    await restored.locator(".canvas-host").waitFor();
    await expect.poll(() => restored.evaluate(() => JSON.parse(localStorage.getItem("exgalidraw-tabs-v1")!).tabs.length)).toBe(2);
    const imported = JSON.parse((await download(restored, "Excalidraw drawing")).toString());
    expect(imported.elements[0]).toMatchObject({ type: "rectangle", strokeWidth: 3.75 });
  } finally {
    await restored.close();
  }
});

test("wheel zoom over the inline code editor only zooms the canvas", async ({ page }) => {
  await page.goto("./");
  await page.getByTestId("toolbar-code").click();
  const source = page.getByLabel("Code source");
  const zoom = page.locator(".reset-zoom-button");
  const wheel = (deltaY: number, ctrlKey: boolean) => source.evaluate((input, options) =>
    input.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, ...options })),
    { deltaY, ctrlKey });
  expect(await wheel(-120, true)).toBe(false);
  await expect.poll(async () => parseInt(await zoom.innerText())).toBeGreaterThan(100);
  expect(await wheel(120, true)).toBe(false);
  await expect.poll(async () => parseInt(await zoom.innerText())).toBeLessThanOrEqual(100);
  expect(await wheel(20, false)).toBe(true);
});

test("reload clears existing pinch magnification without changing the board URL", async ({ page, context, browserName }) => {
  test.skip(browserName !== "chromium", "Uses Chromium's visual viewport emulation");
  const client = await context.newCDPSession(page);
  for (const path of ["./", "./?type=local#board"]) {
    await page.goto(path);
    await page.locator("canvas.interactive").waitFor();
    const original = page.url();
    const scale = () => page.evaluate(() => visualViewport?.scale);
    await client.send("Emulation.setPageScaleFactor", { pageScaleFactor: 2 });
    expect(await scale()).toBe(2);
    await page.reload({ waitUntil: "commit" });
    await page.locator("canvas.interactive").waitFor();
    expect(await scale()).toBe(1);
    expect(page.url()).toBe(original);
  }
});

test("Ctrl+wheel zooms the canvas without scaling the window", async ({ page, context, browserName }) => {
  test.skip(browserName !== "chromium", "Uses Chromium's native wheel input protocol");
  await page.goto("./");
  const zoom = page.locator(".reset-zoom-button");
  await expect(zoom).toHaveText("100%");
  const scale = () => page.evaluate(() => [devicePixelRatio, visualViewport?.scale]);
  const original = await scale();
  const client = await context.newCDPSession(page);
  await page.mouse.move(420, 280);
  await client.send("Input.dispatchMouseEvent", {
    type: "mouseWheel", modifiers: 2, x: 420, y: 280, deltaX: 0, deltaY: -120,
  });
  await expect.poll(async () => parseInt(await zoom.innerText())).toBeGreaterThan(100);
  expect(await scale()).toEqual(original);
});

test("shows a saved scene in another open window without rebuilding its editor, and preserves subsequent edits", async ({ page, context }) => {
  await page.goto("./");
  await page.getByTestId("main-menu-trigger").waitFor();
  const other = await context.newPage();
  await other.goto("./");
  await other.getByTestId("main-menu-trigger").waitFor();
  for (const window of [page, other]) await window.locator(".canvas-host").evaluate((element) => { element.id = "same-instance"; });
  const text = async (window: Page) =>
    JSON.parse((await download(window, "Excalidraw drawing")).toString()).elements[0]?.originalText;
  await writeText(page, "From web");
  await expect.poll(() => text(other), { timeout: 15_000 }).toBe("From web");
  await other.mouse.dblclick(425, 290);
  await other.locator(".excalidraw-wysiwyg").fill("From desktop");
  await other.keyboard.press("Escape");
  await expect.poll(() => text(page), { timeout: 15_000 }).toBe("From desktop");
  for (const window of [page, other]) await expect(window.locator("#same-instance")).toHaveCount(1);
});

test("offers recovery when two windows edit the same board", async ({ page, context }) => {
  await page.goto("./");
  // Text measured before its font has loaded gets a new width in the other window, which is one more edit.
  await handwritingFont(page);
  await writeText(page, "First saved edit");
  const first = JSON.parse((await download(page, "Excalidraw drawing")).toString());
  expect(first.elements[0].originalText).toBe("First saved edit");
  await expect.poll(() => page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const open = indexedDB.open("excali");
      open.onsuccess = () => resolve(open.result);
      open.onerror = reject;
    });
    try {
      const values = await new Promise<{ searchText?: string }[]>((resolve, reject) => {
        const request = db.transaction("drawings").objectStore("drawings").getAll();
        request.onsuccess = () => resolve(request.result);
        request.onerror = reject;
      });
      return values.some((value) => value.searchText?.includes("First saved edit"));
    } finally { db.close(); }
  })).toBe(true);
  const other = await context.newPage();
  await other.goto("./");
  await other.getByRole("button", { name: "Selection", exact: true }).waitFor();
  // Keep a real edit in progress while the first window commits its change.
  await other.mouse.dblclick(425, 290);
  await other.locator(".excalidraw-wysiwyg").waitFor();
  await page.mouse.dblclick(425, 290);
  await page.locator(".excalidraw-wysiwyg").fill("Newer stored edit");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("status").filter({ hasText: "Saved" })).toBeVisible();
  await openBoards(page);
  await page.getByRole("textbox", { name: "Search boards" }).fill("Newer stored edit");
  await expect(page.getByRole("list", { name: "Boards" }).getByRole("listitem")).toHaveCount(1);

  await other.locator(".excalidraw-wysiwyg").fill("Unsaved window edit");
  await other.keyboard.press("Escape");
  await expect(other.getByText("Newer version exists")).toBeVisible();
  await other.getByRole("button", { name: "Save a copy" }).click();
  await expect((await canvasSwitcher(other)).getByRole("menuitem", { name: /recovered/ })).toHaveAttribute("data-active", "true");
  await other.keyboard.press("Escape");
  await other.keyboard.press("Escape");
  const copy = JSON.parse((await download(other, "Excalidraw drawing")).toString());
  expect(copy.elements[0].originalText).toBe("Unsaved window edit");
  await other.close();
});

test("accepts a local WOFF2 font from the compact workspace", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 740 });
  await page.goto("./");
  await workspaceCommand(page, "Custom fonts…");
  const input = page.getByLabel("Upload Code font");
  await input.setInputFiles({
    name: "invalid.woff2", mimeType: "font/woff2", buffer: Buffer.from("invalid"),
  });
  await expect(page.getByRole("button", { name: "Reload to apply fonts" })).toHaveCount(0);
  await input.setInputFiles({
    name: "Nunito.woff2", mimeType: "font/woff2",
    buffer: await readFile(new URL("../public/fonts/Nunito/Nunito-Regular-XRXI3I6Li01BKofiOc5wtlZ2di8HDIkhdTQ3j6zbXWjgeg.woff2", import.meta.url)),
  });
  await expect(page.getByText("Nunito.woff2")).toBeVisible();
  await page.getByRole("button", { name: "Reload to apply fonts" }).click();
  await expect(page.getByTestId("main-menu-trigger")).toBeVisible();
  await workspaceCommand(page, "Custom fonts…");
  await expect(page.getByText("Nunito.woff2")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("migrates drawings and a shape library together", async ({ page }) => {
  await page.goto("./");
  await writeText(page, "Original Excalidraw drawing");
  const buffer = await download(page, "Excalidraw drawing");
  const { elements } = JSON.parse(buffer.toString());
  const library = Buffer.from(JSON.stringify({
    type: "excalidrawlib", version: 2,
    libraryItems: [{ id: "imported-library-item", status: "unpublished", created: 1, name: "Imported shape", elements }],
  }));
  await openBoards(page);
  await page.locator("input[type=file]").setInputFiles([
    { name: "Project map.excalidraw", mimeType: "application/json", buffer },
    { name: "Project notes.excalidraw", mimeType: "application/json", buffer },
    { name: "Shapes.excalidrawlib", mimeType: "application/json", buffer: library },
  ]);
  await expect(page.getByRole("button", { name: "Board name: Project notes. Rename" })).toBeVisible();
  await closeBoards(page);
  const switcher = await canvasSwitcher(page);
  await expect(switcher.getByRole("menuitem", { name: "Project map" })).toBeVisible();
  await expect(switcher.getByRole("menuitem", { name: "Project notes" })).toHaveAttribute("data-active", "true");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect.poll(() => page.evaluate(() =>
    JSON.parse(localStorage.getItem("excalidraw-libraryItems") ?? "[]").map((item: { id: string }) => item.id),
  )).toContain("imported-library-item");
  const migrated = JSON.parse((await download(page, "Excalidraw drawing")).toString());
  expect(migrated.elements[0].originalText).toBe("Original Excalidraw drawing");
});

test("deletes a board from its options menu in a floating boards sidebar", async ({ page }) => {
  await page.goto("/");
  await openBoards(page);
  await page.getByRole("button", { name: /^Options for / }).click();
  await page.getByRole("menuitem", { name: "Delete board" }).click();
  const dialog = page.getByRole("dialog", { name: "Delete board" });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(page.locator(".boards-sidebar")).toBeVisible();
  await expect(page.getByRole("list", { name: "Boards" })).toBeVisible();
});

test("code edges add space, corners scale, and the editor pans past the viewport", async ({ page }) => {
  await page.goto("./");
  await page.getByTestId("toolbar-code").click();
  const source = page.getByRole("textbox", { name: "Code source" });
  const editor = page.locator(".code-inline-editor");
  await source.fill("a = 1\nb = 2");
  const initial = (await editor.boundingBox())!;
  const { x, y, width, height } = initial;
  await source.press("Escape");
  const drag = async (left: number, top: number, dx: number, dy: number) => {
    await page.mouse.move(left, top);
    await page.mouse.down();
    await page.mouse.move(left + dx, top + dy, { steps: 8 });
    await page.mouse.up();
  };
  await drag(x + width, y + height / 2, 100, 0);
  await drag(x + (width + 100) / 2, y + height, 0, 44);
  await page.mouse.dblclick(x + 40, y + 20);
  await expect(source).toHaveValue("a = 1\nb = 2");
  const expanded = (await editor.boundingBox())!;
  expect(expanded).toEqual({ x, y, width: width + 100, height: height + 44 });
  await source.fill("a = 3");
  await source.press("Escape");
  await drag(x + expanded.width, y + expanded.height, expanded.width / 2, expanded.height / 2);
  await page.mouse.dblclick(x + 40, y + 20);
  await expect(source).toHaveValue("a = 3");
  const scaled = (await editor.boundingBox())!;
  expect(scaled.width / expanded.width).toBeCloseTo(1.5, 1);
  expect(scaled.height / expanded.height).toBeCloseTo(1.5, 1);
  await page.mouse.wheel(0, 600);
  await expect.poll(async () => (await editor.boundingBox())?.y).toBeLessThan(0);
  await page.mouse.wheel(0, -600);
  await expect.poll(async () => (await editor.boundingBox())?.y).toBeCloseTo(scaled.y, 0);
  await source.press("Escape");
  await drag(scaled.x, scaled.y + scaled.height / 2, -60, 0);
  await drag(scaled.x + 80, scaled.y, 0, -33);
  await page.mouse.dblclick(x + 40, y + 20);
  await expect(source).toHaveValue("a = 3");
  const resized = (await editor.boundingBox())!;
  expect(resized.x).toBeCloseTo(scaled.x - 60, 0);
  expect(resized.y).toBeCloseTo(scaled.y - 33, 0);
  expect(resized.x + resized.width).toBeCloseTo(scaled.x + scaled.width, 0);
  expect(resized.y + resized.height).toBeCloseTo(scaled.y + scaled.height, 0);
});

test("previews actual code on both directions of an edge drag and undoes once", async ({ page }) => {
  await page.goto("./");
  await page.getByTestId("toolbar-code").click();
  const editor = page.locator(".code-inline-editor");
  const source = page.getByLabel("Code source");
  await source.fill("x = 42\ny = 10");
  const { x, y, width, height } = (await editor.boundingBox())!;
  await source.press("Escape");
  await page.mouse.move(x + width, y + height / 2);
  await page.mouse.down();
  const preview = page.locator(".code-resize-preview");
  for (const extra of [120, 60]) {
    await page.mouse.move(x + width + extra, y + height / 2, { steps: 4 });
    await expect(preview.locator(".code-preview")).toContainText("x = 42");
    await expect(preview).toHaveCSS("width", `${width + extra}px`);
    await expect(preview).toHaveCSS("font-size", "14px");
  }
  // The old image must not be stretched behind the preview. Read the static
  // canvas below it, then check the first frame exposed after pointer-up.
  const canvas = page.locator("canvas.static");
  const sample = { x: x + width + 30, y: y + height - 8 };
  const background = await canvas.evaluate((node: HTMLCanvasElement, point) => {
    const rect = node.getBoundingClientRect();
    return node.getContext("2d")!.getImageData(point.x - rect.left, point.y - rect.top, 1, 1).data[0];
  }, sample);
  expect(background).toBe(255);
  const handoff = canvas.evaluate((node: HTMLCanvasElement, point) => new Promise<number>(resolve => {
    const rect = node.getBoundingClientRect();
    const check = () => {
      if (document.querySelector(".code-resize-preview")) return requestAnimationFrame(check);
      resolve(node.getContext("2d")!.getImageData(point.x - rect.left, point.y - rect.top, 1, 1).data[0]);
    };
    check();
  }), sample);
  await page.mouse.up();
  await expect(preview).toHaveCount(0);
  expect(await handoff).toBe(250);
  await page.getByRole("button", { name: "Undo" }).click();
  await page.mouse.dblclick(x + 65, y + 20);
  await expect(source).toHaveValue("x = 42\ny = 10");
  await expect(editor).toHaveCSS("width", `${width}px`);
});

test("annotates selected code and lines without changing source or row spacing", async ({ page }) => {
  await page.goto("./");
  await page.getByTestId("toolbar-code").click();
  const source = page.getByLabel("Code source");
  const code = "def square(x):\n    return x ** 2\nprint(square(5))";
  await source.fill(code);
  const editor = page.locator(".code-inline-editor");
  const { x, y, height } = (await editor.boundingBox())!;
  await source.press("Control+Home");
  await source.press("ArrowDown");
  await source.press("End");
  for (let i = 0; i < 6; i++) await source.press("Shift+ArrowLeft");
  await page.getByRole("button", { name: "Annotate", exact: true }).click();
  const label = page.getByLabel("Annotation text");
  await label.fill("Square the input");
  const mark = page.locator(".code-marks path");
  await expect(mark).toHaveAttribute("fill", "#ffd43b");
  const bounds = (await mark.boundingBox())!;
  const caption = (await page.locator(".code-marks text").boundingBox())!;
  expect(Math.abs(caption.x + caption.width / 2 - bounds.x - bounds.width / 2)).toBeLessThan(2);
  await expect(page.locator(".code-marks text")).toHaveAttribute("fill", "#000000");
  await page.getByRole("button", { name: "Outline", exact: true }).click();
  await expect(mark).toHaveAttribute("stroke-width", "2");
  await page.getByLabel("Stroke width", { exact: true }).selectOption("3");
  await page.getByLabel("Annotation font").selectOption("Serif");
  await expect(mark).toHaveAttribute("stroke-width", "3");
  await expect(editor).toHaveCSS("height", `${height}px`);
  await page.getByRole("button", { name: "Done", exact: true }).click();
  await source.press("Escape");
  await expect(source).toHaveCount(0);
  await page.mouse.dblclick(x + 70, y + 20);
  await expect(source).toHaveValue(code);
  await page.mouse.click(x + 22, y + 42);
  await page.getByRole("button", { name: "Edit annotation" }).click();
  await expect(label).toHaveValue("Square the input");
  await expect(page.getByLabel("Annotation font")).toHaveValue("Serif");
  await page.getByRole("button", { name: "Remove annotation" }).click();
  await expect(mark).toHaveCount(0);
  await expect(source).toHaveValue(code);
});

test("keeps the selection aligned with the rendered code through consecutive wheel frames", async ({ page }) => {
  await page.goto("./");
  await page.getByTestId("toolbar-code").click();
  const source = page.getByLabel("Code source");
  await source.fill("x = 42");
  const { x, y } = (await page.locator(".code-inline-editor").boundingBox())!;
  await source.press("Escape");
  await expect(page.locator(".code-inline-editor")).toHaveCount(0);
  const gaps = await page.evaluate(async ({ x, y }) => {
    const canvas = document.querySelector<HTMLCanvasElement>("canvas.static")!;
    const input = document.querySelector<HTMLCanvasElement>("canvas.interactive")!;
    const ctx = canvas.getContext("2d")!;
    const rect = canvas.getBoundingClientRect();
    const samples: number[] = [];
    for (let frame = 0; frame < 12; frame++) {
      input.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true,
        deltaY: 8, clientX: x + 80, clientY: y + 12 }));
      await new Promise(requestAnimationFrame);
      const selection = document.querySelector(".code-scroll-selection");
      if (!selection) continue;
      // Find the top border on the white board, independently of app scroll state.
      const strip = ctx.getImageData(x + 80 - rect.left, y - 120 - rect.top, 1, 150).data;
      const first = strip.findIndex((value, i) => i % 4 === 0 && value < 254 && strip[i + 3] > 10);
      samples.push(Math.abs(y - 120 + first / 4 - selection.getBoundingClientRect().top));
    }
    return samples;
  }, { x, y });
  expect(gaps.length).toBeGreaterThan(5);
  expect(Math.max(...gaps)).toBeLessThanOrEqual(1);
});

// Inspect actual scene pixels. A temporary DOM overlay must not be enough
// to pass once the text editor closes.
async function canvasMarks(page: Page) {
  return page.locator("canvas.static").evaluate((canvas: HTMLCanvasElement) => {
    const pixels = canvas.getContext("2d")!.getImageData(400, 260, 340, 65).data;
    let red = 0, green = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      if (pixels[i] - pixels[i + 1] > 65) red++;
      if (pixels[i + 1] - pixels[i] > 65) green++;
    }
    return { removed: red > 10, added: green > 10 };
  });
}

test("tracks a revised passage across editing, export, reload and review", async ({ page }) => {
  await page.goto("./");
  await handwritingFont(page);
  const original = "The red cat sat here.";
  const revised = "The blue cats sat here!";
  await writeText(page, original);
  const command = async (name: string) => {
    await page.mouse.click(425, 290, { button: "right" });
    await page.getByRole("menuitem", { name, exact: true }).click();
  };
  const editor = page.getByRole("textbox", { name: "Text with tracked changes" });
  const textPixels = () => page.locator("canvas.static").evaluate((canvas: HTMLCanvasElement) =>
    canvas.getContext("2d")!.getImageData(400, 260, 340, 65).data.join());
  await expect(page.locator(".excalidraw-wysiwyg")).toHaveCount(0);
  const before = await textPixels();
  await command("Enable changes");
  await expect(editor).toHaveCount(0);
  await expect.poll(async () => (await textPixels()) === before).toBe(true);
  await page.mouse.dblclick(425, 290);
  await expect(editor).toHaveValue(original);
  await expect(editor).toHaveJSProperty("selectionEnd", original.length);
  await editor.evaluate((field, text) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData("text/plain", text);
    // Firefox discards the DataTransfer passed to a synthetic ClipboardEvent.
    field.dispatchEvent(Object.assign(new Event("paste", { bubbles: true, cancelable: true }), { clipboardData }));
  }, revised);
  await expect(page.locator(".change-delete")).toHaveText(["red", "."]);
  await expect(page.locator(".change-insert")).toHaveText(["blue", "s", "!"]);
  await editor.press("Control+z");
  await expect(editor).toHaveValue(original);
  await editor.press("Control+y");
  await page.mouse.click(380, 420);
  await expect(editor).toHaveCount(0);
  await expect.poll(() => canvasMarks(page)).toEqual({ removed: true, added: true });
  const drawing = JSON.parse((await download(page, "Excalidraw drawing")).toString());
  expect(drawing.elements).toHaveLength(1);
  expect(drawing.elements[0].originalText).toBe(revised);
  expect(drawing.elements[0].customData.exgalidrawChanges.enabled).toBe(true);
  await command("Reject all changes");
  await expect.poll(() => canvasMarks(page)).toEqual({ removed: false, added: false });
  await page.mouse.dblclick(425, 290);
  await expect(editor).toHaveValue(original);
  await expect(editor).toHaveJSProperty("selectionEnd", original.length);
  await editor.press("Backspace");
  await expect(page.locator(".change-delete")).toHaveText(original);
  await editor.press("Escape");
  // "Saved" can still describe the previous revision during the debounce.
  await expect.poll(() => page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const open = indexedDB.open("excali");
      open.onsuccess = () => resolve(open.result);
      open.onerror = reject;
    });
    try {
      const drawings = await new Promise<{ elements: string }[]>((resolve, reject) => {
        const request = db.transaction("drawings").objectStore("drawings").getAll();
        request.onsuccess = () => resolve(request.result);
        request.onerror = reject;
      });
      return JSON.parse(drawings[0].elements)[0]?.customData?.exgalidrawChanges?.runs;
    } finally { db.close(); }
  })).toEqual([["-", original.length]]);
  await page.reload();
  const restored = JSON.parse((await download(page, "Excalidraw drawing")).toString());
  expect(restored.elements[0].customData.exgalidrawChanges.value).toBe(original);
  await expect.poll(() => canvasMarks(page)).toEqual({ removed: true, added: false });
  await command("Reject all changes");
  await page.mouse.dblclick(425, 290);
  await editor.press("End");
  await editor.press("Backspace");
  await editor.press("!");
  await editor.press("Control+Enter");
  await command("Accept all changes");
  await command("Disable changes");
  await page.mouse.dblclick(425, 290);
  await expect(page.locator(".excalidraw-wysiwyg")).toHaveValue("The red cat sat here!");
});

test("keeps long revisions readable and aligned while scrolling", async ({ page }) => {
  await page.goto("./");
  await writeText(page, "A short note.");
  await page.mouse.click(425, 290, { button: "right" });
  await page.getByRole("menuitem", { name: "Enable changes" }).click();
  await page.mouse.dblclick(425, 290);
  const editor = page.getByRole("textbox", { name: "Text with tracked changes" });
  const initial = (await editor.boundingBox())!;
  await editor.fill("A short note.\n" + "An additional paragraph.\n".repeat(80));
  const long = (await editor.boundingBox())!;
  expect(long.x).toBeCloseTo(initial.x);
  expect(long.y).toBeCloseTo(initial.y);
  expect(long.height).toBeGreaterThan(page.viewportSize()!.height);
  await page.keyboard.press("Control+End");
  await page.keyboard.press("!");
  await expect.poll(async () => {
    const box = (await editor.boundingBox())!;
    return box.y + box.height;
  }).toBeLessThan(page.viewportSize()!.height);
  await page.keyboard.press("Control+Home");
  await expect.poll(async () => (await editor.boundingBox())!.y).toBeGreaterThan(0);
  await page.keyboard.press("Escape");
  await expect(editor).toHaveCount(0);
});
