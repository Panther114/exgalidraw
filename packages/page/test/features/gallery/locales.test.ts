import { describe, expect, test } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { resources } from "@/locales/locales";

const galleryDir = resolve(process.cwd(), "src/features/gallery");

function collectSourceFiles(dir: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(dir)) {
    const fullPath = join(dir, entry);
    if (statSync(fullPath).isDirectory()) {
      files.push(...collectSourceFiles(fullPath));
    } else if (/\.(ts|tsx)$/.test(entry)) {
      files.push(fullPath);
    }
  }
  return files;
}

function collectLiteralTranslationKeys(): string[] {
  const keys = new Set<string>();
  const pattern =
    /\bt\(\s*(?:"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'|`([^`$]*)`)/g;

  for (const file of collectSourceFiles(galleryDir)) {
    const source = readFileSync(file, "utf8");
    for (const match of source.matchAll(pattern)) {
      const key = match[1] ?? match[2] ?? match[3];
      if (key) keys.add(key);
    }
  }
  return [...keys];
}

describe("gallery locale keys", () => {
  const keys = collectLiteralTranslationKeys();
  const locales = [
    ["en", resources.en.translation],
    ["zh-CN", resources["zh-CN"].translation],
  ] as const;

  test("collects literal translation keys from gallery components", () => {
    expect(keys.length).toBeGreaterThan(0);
  });

  for (const [locale, translations] of locales) {
    test(`every literal t() key in features/gallery exists in ${locale}`, () => {
      const missing = keys.filter(
        (key) => !Object.prototype.hasOwnProperty.call(translations, key)
      );
      expect(missing).toEqual([]);
    });

    test(`${locale} defines slide and collab trust keys`, () => {
      for (const key of [
        "Slide Previous",
        "Slide Next",
        "CollabTrustConnect",
        "Failed to create collection",
        "Failed to rename collection",
        "Failed to delete collection",
      ]) {
        expect(translations).toHaveProperty(key);
      }
    });
  }
});
