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

export function getCode(element: ExcalidrawElement) {
  const code = element.type === "image" ? element.customData?.exgalidrawCode : undefined;
  if (code && typeof code.source === "string" && Object.hasOwn(languages, code.language)) {
    return code as CodeBlock;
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

export async function renderCode(element: ExcalidrawElement, code: CodeBlock, font = "monospace") {
  if (code.source.length > 40_000) throw new Error("Split this snippet into smaller code blocks.");
  const lines: Token[][] = [[]];
  for (const token of codeTokens(code)) {
    token.text.replace(/\r\n?/g, "\n").split("\n").forEach((text, index) => {
      if (index) lines.push([]);
      lines.at(-1)!.push({ ...token, text: text.replace(/\t/g, "    ") });
    });
  }
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d")!;
  const fontStyle = `14px ${font}`;
  ctx.font = fontStyle;
  const dark = code.theme === "dark";
  const gutter = code.lineNumbers ? 22 + Math.max(2, String(lines.length).length) * 10 : 14;
  const width = Math.ceil(Math.max(280, ...lines.map((line) =>
    ctx.measureText(line.map(({ text }) => text).join("")).width + gutter + 18,
  )));
  const height = 48 + lines.length * 21;
  if (width > 8192 || height > 8192 || width * height > 8_000_000) {
    throw new Error("This snippet is too large for one canvas block. Split it into smaller blocks.");
  }
  const scale = Math.min(2, 8192 / width, 8192 / height, Math.sqrt(16_000_000 / (width * height)));
  canvas.width = Math.ceil(width * scale);
  canvas.height = Math.ceil(height * scale);
  ctx.scale(scale, scale);
  ctx.beginPath();
  ctx.roundRect(.5, .5, width - 1, height - 1, 8);
  ctx.fillStyle = dark ? "#192332" : "#f8fafc";
  ctx.fill();
  ctx.strokeStyle = dark ? "#3d5068" : "#c7d3e0";
  ctx.stroke();
  ctx.fillStyle = dark ? "#bccce0" : "#465b70";
  ctx.font = "600 11px system-ui";
  ctx.fillText(languages[code.language], 14, 20);
  ctx.beginPath();
  ctx.moveTo(0, 29.5);
  ctx.lineTo(width, 29.5);
  ctx.stroke();
  ctx.font = fontStyle;
  lines.forEach((line, index) => {
    const y = 49 + index * 21;
    if (code.lineNumbers) {
      ctx.textAlign = "right";
      ctx.fillStyle = dark ? "#a7b6ca" : "#586779";
      ctx.fillText(String(index + 1), gutter - 12, y);
      ctx.textAlign = "left";
    }
    let x = gutter;
    for (const token of line) {
      ctx.fillStyle = tokenColor(token, code.theme);
      ctx.fillText(token.text, x, y);
      x += ctx.measureText(token.text).width;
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
