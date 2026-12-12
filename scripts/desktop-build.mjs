// Builds the web editor for the desktop shell (root-relative base, fully offline), then packs it with Tauri.
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const run = (command, cwd, env = {}) => {
  const result = spawnSync(command, { cwd, shell: true, stdio: "inherit", env: { ...process.env, ...env } });
  if (result.status !== 0) process.exit(result.status ?? 1);
};
run("pnpm build", root, { EXGALIDRAW_BASE: "/" });
run("pnpm exec tauri build", `${root}packages/desktop`);
