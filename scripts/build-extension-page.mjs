// Builds the editor in extension mode (BUILD_FOR_EXTENSION=1) into packages/local/public/editor.
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const pageDir = fileURLToPath(new URL("../packages/page/", import.meta.url));
const result = spawnSync("pnpm exec vite build --outDir=../local/public/editor --emptyOutDir", {
  cwd: pageDir,
  shell: true,
  stdio: "inherit",
  env: { ...process.env, BUILD_FOR_EXTENSION: "1" },
});
if (result.error) {
  console.error(`build-extension-page: failed to start pnpm (${result.error.message})`);
  process.exit(1);
}
if (result.status !== 0) process.exit(result.status ?? 1);
