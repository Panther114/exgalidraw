import { labelImage, noteLayout, paintNote, validAnnotation, type Annotation } from "./code-annotations";
import { convertToExcalidrawElements } from "@excalidraw/excalidraw";
import type { ExcalidrawElement, FileId } from "@excalidraw/excalidraw/element/types";
import type { BinaryFileData } from "@excalidraw/excalidraw/types";
import hljs from "highlight.js/lib/core";
import python from "highlight.js/lib/languages/python";
import javascript from "highlight.js/lib/languages/javascript";
import typescript from "highlight.js/lib/languages/typescript";
import java from "highlight.js/lib/languages/java";
import c from "highlight.js/lib/languages/c";
import cpp from "highlight.js/lib/languages/cpp";
import csharp from "highlight.js/lib/languages/csharp";
import go from "highlight.js/lib/languages/go";
import rust from "highlight.js/lib/languages/rust";
import r from "highlight.js/lib/languages/r";
import sql from "highlight.js/lib/languages/sql";
import bash from "highlight.js/lib/languages/bash";
import json from "highlight.js/lib/languages/json";
import yaml from "highlight.js/lib/languages/yaml";
import xml from "highlight.js/lib/languages/xml";
import css from "highlight.js/lib/languages/css";
import markdown from "highlight.js/lib/languages/markdown";
import kotlin from "highlight.js/lib/languages/kotlin";
import swift from "highlight.js/lib/languages/swift";
import php from "highlight.js/lib/languages/php";
import ruby from "highlight.js/lib/languages/ruby";
import scala from "highlight.js/lib/languages/scala";
import lua from "highlight.js/lib/languages/lua";
import dart from "highlight.js/lib/languages/dart";
import perl from "highlight.js/lib/languages/perl";
import haskell from "highlight.js/lib/languages/haskell";
import elixir from "highlight.js/lib/languages/elixir";
import julia from "highlight.js/lib/languages/julia";
import matlab from "highlight.js/lib/languages/matlab";
import powershell from "highlight.js/lib/languages/powershell";
import dockerfile from "highlight.js/lib/languages/dockerfile";
import makefile from "highlight.js/lib/languages/makefile";
import ini from "highlight.js/lib/languages/ini";
import graphql from "highlight.js/lib/languages/graphql";
import scss from "highlight.js/lib/languages/scss";
import latex from "highlight.js/lib/languages/latex";
import diff from "highlight.js/lib/languages/diff";

const grammars = {
  python, javascript, typescript, java, c, cpp, csharp, go, rust, r, sql, bash, json, yaml, html: xml, css, markdown,
  kotlin, swift, php, ruby, scala, lua, dart, perl, haskell, elixir, julia,
  matlab, powershell, dockerfile, makefile, ini, graphql, scss, latex, diff,
};
for (const [language, grammar] of Object.entries(grammars)) {
  hljs.registerLanguage(language, grammar);
}

export const languages = {
  python: "Python", javascript: "JavaScript", typescript: "TypeScript", java: "Java", c: "C", cpp: "C++",
  csharp: "C#", go: "Go", rust: "Rust", r: "R", sql: "SQL", bash: "Shell", json: "JSON", yaml: "YAML",
  html: "HTML", css: "CSS", markdown: "Markdown",
  kotlin: "Kotlin", swift: "Swift", php: "PHP", ruby: "Ruby", scala: "Scala", lua: "Lua", dart: "Dart", perl: "Perl", haskell: "Haskell",
  elixir: "Elixir", julia: "Julia", matlab: "MATLAB", powershell: "PowerShell", dockerfile: "Dockerfile", makefile: "Makefile", ini: "TOML / INI", graphql: "GraphQL", scss: "SCSS", latex: "LaTeX", diff: "Diff",
  text: "Plain text",
};

/** Short names accepted after a ``` fence, mapped to a supported language. */
const ALIASES: Record<string, keyof typeof languages> = {
  py: "python", python3: "python", js: "javascript", jsx: "javascript", ts: "typescript", tsx: "typescript",
  "c++": "cpp", cc: "cpp", cs: "csharp", golang: "go", rs: "rust", sh: "bash", shell: "bash", zsh: "bash",
  yml: "yaml", xml: "html", md: "markdown", txt: "text", plain: "text", plaintext: "text",
  kt: "kotlin", rb: "ruby", pl: "perl", hs: "haskell", ex: "elixir", exs: "elixir", jl: "julia", m: "matlab",
  ps: "powershell", ps1: "powershell", pwsh: "powershell", docker: "dockerfile", make: "makefile", mk: "makefile",
  toml: "ini", gql: "graphql", sass: "scss", tex: "latex", patch: "diff",
};

export function resolveLanguage(name: string): keyof typeof languages | undefined {
  const key = name.trim().toLowerCase();
  if (Object.hasOwn(languages, key)) return key as keyof typeof languages;
  return ALIASES[key];
}

export type CodeBlock = {
  source: string;
  language: keyof typeof languages;
  /** "auto" follows the canvas theme (Excalidraw inverts SVG images in dark mode); the others are fixed. */
  theme: "auto" | "light" | "dark";
  lineNumbers: boolean;
  /** Unscaled layout constraints. Blank rows never become source text. */
  minWidth?: number;
  minRows?: number;
  annotations?: Annotation[];
};

/*
 * Excalidraw applies its dark-mode filter to images whose file mimeType is
 * exactly "image/svg+xml". Fixed-theme blocks carry the same SVG under a MIME
 * type with a charset parameter, which renders identically but is not inverted.
 */
export const ADAPTIVE_SVG = "image/svg+xml";
const FIXED_SVG = "image/svg+xml;charset=utf-8";

const paletteIndex = (theme: CodeBlock["theme"]) => theme === "dark" ? 1 : 0;
export const surfaceFor = (theme: CodeBlock["theme"]) => CODE_SURFACES[theme === "dark" ? "dark" : "light"];

export const CODE_FONT_STACK =
  '"Cascadia Code", "Cascadia Mono", "JetBrains Mono", "SF Mono", Menlo, Consolas, "DejaVu Sans Mono", monospace';
export const CODE_FONT_SIZE = 14;
export const CODE_LINE_HEIGHT = 22;
export const CODE_PADDING_X = 16;
export const CODE_PADDING_Y = 12;
export const CODE_GUTTER_GAP = 14;
export const CODE_RADIUS = 10;

/*
 * Palettes follow the Atom One Light and One Dark schemes: saturated, clearly
 * separated hues for keywords, strings, numbers, functions and types, with
 * comments de-emphasized. Contrast against the block background is >= 4.5:1
 * for body text and >= 3:1 for comments.
 */
export const CODE_SURFACES = {
  light: { background: "#fafafa", border: "#e3e4e8", gutter: "#a0a1a7", divider: "#ececef", caret: "#526fff", selection: "#526fff33" },
  dark: { background: "#282c34", border: "#3a3f4b", gutter: "#636d83", divider: "#333842", caret: "#528bff", selection: "#528bff44" },
};

type Style = { color: [string, string]; italic?: boolean; bold?: boolean };
const PALETTE: Record<string, Style> = {
  default: { color: ["#383a42", "#abb2bf"] },
  keyword: { color: ["#a626a4", "#c678dd"] },
  doctag: { color: ["#a626a4", "#c678dd"] },
  "built_in": { color: ["#c18401", "#e5c07b"] },
  type: { color: ["#c18401", "#e5c07b"] },
  "title.class": { color: ["#c18401", "#e5c07b"] },
  "title.class.inherited": { color: ["#c18401", "#e5c07b"] },
  literal: { color: ["#0184bb", "#56b6c2"] },
  number: { color: ["#986801", "#d19a66"] },
  string: { color: ["#50a14f", "#98c379"] },
  regexp: { color: ["#50a14f", "#98c379"] },
  "char.escape": { color: ["#0184bb", "#56b6c2"] },
  subst: { color: ["#e45649", "#e06c75"] },
  comment: { color: ["#a0a1a7", "#7f848e"], italic: true },
  quote: { color: ["#a0a1a7", "#7f848e"], italic: true },
  title: { color: ["#4078f2", "#61afef"] },
  "title.function": { color: ["#4078f2", "#61afef"] },
  "title.function.invoke": { color: ["#4078f2", "#61afef"] },
  params: { color: ["#383a42", "#abb2bf"] },
  attr: { color: ["#986801", "#d19a66"] },
  attribute: { color: ["#50a14f", "#98c379"] },
  property: { color: ["#e45649", "#e06c75"] },
  variable: { color: ["#e45649", "#e06c75"] },
  "variable.language": { color: ["#e45649", "#e06c75"], italic: true },
  "variable.constant": { color: ["#986801", "#d19a66"] },
  "template-variable": { color: ["#e45649", "#e06c75"] },
  meta: { color: ["#4078f2", "#61afef"] },
  "meta.keyword": { color: ["#a626a4", "#c678dd"] },
  "meta.string": { color: ["#50a14f", "#98c379"] },
  operator: { color: ["#0184bb", "#56b6c2"] },
  punctuation: { color: ["#383a42", "#abb2bf"] },
  symbol: { color: ["#0184bb", "#56b6c2"] },
  bullet: { color: ["#4078f2", "#61afef"] },
  link: { color: ["#4078f2", "#61afef"] },
  tag: { color: ["#e45649", "#e06c75"] },
  name: { color: ["#e45649", "#e06c75"] },
  "selector-tag": { color: ["#e45649", "#e06c75"] },
  "selector-class": { color: ["#986801", "#d19a66"] },
  "selector-id": { color: ["#4078f2", "#61afef"] },
  "selector-pseudo": { color: ["#0184bb", "#56b6c2"] },
  section: { color: ["#e45649", "#e06c75"], bold: true },
  strong: { color: ["#986801", "#d19a66"], bold: true },
  emphasis: { color: ["#a626a4", "#c678dd"], italic: true },
  addition: { color: ["#50a14f", "#98c379"] },
  deletion: { color: ["#e45649", "#e06c75"] },
};

export type Token = { text: string; syntax: string };

function tokenStyle(token: Token): Style {
  let key = token.syntax;
  // "title.function.invoke" → "title.function" → "title" until a style matches.
  while (key && !PALETTE[key]) key = key.includes(".") ? key.slice(0, key.lastIndexOf(".")) : "";
  return PALETTE[key] ?? PALETTE.default;
}

export function tokenColor(token: Token, theme: CodeBlock["theme"]) {
  return tokenStyle(token).color[paletteIndex(theme)];
}

export function tokenFontStyle(token: Token) {
  const style = tokenStyle(token);
  return { fontStyle: style.italic ? "italic" : undefined, fontWeight: style.bold ? 700 : undefined };
}

export function getCode(element: ExcalidrawElement): CodeBlock | undefined {
  const code = element.type === "image" ? element.customData?.exgalidrawCode : undefined;
  if (code && typeof code.source === "string" && Object.hasOwn(languages, code.language)) {
    return {
      source: code.source, language: code.language,
      annotations: Array.isArray(code.annotations)
        ? code.annotations.filter((note: Annotation) => validAnnotation(note, code.source.length)) : undefined,
      theme: code.theme === "dark" || code.theme === "light" ? code.theme : "auto",
      lineNumbers: code.lineNumbers !== false,
      minWidth: Number.isSafeInteger(code.minWidth) && code.minWidth > 0 ? code.minWidth : undefined,
      minRows: Number.isSafeInteger(code.minRows) && code.minRows > 0 ? code.minRows : undefined,
    };
  }
}

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', "#x27": "'" };

export function codeTokens(code: CodeBlock): Token[] {
  if (code.language === "text") return [{ text: code.source, syntax: "default" }];
  const { value } = hljs.highlight(code.source, { language: code.language, ignoreIllegals: true });
  // The result holds only <span class="…">, </span> and five escaped characters.
  // Reading it directly is several times faster than building a document per keystroke.
  const tokens: Token[] = [];
  const scopes = ["default"];
  for (const [part] of value.matchAll(/<[^>]*>|[^<]+/g)) {
    if (part === "</span>") scopes.pop();
    else if (part[0] !== "<") {
      tokens.push({ text: part.replace(/&(amp|lt|gt|quot|#x27);/g, (_, name: keyof typeof ENTITIES) => ENTITIES[name]), syntax: scopes.at(-1)! });
    } else {
      // highlight.js marks sub-scopes with trailing underscores: "hljs-title function_".
      const names = /class="([^"]*)"/.exec(part)?.[1].split(" ") ?? [];
      const scope = names.find((name) => name.startsWith("hljs-"));
      const modifiers = names.filter((name) => name.endsWith("_")).map((name) => name.slice(0, -1));
      scopes.push(scope ? [scope.slice(5), ...modifiers].join(".") : scopes.at(-1)!);
    }
  }
  return tokens;
}

/**
 * Parses a Markdown-style fence typed into a text element ("```py" on the
 * first line). Returns the language and body, or undefined if the text is not
 * a fence.
 */
export function parseFence(text: string): { language: CodeBlock["language"]; source: string } | undefined {
  const match = /^```([^\n`]*)\n?([\s\S]*?)\n?(?:```\s*)?$/.exec(text.trimStart());
  if (!match) return;
  const language = match[1].trim() ? resolveLanguage(match[1]) : "python";
  // A fence without any code would become an invisible, blank block.
  if (!language || !match[2].trim()) return;
  // Prose after the closing fence is not code. Leave such a text box alone.
  if (/^```\s*$/m.test(match[2])) return;
  return { language, source: match[2] };
}

export function toPlainText(element: ExcalidrawElement, source: string) {
  const [text] = convertToExcalidrawElements([{
    id: element.id, type: "text", text: source || " ", x: element.x, y: element.y,
    angle: element.angle, groupIds: [...element.groupIds], frameId: element.frameId,
    locked: element.locked, fontFamily: 3,
  }], { regenerateIds: false });
  const customData: Record<string, unknown> = { ...element.customData };
  delete customData.exgalidrawCode;
  delete customData.exgalidrawCodeWidth;
  return { ...text, originalText: source, index: element.index, version: element.version + 1, customData };
}

export function expandTabs(line: string) {
  let column = 0;
  return Array.from(line, (character) => {
    if (character === "\t") {
      const spaces = 4 - column % 4;
      column += spaces;
      return " ".repeat(spaces);
    }
    column++;
    return character;
  }).join("");
}

let measureContext: CanvasRenderingContext2D | undefined;
function measure(font: string) {
  measureContext ??= document.createElement("canvas").getContext("2d")!;
  measureContext.font = `${CODE_FONT_SIZE}px ${font}`;
  return measureContext;
}

// Typing changes one line at a time, so the widths of all other lines are reused.
const widths = new Map<string, Map<string, number>>();
function lineWidth(line: string, font: string) {
  let known = widths.get(font);
  if (!known || known.size > 20_000) widths.set(font, known = new Map());
  let width = known.get(line);
  if (width === undefined) known.set(line, width = measure(font).measureText(expandTabs(line)).width);
  return width;
}
// A font that finishes loading invalidates everything measured with its fallback.
if (typeof document !== "undefined") document.fonts?.addEventListener?.("loadingdone", () => widths.clear());

export function codeMetrics(code: CodeBlock, font: string) {
  const context = measure(font);
  const lines = code.source.split(/\r\n?|\n/);
  const digits = context.measureText("0".repeat(Math.max(2, String(lines.length).length))).width;
  // Gutter: numbers right-aligned before a divider; code starts after a gap.
  const gutter = code.lineNumbers ? Math.ceil(CODE_PADDING_X * .75 + digits + CODE_GUTTER_GAP) : 0;
  let origin = code.lineNumbers ? gutter + CODE_GUTTER_GAP : CODE_PADDING_X;
  const contentWidth = lines.reduce((longest, line) => Math.max(longest, lineWidth(line, font)), 0);
  const placeNotes = () => code.annotations?.length
    ? noteLayout(code.annotations, lines, text => context.measureText(expandTabs(text)).width,
      origin, CODE_PADDING_Y, CODE_LINE_HEIGHT)
    : { labels: [], marks: [] };
  let notes = placeNotes();
  // Reserve room to the left of short selections so even a long caption stays centered.
  const inset = notes.labels.reduce((max, label) => Math.max(max, origin - label.x), 0);
  if (inset > 0) {
    origin += Math.ceil(inset);
    notes = placeNotes();
  }
  const right = notes.labels.reduce((max, label) => Math.max(max, label.x + label.width), origin + contentWidth);
  return {
    notes,
    width: Math.ceil(Math.max(160, code.minWidth ?? 0, right + CODE_PADDING_X)),
    height: CODE_PADDING_Y * 2 + Math.max(lines.length, code.minRows ?? 0) * CODE_LINE_HEIGHT,
    gutter,
    origin,
  };
}

export function splitLines(code: CodeBlock) {
  const lines: Token[][] = [[]];
  for (const token of codeTokens(code)) {
    token.text.replace(/\r\n?/g, "\n").split("\n").forEach((text, index) => {
      if (index) lines.push([]);
      if (text) lines.at(-1)!.push({ ...token, text });
    });
  }
  return lines;
}

/** XML cannot hold control characters, such as the escapes in pasted terminal output. Show their symbols. */
export function printable(text: string) {
  // eslint-disable-next-line no-control-regex
  return text.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, (character) => String.fromCharCode(0x2400 + character.charCodeAt(0)))
    .replace(/[\x7f\ufffe\uffff]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, "\ufffd");
}

const escapeXml = (text: string) => printable(text).replace(/[&<>"]/g, (character) =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[character]!);

function toBase64(text: string) {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  for (let index = 0; index < bytes.length; index += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  }
  return btoa(binary);
}

/**
 * Renders a code block as a vector SVG so it stays sharp at every zoom level.
 * SVG images cannot use fonts registered in the document, so this path is used
 * only with the system monospace stack.
 */
function renderSvg(code: CodeBlock, font: string) {
  const { width, height, gutter, origin, notes } = codeMetrics(code, font);
  const surface = surfaceFor(code.theme);
  const lines = splitLines(code);
  const rows = lines.map((line, index) => {
    const y = CODE_PADDING_Y + (index + .5) * CODE_LINE_HEIGHT - (notes.marks.length ? 3 : 0);
    let consumed = "";
    const spans = line.map((token) => {
      const prefix = expandTabs(consumed).length;
      consumed += token.text;
      const text = expandTabs(consumed).slice(prefix);
      const style = tokenStyle(token);
      // Spaces become no-break spaces: SVG text collapses runs of ordinary spaces.
      return `<tspan fill="${tokenColor(token, code.theme)}"${style.italic ? ' font-style="italic"' : ""}${style.bold ? ' font-weight="700"' : ""}>${escapeXml(text).replace(/ /g, "\u00a0")}</tspan>`;
    }).join("");
    const number = code.lineNumbers
      ? `<text x="${gutter - CODE_GUTTER_GAP * .7}" y="${y}" text-anchor="end" fill="${surface.gutter}">${index + 1}</text>`
      : "";
    return `${number}<text x="${origin}" y="${y}">${spans}</text>`;
  }).join("");
  const divider = code.lineNumbers
    ? `<line x1="${gutter}" y1="0" x2="${gutter}" y2="${height}" stroke="${surface.divider}"/>`
    : "";
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">` +
    `<rect x=".5" y=".5" width="${width - 1}" height="${height - 1}" rx="${CODE_RADIUS}" fill="${surface.background}" stroke="${surface.border}"/>` +
    divider +
    notes.marks.map(({ path, note }) => note.mark === "outline"
      ? `<path d="${path}" fill="none" stroke="${note.ink}" stroke-width="${note.stroke}" stroke-linejoin="round"/>`
      : `<path d="${path}" fill="${note.ink}" opacity="${note.opacity / 100}"/>`).join("") +
    notes.labels.map(({ note, x, y, width }) =>
      `<image x="${x}" y="${y - 6}" width="${width}" height="12" href="${labelImage(note, width)}"/>`).join("") +
    `<g font-family="${escapeXml(font)}" font-size="${CODE_FONT_SIZE}" dominant-baseline="central" style="font-variant-ligatures:none">${rows}</g></svg>`;
  return {
    width, height, dataURL: `data:image/svg+xml;base64,${toBase64(svg)}`,
    mimeType: code.theme === "auto" ? ADAPTIVE_SVG : FIXED_SVG,
  };
}

/** Raster fallback for custom code fonts, which only the document can load. */
function renderPng(code: CodeBlock, font: string) {
  const { width, height, gutter, origin, notes } = codeMetrics(code, font);
  const surface = surfaceFor(code.theme);
  if (width > 8192 || height > 8192 || width * height > 8_000_000) {
    throw new Error("This snippet is too large for one canvas block. Split it into smaller blocks.");
  }
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d")!;
  const scale = Math.min(3, 8192 / width, 8192 / height, Math.sqrt(24_000_000 / (width * height)));
  canvas.width = Math.ceil(width * scale);
  canvas.height = Math.ceil(height * scale);
  ctx.scale(scale, scale);
  ctx.beginPath();
  ctx.roundRect(.5, .5, width - 1, height - 1, CODE_RADIUS);
  ctx.fillStyle = surface.background;
  ctx.fill();
  ctx.strokeStyle = surface.border;
  ctx.stroke();
  if (code.lineNumbers) {
    ctx.beginPath();
    ctx.moveTo(gutter + .5, 1);
    ctx.lineTo(gutter + .5, height - 1);
    ctx.strokeStyle = surface.divider;
    ctx.stroke();
  }
  ctx.save();
  ctx.lineJoin = "round";
  for (const { path, note } of notes.marks) {
    ctx.globalAlpha = note.mark === "outline" ? 1 : note.opacity / 100;
    ctx.strokeStyle = ctx.fillStyle = note.ink;
    ctx.lineWidth = note.stroke;
    if (note.mark === "outline") ctx.stroke(new Path2D(path));
    else ctx.fill(new Path2D(path));
  }
  ctx.restore();
  for (const { note, x, y } of notes.labels) paintNote(ctx, note, x, y);
  ctx.textBaseline = "middle";
  splitLines(code).forEach((line, index) => {
    const y = CODE_PADDING_Y + (index + .5) * CODE_LINE_HEIGHT - (notes.marks.length ? 3 : 0);
    if (code.lineNumbers) {
      ctx.font = `${CODE_FONT_SIZE}px ${font}`;
      ctx.textAlign = "right";
      ctx.fillStyle = surface.gutter;
      ctx.fillText(String(index + 1), gutter - CODE_GUTTER_GAP * .7, y);
      ctx.textAlign = "left";
    }
    let consumed = "";
    for (const token of line) {
      const style = tokenStyle(token);
      ctx.font = `${style.italic ? "italic " : ""}${style.bold ? "700 " : ""}${CODE_FONT_SIZE}px ${font}`;
      ctx.fillStyle = tokenColor(token, code.theme);
      const prefix = expandTabs(consumed);
      consumed += token.text;
      ctx.fillText(printable(expandTabs(consumed).slice(prefix.length)), origin + measure(font).measureText(prefix).width, y);
    }
  });
  return { width, height, dataURL: canvas.toDataURL("image/png"), mimeType: "image/png" as const };
}

export function codeScale(element: ExcalidrawElement) {
  const natural = element.customData?.exgalidrawCodeWidth;
  return getCode(element) && typeof natural === "number" && natural > 0 ? element.width / natural : 1;
}

export function renderCode(element: ExcalidrawElement, code: CodeBlock, font = CODE_FONT_STACK) {
  if (code.source.length > 60_000) throw new Error("Split this snippet into smaller code blocks.");
  const rendered = font === CODE_FONT_STACK ? renderSvg(code, font) : renderPng(code, font);
  const scale = codeScale(element);
  const fileId = crypto.randomUUID() as FileId;
  const file: BinaryFileData = {
    id: fileId,
    dataURL: rendered.dataURL as BinaryFileData["dataURL"],
    mimeType: rendered.mimeType as BinaryFileData["mimeType"],
    created: Date.now(),
  };
  const [image] = convertToExcalidrawElements([{
    id: element.id, type: "image", x: element.x, y: element.y,
    width: rendered.width * scale, height: rendered.height * scale,
    angle: element.angle, groupIds: [...element.groupIds], frameId: element.frameId,
    locked: element.locked, fileId, status: "saved",
  }], { regenerateIds: false });
  return {
    file,
    image: {
      ...image, index: element.index, version: element.version + 1,
      customData: { ...element.customData, exgalidrawCode: code, exgalidrawCodeWidth: rendered.width },
    },
  };
}
