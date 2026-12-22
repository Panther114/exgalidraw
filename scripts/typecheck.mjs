// Runs every package typecheck and exits non-zero if any package fails.
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const commands = [
  ["shared", "pnpm --filter ./packages/shared typecheck"],
  ["page", "pnpm --filter ./packages/page exec tsc -p tsconfig.json --noEmit"],
  ["local", "pnpm --filter ./packages/local exec tsc -p tsconfig.json --noEmit"],
  ["collab-core", "pnpm --filter ./packages/collab-core typecheck"],
  ["collab-relay", "pnpm --filter ./packages/collab-relay typecheck"],
];

const failures = [];
for (const [name, command] of commands) {
  console.log(`\n[typecheck] ${name}`);
  const result = spawnSync(command, {
    cwd: root,
    shell: true,
    stdio: "inherit",
  });
  if (result.error) {
    console.error(`[typecheck] ${name}: failed to start pnpm (${result.error.message})`);
    failures.push(name);
  } else if (result.status !== 0) {
    failures.push(name);
  }
}

if (failures.length > 0) {
  console.error(`[typecheck] FAIL — ${failures.join(", ")}`);
  process.exit(1);
}
console.log("\n[typecheck] PASS — all packages");
