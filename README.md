# Exgalidraw

[简体中文](./README.zh-CN.md)

Exgalidraw is a single-user drawing workspace based on the offline [Excali Local](https://github.com/azzgo/excali-local) editor. It uses the Excalidraw canvas with a searchable gallery, editable syntax-highlighted code blocks, precise stroke widths, and custom fonts.

The public app is hosted on [GitHub Pages](https://panther114.github.io/exgalidraw/). Boards, images, and fonts are stored in the current browser profile. After the initial online load finishes caching, the app opens and edits drawings offline.

## Using the workspace

- Use the three-line menu to choose **New canvas**, **Switch canvas**, or **Board gallery**. Press `Ctrl+Alt+Left` or `Ctrl+Alt+Right` to switch between recently opened canvases. Use `Control+Option` or `Command+Option` on macOS.
- Right-click a standalone text box and choose **Convert to code block**. Double-click a code block to edit it on the canvas. Press Escape or click outside to finish. The selected shape panel holds the language, theme, and line number settings. Line numbers are on by default.
- Select a shape, line, arrow, or freehand stroke and enter an exact value in the existing **Stroke width** controls. Upload custom handwriting, regular, or code fonts from **Settings** and reload to apply them.
- Create frames to make slides, click **Edit Slides** to arrange them, and click **Present** to navigate with the arrow keys. **Export** offers PNG, SVG, PDF, a compatible Excalidraw drawing, and a workspace backup.
- Use the workspace ZIP to move editable code, font files, and other workspace data between browsers. Standard `.excalidraw` export writes code blocks as plain text so the drawings can open in upstream Excalidraw.

## Migrate from Excalidraw

In Excalidraw, save your drawings as `.excalidraw` files and export any shape libraries as `.excalidrawlib` files. In Exgalidraw, open **Board gallery → Import drawings or libraries** and select the files together. Each drawing opens as a separate canvas, including its attached images, and shape libraries merge into your current library. You can also import a ZIP of those files, or select a PNG or SVG exported with **Embed scene** enabled.

## Development

Use Node 24 and the pnpm version pinned in `package.json`.

```sh
pnpm install --frozen-lockfile
pnpm dev
pnpm typecheck:page
pnpm page:test
pnpm --filter ./packages/page exec playwright install chromium firefox
pnpm --filter ./packages/page exec playwright test
```

`pnpm build` produces the static site in `packages/page/dist`. Set `EXGALIDRAW_BASE` to a trailing-slash path to build for a subdirectory. The Pages workflow sets this to the GitHub repository path and runs the browser suite before publishing.

See the [upstream release README](README.upstream.md) for the original extension, the [Excali Local license](LICENSE), and the [Excalidraw engine license](LICENSE.excalidraw).
