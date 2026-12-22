import { BRIDGE_PORTS } from "excali-shared";

/**
 * Shared daemon probe for the shell (options daemon-stop pill).
 *
 * The cheap HTTP /health probe renders running/stopped on the Options page;
 * the popup no longer carries an agent-status indicator.
 */
/** HTTP /health probe across the fixed bridge port range (options daemon pill). */
const PROBE_TIMEOUT_MS = 1500;

export async function probeDaemonHealth(): Promise<{
  ok: boolean;
  port: number | null;
}> {
  for (const port of BRIDGE_PORTS) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);
    try {
      const res = await fetch(`http://127.0.0.1:${port}/health`, {
        signal: controller.signal,
      });
      if (!res.ok) continue;
      const body = (await res.json()) as { ok?: unknown };
      if (body?.ok === true) return { ok: true, port };
    } catch {
      // connection refused / timeout / non-JSON body — try the next port
    } finally {
      clearTimeout(timer);
    }
  }
  return { ok: false, port: null };
}
