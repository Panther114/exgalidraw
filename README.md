# Exgalidraw

[简体中文](./README.zh-CN.md)

Exgalidraw is a single-user drawing workspace based on the offline [Excali Local](https://github.com/azzgo/excali-local) editor. It uses the Excalidraw canvas with a searchable boards sidebar, editable syntax-highlighted code blocks, precise stroke widths, and custom fonts.

The public app is hosted on [GitHub Pages](https://panther114.github.io/exgalidraw/). Boards, images, and fonts are stored in the current browser profile. After the initial online load finishes caching, the app opens and edits drawings offline.

On Windows, the installed app opens this site in a standalone Microsoft Edge window using the Default profile. The app checks for updates online and downloads them in the background. Reopen or reload the workspace to use a new release. Open the website in that same profile to share boards, fonts, and the library. Clearing site data affects both windows. Saved edits appear in other open windows automatically. If you edit the same board in both at once, choose **Save a copy** to preserve conflicting changes.

To recover drawings from an older desktop installation, run `exgalidraw-desktop.exe --legacy-local` and export a workspace backup. The app keeps these drawings separate until you import them.

## Using the workspace

- Open the **Boards** sidebar from the button in the top-right corner, the three-line menu, or the welcome screen. The sidebar lists every board with a thumbnail, supports collections, and can stay docked beside the canvas. Boards sort by last edit, creation date, or name. Dragging a board to another place switches the list to **Manual order**; `Alt+Up` and `Alt+Down` or the board menu also move a board. Pinned boards stay at the top, so dropping a board among them pins it. Search covers board names and contents and shows the matching text. The board menu (**•••**) offers **Pin to top**, **Move up**, **Move down**, **Rename**, **Duplicate**, collection membership, and **Delete board**. **Select** applies collections or deletion to several boards at once, and `Shift`-click selects a range.
- Click the board name in the top-left corner, or double-click a name in the sidebar, to rename a board. Press `Ctrl+Alt+Left` or `Ctrl+Alt+Right` to switch between recently opened boards. Use `Control+Option` or `Command+Option` on macOS.
- **Enable changes** in a standalone text box’s context menu tracks edits. Red strikethroughs and green underlines remain visible on the canvas after deselection. Pasting a revised passage over selected text highlights changed words and characters. **Accept all changes** keeps the revision, **Reject all changes** restores the original, and **Disable changes** keeps the revision and stops tracking. Pending edits, including deleted text, are stored in the drawing.
- Insert a code block with the code tool in the toolbar, `Alt+C`, the canvas context menu, or the command palette. A text box that starts with a Markdown fence such as ` ```python ` converts to a code block automatically, and **Convert to code block** in the context menu converts any standalone text box.
- While editing code, select text or drag through the line numbers, then choose **Annotate**. Type a caption or leave it blank for just a highlight or outline. The caption sits below the selection without adding lines to the source. Select the marked text again to edit or remove the annotation.
- Drag a side to change the width or the top or bottom edge to add blank rows. The text keeps its size and the extra space stays out of copied code. Drag a corner to scale the whole block.
- Double-click a code block to edit it on the canvas. The editor indents after `:` and opening brackets, indents or dedents selected lines with `Tab` and `Shift+Tab`, and toggles comments with `Ctrl+/`. `Ctrl+F` finds text within the block and `Ctrl+H` replaces it. Press `Escape`, `Ctrl+Enter`, or click outside to finish. The selected shape panel holds the language (37 languages and plain text), the code style (follow the canvas theme, always light, or always dark), and line numbers.
- Select a shape, line, arrow, or freehand stroke and drag the **Stroke width** slider or enter an exact value in pixels. Upload custom handwriting, regular, or code fonts (TTF, OTF, WOFF, or WOFF2) from **Custom fonts…** and reload to apply them.
- Create frames to make slides, click **Edit Slides** to arrange them and write speaker notes, and click **Present** to navigate with the arrow keys, `Page Up`, `Page Down`, `Space`, `Home`, or `End`. During a presentation, `N` shows the notes, `O` opens the slide overview, and **Presenter window** opens the notes and timer in a separate window. Leaving the presentation restores the earlier view. **Preferences** in the main menu choose light, dark, or system theme.
- **Export…** (`Ctrl+Shift+E`) saves a PNG, an SVG, a PDF of the slides, or an Excalidraw drawing. The dialog sets the theme, scale, background, and whether only the selection is exported. An `.excalidraw` file keeps code blocks editable in Exgalidraw. Select **Convert code blocks to plain text** for files that will be edited in upstream Excalidraw.
- **Storage and backups…** shows the space each board uses, warns when space is low, and protects the data from automatic removal by the browser. **Download backup** saves a ZIP with all boards, collections, fonts, and the library for transfer to another browser. In Chrome and Edge, **Back up to a folder automatically** writes such backups on a schedule to a chosen folder while the app is open and removes the oldest ones.

## Migrate from Excalidraw

In Excalidraw, save your drawings as `.excalidraw` files and export any shape libraries as `.excalidrawlib` files. In Exgalidraw, open **Boards → Import drawings or libraries** and select the files together. Each drawing opens as a separate board, including its attached images, and shape libraries merge into your current library. You can also import a ZIP of those files, or select a PNG or SVG exported with **Embed scene** enabled.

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
