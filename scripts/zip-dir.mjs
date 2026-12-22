// Zips the contents of a directory (paths relative to its root) using an already-installed zip library.
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, relative, resolve } from "node:path";

const [sourceArg, outputArg] = process.argv.slice(2);
if (!sourceArg || !outputArg) {
  console.error("usage: node scripts/zip-dir.mjs <source-dir> <output.zip>");
  process.exit(1);
}
const sourceDir = resolve(process.cwd(), sourceArg);
const outputZip = resolve(process.cwd(), outputArg);
if (!existsSync(sourceDir) || !statSync(sourceDir).isDirectory()) {
  console.error(`zip-dir: source directory not found: ${sourceDir}`);
  process.exit(1);
}

const candidates = [
  new URL("../packages/page/package.json", import.meta.url),
  new URL("../packages/local/package.json", import.meta.url),
  new URL("../package.json", import.meta.url),
];
let JSZip = null;
for (const candidate of candidates) {
  try {
    JSZip = createRequire(candidate)("jszip");
    break;
  } catch {
    // try the next installed package
  }
}
if (!JSZip) {
  console.error("zip-dir: no installed zip library (jszip) is resolvable — run `pnpm install` first.");
  process.exit(1);
}

const zip = new JSZip();
const walk = (dir, prefix) => {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      zip.folder(rel);
      walk(full, rel);
    } else if (entry.isFile()) {
      zip.file(rel, readFileSync(full));
    }
  }
};
walk(sourceDir, "");

const buffer = await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
mkdirSync(dirname(outputZip), { recursive: true });
writeFileSync(outputZip, buffer);
console.log(`zip-dir: wrote ${relative(process.cwd(), outputZip)} (${buffer.length} bytes)`);
