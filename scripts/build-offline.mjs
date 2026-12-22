import { createHash } from "node:crypto";
import { copyFile, readdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const directory = fileURLToPath(new URL("../packages/page/dist/", import.meta.url));
await Promise.all(["LICENSE", "LICENSE.excalidraw"].map((name) =>
  copyFile(new URL(`../${name}`, import.meta.url), join(directory, name)),
));
const publicFiles = (await readdir(directory, { recursive: true, withFileTypes: true }))
  .filter((entry) => entry.isFile())
  .map((entry) => join(entry.parentPath, entry.name).slice(directory.length).replaceAll("\\", "/"))
  .filter((path) => /\.(?:html|js|css|woff2?|ttf|wasm|webmanifest|png|svg|ico)$/.test(path) && path !== "sw.js")
  .sort();
const hash = createHash("sha256");
for (const file of publicFiles) {
  hash.update(file).update(await readFile(join(directory, file)));
}
const cacheName = `exgalidraw:${hash.digest("hex").slice(0, 16)}:`;
await writeFile(join(directory, "sw.js"), `
const cachePrefix = "exgalidraw:";
const cacheName = ${JSON.stringify(cacheName)} + self.registration.scope;
const urls = ${JSON.stringify(publicFiles)};

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(cacheName).then((cache) => cache.addAll(urls.map((url) =>
    new Request(new URL(url, self.registration.scope), { cache: "no-cache" })
  ))));
});
self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) {
      if (key.startsWith(cachePrefix) && key.endsWith(self.registration.scope) && key !== cacheName) {
        await caches.delete(key);
      }
    }
    await self.clients.claim();
  })());
});
self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET" || !request.url.startsWith(self.registration.scope)) return;
  event.respondWith((async () => {
    const cache = await caches.open(cacheName);
    if (request.mode === "navigate") {
      const stored = await cache.match("index.html", { ignoreVary: true });
      const online = fetch(request, { cache: "no-cache" });
      if (!stored) return online;
      // A weak connection must not hold up an app that is stored on the device.
      const waited = new Promise((resolve) => setTimeout(resolve, 2500));
      const answer = await Promise.race([online.catch(() => undefined), waited]);
      return answer?.ok ? answer : stored;
    }
    return (await cache.match(request, { ignoreSearch: true, ignoreVary: true })) ?? fetch(request);
  })());
});
`);
