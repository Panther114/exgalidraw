import { convertToExcalidrawElements } from "@excalidraw/excalidraw";
import type { ExcalidrawElement, FileId } from "@excalidraw/excalidraw/element/types";
import type { BinaryFileData } from "@excalidraw/excalidraw/types";
import hljs from "highlight.js/lib/core";
import python from "highlight.js/lib/languages/python";
import javascript from "highlight.js/lib/languages/javascript";
import typescript from "highlight.js/lib/languages/typescript";
import sql from "highlight.js/lib/languages/sql";
import bash from "highlight.js/lib/languages/bash";
import json from "highlight.js/lib/languages/json";
import xml from "highlight.js/lib/languages/xml";
import css from "highlight.js/lib/languages/css";

const grammars = { python, javascript, typescript, sql, bash, json, html: xml, css };
for (const [language, grammar] of Object.entries(grammars)) {
  hljs.registerLanguage(language, grammar);
}

export const languages = {
  python: "Python", javascript: "JavaScript", typescript: "TypeScript",
  sql: "SQL", bash: "Bash", json: "JSON", html: "HTML", css: "CSS", text: "Plain text",
};

export type CodeBlock = {
  source: string;
  language: keyof typeof languages;
  theme: "light" | "dark";
  lineNumbers: boolean;
};

export const CODE_FONT_SIZE = 14;
export const CODE_LINE_HEIGHT = 21;
export const CODE_PADDING = 10;
export const CODE_SURFACES = {
  light: { background: "#f6f8fa", border: "#d0d7de", gutter: "#57606a" },
  dark: { background: "#161b22", border: "#30363d", gutter: "#9da7b3" },
};

type Token = { text: string; syntax: string };
const TOKEN_COLORS: Record<string, [string, string]> = {
  keyword: ["#754bb4", "#c7a7f8"], built_in: ["#7c5100", "#ffd687"],
  string: ["#096d50", "#83dab5"], number: ["#a33c29", "#ffac91"],
  comment: ["#586779", "#a7b6ca"], title: ["#11579c", "#8fcaff"],
  literal: ["#a33c29", "#ffac91"], attr: ["#11579c", "#8fcaff"],
  meta: ["#7c5100", "#ffd687"], type: ["#11579c", "#8fcaff"],
  variable: ["#95366b", "#f6abd3"], default: ["#263247", "#e5ecfa"],
};

export function tokenColor(token: Token, theme: CodeBlock["theme"]) {
  return (TOKEN_COLORS[token.syntax] ?? TOKEN_COLORS.default)[theme === "dark" ? 1 : 0];
}

export function getCode(element: ExcalidrawElement): CodeBlock | undefined {
  const code = element.type === "image" ? element.customData?.exgalidrawCode : undefined;
  if (code && typeof code.source === "string" && Object.hasOwn(languages, code.language)) {
    return {
      source: code.source, language: code.language, theme: code.theme === "dark" ? "dark" : "light",
      lineNumbers: code.lineNumbers !== false,
    };
  }
}

export function codeTokens(code: CodeBlock): Token[] {
  if (code.language === "text") return [{ text: code.source, syntax: "default" }];
  const highlighted = hljs.highlight(code.source, { language: code.language, ignoreIllegals: true });
  const document = new DOMParser().parseFromString(highlighted.value, "text/html");
  const tokens: Token[] = [];
  const visit = (node: Node, inherited: string) => {
    if (node.nodeType === 3) {
      tokens.push({ text: node.textContent ?? "", syntax: inherited });
      return;
    }
    const syntax = node instanceof Element
      ? [...node.classList].find((name) => name.startsWith("hljs-"))?.slice(5) ?? inherited
      : inherited;
    node.childNodes.forEach((child) => visit(child, syntax));
  };
  visit(document.body, "default");
  return tokens;
}

export function toPlainText(element: ExcalidrawElement, source: string) {
  const [text] = convertToExcalidrawElements([{
    id: element.id, type: "text", text: source || " ", x: element.x, y: element.y,
    angle: element.angle, groupIds: [...element.groupIds], frameId: element.frameId,
    locked: element.locked, fontFamily: 3,
  }], { regenerateIds: false });
  const customData: Record<string, unknown> = { ...element.customData };
  delete customData.exgalidrawCode;
  return { ...text, originalText: source, index: element.index, version: element.version + 1, customData };
}

function expandTabs(line: string) {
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

export function codeMetrics(code: CodeBlock, font: string) {
  const context = document.createElement("canvas").getContext("2d")!;
  context.font = `${CODE_FONT_SIZE}px ${font}`;
  const lines = code.source.split(/\r\n?|\n/);
  const gutter = code.lineNumbers ? Math.ceil(context.measureText("0".repeat(String(lines.length).length)).width) + 20 : 0;
  const contentWidth = lines.reduce((longest, line) => Math.max(longest, context.measureText(expandTabs(line)).width), 0);
  return { width: Math.ceil(Math.max(100, gutter + contentWidth + CODE_PADDING * 2)),
    height: CODE_PADDING * 2 + lines.length * CODE_LINE_HEIGHT, gutter };
}

export function renderCode(element: ExcalidrawElement, code: CodeBlock, font = "monospace") {
  if (code.source.length > 40_000) throw new Error("Split this snippet into smaller code blocks.");
  const lines: Token[][] = [[]];
  for (const token of codeTokens(code)) {
    token.text.replace(/\r\n?/g, "\n").split("\n").forEach((text, index) => {
      if (index) lines.push([]);
      lines.at(-1)!.push({ ...token, text });
    });
  }
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d")!;
  const fontStyle = `${CODE_FONT_SIZE}px ${font}`;
  const { width, height, gutter } = codeMetrics(code, font);
  const surface = CODE_SURFACES[code.theme];
  if (width > 8192 || height > 8192 || width * height > 8_000_000) {
    throw new Error("This snippet is too large for one canvas block. Split it into smaller blocks.");
  }
  const scale = Math.min(2, 8192 / width, 8192 / height, Math.sqrt(16_000_000 / (width * height)));
  canvas.width = Math.ceil(width * scale);
  canvas.height = Math.ceil(height * scale);
  ctx.scale(scale, scale);
  ctx.beginPath();
  ctx.roundRect(.5, .5, width - 1, height - 1, 8);
  ctx.fillStyle = surface.background;
  ctx.fill();
  ctx.strokeStyle = surface.border;
  ctx.stroke();
  ctx.font = fontStyle;
  ctx.textBaseline = "middle";
  lines.forEach((line, index) => {
    const y = CODE_PADDING + (index + .5) * CODE_LINE_HEIGHT;
    if (code.lineNumbers) {
      ctx.textAlign = "right";
      ctx.fillStyle = surface.gutter;
      ctx.fillText(String(index + 1), gutter - 8, y);
      ctx.textAlign = "left";
    }
    const origin = gutter + CODE_PADDING;
    let consumed = "";
    for (const token of line) {
      ctx.fillStyle = tokenColor(token, code.theme);
      const prefix = expandTabs(consumed);
      consumed += token.text;
      ctx.fillText(expandTabs(consumed).slice(prefix.length), origin + ctx.measureText(prefix).width, y);
    }
  });
  const fileId = crypto.randomUUID() as FileId;
  const file: BinaryFileData = {
    id: fileId,
    dataURL: canvas.toDataURL("image/png") as BinaryFileData["dataURL"],
    mimeType: "image/png",
    created: Date.now(),
  };
  const [image] = convertToExcalidrawElements([{
    id: element.id, type: "image", x: element.x, y: element.y, width, height,
    angle: element.angle, groupIds: [...element.groupIds], frameId: element.frameId,
    locked: element.locked, fileId, status: "saved",
  }], { regenerateIds: false });
  return {
    file,
    image: {
      ...image, index: element.index, version: element.version + 1,
      customData: { ...element.customData, exgalidrawCode: code },
    },
  };
}
