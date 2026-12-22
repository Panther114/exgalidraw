// Synchronizes the root package.json version to workspace packages and the desktop Tauri/Cargo metadata.
// Usage: node scripts/sync-version.mjs [--check]
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const checkOnly = process.argv.slice(2).includes("--check");
let drift = false;

const rel = (file) => relative(root, file).replaceAll("\\", "/");

function readJson(file) {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    throw new Error(`failed to parse ${rel(file)}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

function updateJsonVersion(file, newVersion) {
  if (!existsSync(file)) return;
  const text = readFileSync(file, "utf8");
  const parsed = readJson(file);
  if (typeof parsed.version !== "string") {
    throw new Error(`${rel(file)} has no top-level "version" string`);
  }
  if (parsed.version === newVersion) {
    console.log(`sync-version: ${rel(file)} already synchronized`);
    return;
  }
  if (checkOnly) {
    drift = true;
    console.error(`sync-version: DRIFT ${rel(file)} (${parsed.version} -> ${newVersion})`);
    return;
  }
  const pattern = /^([ \t]*"version"[ \t]*:[ \t]*")([^"]*)(")/m;
  if (!pattern.test(text)) throw new Error(`no "version" property found in ${rel(file)}`);
  const updated = text.replace(pattern, (_match, prefix, _old, suffix) => `${prefix}${newVersion}${suffix}`);
  if (readJsonText(updated, file).version !== newVersion) {
    throw new Error(`failed to update the top-level "version" property in ${rel(file)}`);
  }
  writeFileSync(file, updated);
  console.log(`sync-version: synchronized ${rel(file)} to ${newVersion}`);
}

function readJsonText(text, file) {
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new Error(`failed to parse ${rel(file)}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

function splitLines(text) {
  return text.split(/(?<=\n)/);
}

function stripLineEnding(line) {
  return line.replace(/\r?\n$/, "");
}

function processCargoToml(file, newVersion) {
  if (!existsSync(file)) return null;
  const text = readFileSync(file, "utf8");
  const lines = splitLines(text);
  const start = lines.findIndex((line) => stripLineEnding(line).trim() === "[package]");
  if (start < 0) throw new Error(`${rel(file)} has no [package] section`);
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i++) {
    if (/^\[.*\]\s*$/.test(stripLineEnding(lines[i]).trim())) {
      end = i;
      break;
    }
  }
  let name = null;
  let versionIndex = -1;
  let oldVersion = null;
  for (let i = start + 1; i < end; i++) {
    const line = stripLineEnding(lines[i]);
    const nameMatch = line.match(/^[ \t]*name[ \t]*=[ \t]*"([^"]*)"/);
    if (nameMatch) name = nameMatch[1];
    const versionMatch = line.match(/^[ \t]*version[ \t]*=[ \t]*"([^"]*)"/);
    if (versionMatch) {
      versionIndex = i;
      oldVersion = versionMatch[1];
    }
  }
  if (versionIndex < 0 || oldVersion === null) throw new Error(`${rel(file)} has no [package] version`);
  if (oldVersion === newVersion) {
    console.log(`sync-version: ${rel(file)} already synchronized`);
  } else if (checkOnly) {
    drift = true;
    console.error(`sync-version: DRIFT ${rel(file)} (${oldVersion} -> ${newVersion})`);
  } else {
    lines[versionIndex] = lines[versionIndex].replace(
      /^([ \t]*version[ \t]*=[ \t]*")([^"]*)(")/,
      (_match, prefix, _old, suffix) => `${prefix}${newVersion}${suffix}`,
    );
    writeFileSync(file, lines.join(""));
    console.log(`sync-version: synchronized ${rel(file)} to ${newVersion}`);
  }
  return name;
}

function processCargoLock(file, packageName, newVersion) {
  if (!packageName || !existsSync(file)) return;
  const text = readFileSync(file, "utf8");
  const lines = splitLines(text);
  const starts = [];
  for (let i = 0; i < lines.length; i++) {
    if (stripLineEnding(lines[i]).trim() === "[[package]]") starts.push(i);
  }
  for (let b = 0; b < starts.length; b++) {
    const start = starts[b];
    const end = b + 1 < starts.length ? starts[b + 1] : lines.length;
    let name = null;
    let versionIndex = -1;
    let oldVersion = null;
    for (let i = start + 1; i < end; i++) {
      const line = stripLineEnding(lines[i]);
      const nameMatch = line.match(/^[ \t]*name[ \t]*=[ \t]*"([^"]*)"/);
      if (nameMatch) name = nameMatch[1];
      const versionMatch = line.match(/^[ \t]*version[ \t]*=[ \t]*"([^"]*)"/);
      if (versionMatch) {
        versionIndex = i;
        oldVersion = versionMatch[1];
      }
    }
    if (name !== packageName || versionIndex < 0 || oldVersion === null) continue;
    if (oldVersion === newVersion) {
      console.log(`sync-version: ${rel(file)} (${packageName}) already synchronized`);
    } else if (checkOnly) {
      drift = true;
      console.error(`sync-version: DRIFT ${rel(file)} (${packageName}: ${oldVersion} -> ${newVersion})`);
    } else {
      lines[versionIndex] = lines[versionIndex].replace(
        /^([ \t]*version[ \t]*=[ \t]*")([^"]*)(")/,
        (_match, prefix, _old, suffix) => `${prefix}${newVersion}${suffix}`,
      );
      writeFileSync(file, lines.join(""));
      console.log(`sync-version: synchronized ${rel(file)} (${packageName}) to ${newVersion}`);
    }
    return;
  }
}

try {
  const rootPackage = join(root, "package.json");
  if (!existsSync(rootPackage)) {
    console.error(`sync-version: root package.json not found at ${rel(rootPackage)}`);
    process.exit(1);
  }
  const rootVersion = readJson(rootPackage).version;
  if (typeof rootVersion !== "string" || rootVersion === "") {
    console.error(`sync-version: root package.json has no version`);
    process.exit(1);
  }

  const packagesDir = join(root, "packages");
  if (existsSync(packagesDir)) {
    const workspaceDirs = readdirSync(packagesDir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && entry.name !== "node_modules" && !entry.name.startsWith("."))
      .map((entry) => entry.name)
      .sort();
    for (const name of workspaceDirs) {
      const packageJson = join(packagesDir, name, "package.json");
      if (existsSync(packageJson)) updateJsonVersion(packageJson, rootVersion);
    }
  }

  const srcTauri = join(root, "packages", "desktop", "src-tauri");
  updateJsonVersion(join(srcTauri, "tauri.conf.json"), rootVersion);
  const cargoPackageName = processCargoToml(join(srcTauri, "Cargo.toml"), rootVersion);
  processCargoLock(join(srcTauri, "Cargo.lock"), cargoPackageName, rootVersion);

  if (checkOnly && drift) process.exit(1);
} catch (error) {
  console.error(`sync-version: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
}
