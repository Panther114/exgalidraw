import { PromiseWithResolver, type WithResolvers } from "./lib/utils";
import {
	AB_READY,
	AB_STATE,
	AB_ACTIVATE,
	AB_DEACTIVATE,
	AB_DISPLACED,
	AB_HEARTBEAT,
	AB_STATE_QUERY,
	AB_CANVAS_NAME,
	AB_BRIDGE_STOP_REQUEST,
	AB_MODE_CHANGED,
  AGENT_BRIDGE_STORAGE_KEY,
  AGENT_BRIDGE_DEFAULT_STORAGE,
  AGENT_BRIDGE_MODE_WS,
  type AgentBridgeStorage,
  type AgentBridgeStatePayload,
} from "excali-shared";

const openLocalEditor = () => {
  browser.tabs.create({ url: "editor/index.html?type=local" });
};

type PendingReady = WithResolvers<void>;
const pendingReadyByTab = new Map<number, PendingReady>();
let failureBadgeTimer: ReturnType<typeof setTimeout> | undefined;

const somethingWentWrong = () =>
  browser.i18n.getMessage("SomethingWentWrong") || "Something went wrong.";

const errorMessage = (error: unknown) =>
  error instanceof Error && error.message
    ? error.message
    : somethingWentWrong();

const showFailureBadge = (title: string) => {
  try {
    void Promise.resolve(
      browser.action.setBadgeBackgroundColor({ color: "#DC2626" }),
    ).catch(() => {});
    void Promise.resolve(browser.action.setBadgeText({ text: "!" })).catch(
      () => {},
    );
    void Promise.resolve(browser.action.setTitle({ title })).catch(() => {});
  } catch {
    // badge API unavailable
  }
  if (failureBadgeTimer !== undefined) clearTimeout(failureBadgeTimer);
  failureBadgeTimer = setTimeout(() => {
    failureBadgeTimer = undefined;
    try {
      void Promise.resolve(browser.action.setBadgeText({ text: "" })).catch(
        () => {},
      );
      void Promise.resolve(
        browser.action.setTitle({ title: "Excali" }),
      ).catch(() => {});
    } catch {
      // badge API unavailable
    }
  }, 4000);
};

type Area = {
  x: number;
  y: number;
  width: number;
  height: number;
};

const registerPendingReady = (tabId: number): PendingReady => {
  const ready = PromiseWithResolver<void>();
  pendingReadyByTab.set(tabId, ready);
  return ready;
};

const openQuickEditorWithReady = async (): Promise<{
  tabId: number;
  ready: PendingReady;
}> => {
  // Create the tab blank, register its pending READY, then navigate: the page
  // cannot send READY before its tab id is in the map.
  const tab = await browser.tabs.create({ url: "about:blank" });
  const tabId = tab.id;
  if (tabId == null) throw new Error(somethingWentWrong());
  const ready = registerPendingReady(tabId);
  try {
    await browser.tabs.update(tabId, {
      url: browser.runtime.getURL("editor/index.html?type=quick" as any),
    });
  } catch (error) {
    pendingReadyByTab.delete(tabId);
    throw error;
  }
  return { tabId, ready };
};

const openEditorWithImageUrl = (imageUrl: string, area?: Area) => {
  openQuickEditorWithReady()
    .then(({ tabId, ready }) => {
      void ready.promise.then(() =>
        browser.tabs
          .sendMessage(tabId, {
            type: "UPDATE_CANVAS_WITH_SCREENSHOT",
            dataUrl: imageUrl,
            area,
          })
          .catch((error) => {
            showFailureBadge(errorMessage(error));
          }),
      );
    })
    .catch((error) => {
      showFailureBadge(errorMessage(error));
    });
};

const openQuickEditorWithJSON = (message: any) => {
  const { json } = message;
  openQuickEditorWithReady()
    .then(({ tabId, ready }) => {
      void ready.promise.then(() =>
        browser.tabs
          .sendMessage(tabId, {
            type: "UPDATE_CANVAS_WITH_JSON",
            json,
          })
          .catch((error) => {
            showFailureBadge(errorMessage(error));
          }),
      );
    })
    .catch((error) => {
      showFailureBadge(errorMessage(error));
    });
};

const openQuickEditor = () => {
  return browser.tabs.create({ url: "editor/index.html?type=quick" });
};

const captureVisibleTab = () => {
  try {
    browser.tabs.captureVisibleTab((dataUrl) => {
      const lastError = browser.runtime.lastError;
      if (lastError || !dataUrl) {
        showFailureBadge(lastError?.message || somethingWentWrong());
        return;
      }
      openEditorWithImageUrl(dataUrl);
    });
  } catch (error) {
    showFailureBadge(errorMessage(error));
  }
};

const captureSelectArea = (message: any) => {
  const { area } = message;
  browser.tabs
    .captureVisibleTab()
    .then((dataUrl) => {
      if (!dataUrl) {
        showFailureBadge(somethingWentWrong());
        return;
      }
      openEditorWithImageUrl(dataUrl, area);
    })
    .catch((error) => {
      showFailureBadge(errorMessage(error));
    });
};

function runAreaCaptureScript(tabId: number) {
  // NOTE: the leading `/` on crop.js is intentional and REQUIRED — WXT 0.21 types
  // scripting.executeScript files as ScriptPublicPath (Extract<PublicPath, `${string}.js`>),
  // i.e. slash-prefixed public paths; `"crop.js"` is a TS error (TS2820). It is also
  // runtime-safe: Chrome trims leading slashes, Firefox resolves against the extension
  // root. crop.ts (unlisted entrypoint) builds to /crop.js at the output root.
  return browser.scripting
    .executeScript({
      target: { tabId },
      files: ["/crop.js"],
    })
    .catch((error) => {
      showFailureBadge(errorMessage(error));
      throw error;
    });
}

// =============================================================================
// Agent Bridge — control plane (Wayfinder Tickets 003 / 006 / 010 / 011 / 013)
// -----------------------------------------------------------------------------
// The background SW is the SINGLE SOURCE OF TRUTH for the activation registry.
// The registry is EPHEMERAL by design: it lives in SW memory and is wiped on SW
// restart (swInstanceId regenerates per boot). The page owns the WS data path;
// the SW only grants/revokes activation and broadcasts state.
//
//   Layer 0  master   chrome.storage (persisted, default ON)   -> kill-switch
//   Gate 1   pairing  chrome.storage (persisted)               -> gates all control
//   Gate 2   activate this SW registry (ephemeral)             -> per-canvas
// =============================================================================

const swInstanceId = crypto.randomUUID();
let activeTabId: number | null = null;
const editorTabs = new Set<number>();

const isEditorTabUrl = (url: string | undefined): boolean => {
  if (!url) return false;
  try {
    const u = new URL(url);
    return (
      u.protocol === "chrome-extension:" && u.pathname.endsWith("/editor/index.html")
    );
  } catch {
    return false;
  }
};

const isQuickEditorUrl = (url: string | undefined): boolean =>
  !!url && url.includes("type=quick");

const readConsent = async (): Promise<AgentBridgeStorage> => {
  const result = await browser.storage.local.get(AGENT_BRIDGE_STORAGE_KEY);
  return (
    (result[AGENT_BRIDGE_STORAGE_KEY] as AgentBridgeStorage | undefined) ??
    AGENT_BRIDGE_DEFAULT_STORAGE
  );
};

/** Broadcast the current activation state to every known editor tab. */
const broadcastState = () => {
  const payload: AgentBridgeStatePayload = {
    type: AB_STATE,
    swInstanceId,
    activeTabId,
    isActive: false, // per-tab below
  };
  for (const tabId of [...editorTabs]) {
    browser.tabs
      .sendMessage(tabId, {
        ...payload,
        isActive: activeTabId === tabId,
      })
      .catch(() => {
        // tab gone — drop it from the registry set
        editorTabs.delete(tabId);
      });
  }
};

const handleAgentBridgeMessage = async (
  message: any,
  sender: chrome.runtime.MessageSender,
  sendResponse: (response?: unknown) => void,
) => {
  const tabId = sender.tab?.id;
  const url = sender.url ?? sender.tab?.url;

  switch (message?.type) {
    case AB_READY: {
      if (tabId != null && isEditorTabUrl(url)) editorTabs.add(tabId);
      sendResponse({
        type: AB_STATE,
        swInstanceId,
        activeTabId,
        isActive: tabId != null && activeTabId === tabId,
      });
      return;
    }
    case AB_ACTIVATE: {
      // Defense-in-depth: only Local editor tabs may activate (Ticket 006/013),
      // and the Layer 0 master + Gate 1 pairing must both be ON.
      if (
        tabId == null ||
        !isEditorTabUrl(url) ||
        isQuickEditorUrl(url)
      ) {
        sendResponse({ granted: false, reason: "not-activatable" });
        return;
      }
      const consent = await readConsent();
      if (!consent.master || !consent.pairing) {
        sendResponse({ granted: false, reason: "consent-off" });
        return;
      }
      editorTabs.add(tabId);
      if (activeTabId !== tabId) {
        // Single-active-canvas invariant: activating B deactivates A.
        activeTabId = tabId;
        broadcastState();
      }
      sendResponse({ granted: true });
      return;
    }
    case AB_DEACTIVATE: {
      if (tabId != null && activeTabId === tabId) {
        activeTabId = null;
        broadcastState();
      }
      sendResponse(true);
      return;
    }
    case AB_DISPLACED: {
      // The daemon displaced this page: a newer activation (from any profile)
      // took the cross-profile single-active slot (Tickets 016/017). Same
      // teardown as DEACTIVATE; the type is distinct so the cause stays
      // distinguishable (displacement is not the user deactivating).
      if (tabId != null && activeTabId === tabId) {
        activeTabId = null;
        broadcastState();
      }
      sendResponse(true);
      return;
    }
    case AB_HEARTBEAT: {
      // Keeps the SW alive while a canvas is active AND lets the page detect a
      // new SW instance (registry wiped) via the swInstanceId in the reply.
      if (tabId != null && isEditorTabUrl(url)) editorTabs.add(tabId);
      sendResponse({
        type: AB_STATE,
        swInstanceId,
        activeTabId,
        isActive: tabId != null && activeTabId === tabId,
      });
      return;
    }
    case AB_STATE_QUERY: {
      // Popup indicator (Wayfinder 034): the popup is never a canvas, so it
      // queries the registry + the active canvas's drawing name. The name is
      // resolved by relaying an AB_CANVAS_NAME ask to the active editor tab.
      let canvasName: string | null = null;
      if (activeTabId != null) {
        try {
          const reply = (await browser.tabs.sendMessage(activeTabId, {
            type: AB_CANVAS_NAME,
          })) as { name?: string | null } | undefined;
          canvasName = reply?.name ?? null;
        } catch {
          // active tab gone / not ready — fall back to null
        }
      }
      sendResponse({
        type: AB_STATE,
        swInstanceId,
        activeTabId,
        isActive: false, // popup is never the active canvas
        canvasName,
      });
      return;
    }
    case AB_BRIDGE_STOP_REQUEST: {
      // Options → active page (045): the SW is the control plane ONLY — it
      // never touches the daemon wire. It relays the request to the ACTIVE
      // editor tab (the user's consent authority) and forwards the page's
      // {ok} reply back to the options page.
      if (activeTabId == null) {
        sendResponse({ ok: false, reason: "no-active-canvas" });
        return;
      }
      try {
        const reply = (await browser.tabs.sendMessage(activeTabId, {
          type: AB_BRIDGE_STOP_REQUEST,
        })) as { ok?: boolean; reason?: string } | undefined;
        sendResponse(reply ?? { ok: false, reason: "page-unreachable" });
      } catch {
        sendResponse({ ok: false, reason: "page-unreachable" });
      }
      return;
    }
    default:
      sendResponse(undefined);
  }
};

browser.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (
    typeof message?.type === "string" &&
    message.type.startsWith("AGENT_BRIDGE_")
  ) {
    void handleAgentBridgeMessage(message, sender, sendResponse);
    return true;
  }
  return false;
});

// Kill-switch (Layer 0 OFF) / unpair (Gate 1 OFF) → tear all control down.
// Mode switch (Wayfinder 043/044): the Active control route changed → every
// editor tab tears its current route's exposure down; switching AWAY from
// ws+daemon clears the activation registry (the WS data path is dead).
browser.storage.onChanged.addListener((changes, area) => {
  if (area !== "local" || !changes[AGENT_BRIDGE_STORAGE_KEY]) return;
  const prev = changes[AGENT_BRIDGE_STORAGE_KEY].oldValue as
    | AgentBridgeStorage
    | undefined;
  const next = changes[AGENT_BRIDGE_STORAGE_KEY].newValue as
    | AgentBridgeStorage
    | undefined;
  const consent = next ?? AGENT_BRIDGE_DEFAULT_STORAGE;
  if ((!consent.master || !consent.pairing) && activeTabId != null) {
    activeTabId = null;
    broadcastState();
  }
  // Live mode switch (only when `mode` actually changed): teardown the old
  // route NOW — switching away from ws+daemon clears the activation registry
  // — and broadcast so open pages unregister/drop sessions without polling.
  // The new route never auto-engages (043: exposure is always the user's next
  // explicit per-canvas act).
  const modeChanged = prev?.mode !== consent.mode;
  if (modeChanged) {
    if (consent.mode !== AGENT_BRIDGE_MODE_WS && activeTabId != null) {
      activeTabId = null;
      broadcastState();
    }
    for (const tabId of [...editorTabs]) {
      browser.tabs
        .sendMessage(tabId, { type: AB_MODE_CHANGED, mode: consent.mode })
        .catch(() => {
          editorTabs.delete(tabId);
        });
    }
  }
});


// Tab close → teardown that tab's activation.
browser.tabs.onRemoved.addListener((tabId) => {
  editorTabs.delete(tabId);
  pendingReadyByTab.delete(tabId);
  if (activeTabId === tabId) {
    activeTabId = null;
    broadcastState();
  }
});

// =============================================================================

const HANDLED_MESSAGE_TYPES = new Set([
  "OPEN_LOCAL_EDITOR",
  "OPEN_QUICK_EDITOR",
  "CAPTURE_VISIBLE_TAB",
  "CAPTURE_SELECT_AREA",
  "CAPTURE_SELECT_AREA_END",
  "OPEN_QUICK_EDITOR_WITH_JSON",
  "READY",
]);

browser.runtime.onMessage.addListener((message, sender, sendMessage) => {
  if (typeof message?.type !== "string") return false;
  if (message.type.startsWith("AGENT_BRIDGE_")) {
    return false; // handled by the agent-bridge listener above
  }
  if (!HANDLED_MESSAGE_TYPES.has(message.type)) return false;
  browser.tabs
    .query({ active: true, currentWindow: true })
    .then((tabs) => {
      const activeTab = tabs[0];
      const activeTabId = activeTab?.id;
      switch (message.type) {
        case "OPEN_LOCAL_EDITOR":
          openLocalEditor();
          sendMessage(true);
          return;
        case "OPEN_QUICK_EDITOR":
          openQuickEditor();
          sendMessage(true);
          return;
        case "CAPTURE_VISIBLE_TAB":
          captureVisibleTab();
          sendMessage(true);
          return;
        case "CAPTURE_SELECT_AREA":
          if (activeTabId == null) {
            sendMessage({
              type: "CAPTURE_SELECT_AREA_ERROR",
              error: "No active tab",
            });
            return;
          }
          runAreaCaptureScript(activeTabId)
            .then(() => {
              sendMessage(true);
            })
            .catch((e) => {
              sendMessage({
                type: "CAPTURE_SELECT_AREA_ERROR",
                error: e instanceof Error ? e.message : String(e),
              });
            });
          return;
        case "CAPTURE_SELECT_AREA_END":
          captureSelectArea(message);
          sendMessage(true);
          return;
        case "OPEN_QUICK_EDITOR_WITH_JSON":
          openQuickEditorWithJSON(message);
          sendMessage(true);
          return;
        case "READY": {
          const tabId = sender.tab?.id;
          if (tabId != null) {
            const pending = pendingReadyByTab.get(tabId);
            if (pending) {
              pendingReadyByTab.delete(tabId);
              pending.resolve();
            }
          }
          sendMessage(true);
          return;
        }
      }
    })
    .catch(() => {
      sendMessage(false);
    });
  return true;
});

export default defineBackground(() => {
  browser.commands.onCommand.addListener((command) => {
    switch (command) {
      case "capture-visible-tab":
        captureVisibleTab();
        return;
      case "open-quick-editor":
        openQuickEditor();
        return;
      case "capture-select-area":
        browser.tabs
          .query({ active: true, currentWindow: true })
          .then((tabs) => {
            const activeTabId = tabs[0]?.id;
            if (activeTabId != null) {
              return runAreaCaptureScript(activeTabId).catch(() => {});
            }
          })
          .catch(() => {});
        return;
      case "open-local-editor":
        openLocalEditor();
        return;
    }
  });
});
