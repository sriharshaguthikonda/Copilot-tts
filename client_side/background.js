// background.js - MV3 service worker (classic script)
"use strict";

importScripts("settings.js");

const S = globalThis.SelectionSettings;
const PROVIDERS = S.providers;
const PROVIDER_IDS = Object.keys(PROVIDERS);
const PROVIDER_URLS = {
  deepseek: S.origins.deepseek + "/",
  perplexity: S.origins.perplexity + "/search?q=",
};
const BADGE = {
  pending: { text: "\u2026", color: "#888888" },
  sent: { text: "\u2713", color: "#1a7f37" },
  opened: { text: "\u2197", color: "#0969da" },
  blocked: { text: "\u2715", color: "#cf222e" },
  unknown: { text: "?", color: "#9a6700" },
};
const MENU_ROOT = "selext-root";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function setBadge(state) {
  const { text, color } = BADGE[state];
  await Promise.all([
    chrome.action.setBadgeText({ text }),
    chrome.action.setBadgeBackgroundColor({ color }),
  ]).catch(() => {});
}

let inFlight = null;

// SW startup recovery: a persisted "pending" status means the worker died
// mid-send; mark it unknown so a later restart never replays it.
const startupPromise = (async () => {
  try {
    const { lastStatus } = await chrome.storage.session.get("lastStatus");
    if (lastStatus && lastStatus.state === "pending") {
      await chrome.storage.session.set({
        lastStatus: {
          ...lastStatus,
          state: "unknown",
          reason: "The extension restarted. Check the provider tab before trying again.",
        },
      });
      await setBadge("unknown");
    }
  } catch {
    return;
  }
})();

async function waitComplete(tabId, ms = 8000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const tab = await chrome.tabs.get(tabId);
    if (tab.status === "complete" && !tab.pendingUrl && tab.url !== "about:blank") return tab;
    await sleep(200);
  }
  return false;
}

async function providerRun(tabId, documentIds, action, args) {
  const [{ result }] = await chrome.scripting.executeScript({
    target: { tabId, documentIds },
    func: (a) => globalThis.SelectionProvider.run(a),
    args: [{ action, ...args }],
  });
  return result || { state: "unknown", reason: "The provider did not return a result." };
}

async function injectScripts(tabId) {
  const [{ documentId }] = await chrome.scripting.executeScript({
    target: { tabId },
    files: ["vendor/driftwatch.js", "vendor/content-input.js", "provider.js"],
  });
  if (!documentId) throw new Error("Missing document id");
  return documentId;
}

// Candidate probes never receive the selected text.
async function findChatTab(windowId, home, args, background, sourceId) {
  const candidates = (await chrome.tabs.query({ windowId, url: home + "*" }))
    .filter((t) => t.url === home);
  const continuing = args.target?.kind === "chat";
  const usable = candidates
    .filter((t) => !background || (!t.active && t.id !== sourceId))
    .filter((t) => t.status === "complete" && !t.pendingUrl && !t.discarded)
    .sort((a, b) => b.lastAccessed - a.lastAccessed);
  // A second copy of a saved conversation can bypass a draft or busy
  // editor. Never silently open another copy when the chat is already here.
  if (continuing && candidates.length && (usable.length !== 1 || candidates.length !== 1))
    return { blocked: "Keep one idle copy of the saved chat open in a separate tab." };
  for (const tab of usable) {
    try {
      const documentId = await injectScripts(tab.id);
      const probe = await providerRun(tab.id, [documentId], "probe", args);
      if (probe.state === "ready") return { tabId: tab.id, documentId };
      if (continuing) return { blocked: probe.reason || "Check the saved chat.", tabId: tab.id };
    } catch {
      if (continuing) return { blocked: "The saved chat changed. Check the tab." };
      /* A closing or navigating tab is not a candidate. */
    }
  }
  return null;
}

async function handleSend(provider, selection, choice, id, mode, { windowId, id: sourceId }) {
  if (inFlight)
    return inFlight === id
      ? { state: "unknown", reason: "This action is already in progress." }
      : { state: "blocked", reason: "Wait for the current action to finish." };
  inFlight = id;
  let tabId;
  let attempted = false;
  const record = (state, reason) => ({
    id,
    provider,
    state,
    reason,
    time: Date.now(),
    ...(tabId === undefined ? {} : { tabId }),
  });
  async function save(state, reason) {
    const lastStatus = record(state, reason);
    await chrome.storage.session.set({ lastStatus });
    await setBadge(state);
    return lastStatus;
  }
  // Associate the empty destination with this action before navigating. In
  // particular, Perplexity receives the prompt in the very first request.
  async function reserveTab(reason, background) {
    tabId = (await chrome.tabs.create({ windowId, url: "about:blank", active: !background })).id;
    await save("pending", reason);
    const tab = await chrome.tabs.get(tabId);
    if (tab.windowId !== windowId || (tab.pendingUrl || tab.url) !== "about:blank")
      throw new Error("Destination changed");
  }
  try {
    await startupPromise;
    const { recent = [], lastStatus } = await chrome.storage.session.get(["recent", "lastStatus"]);
    if (lastStatus?.id === id) return lastStatus;
    if (recent.includes(id)) return record("unknown", "Already handled. Check the provider tab.");

    const settings = await S.load();
    if (settings.mode !== mode || !settings.enabled.includes(provider))
      return await save("blocked", "Settings changed. Select the text again.");
    let text;
    try {
      text = S.format(settings, selection, choice);
    } catch {
      return await save("blocked", "That prompt is unavailable. Select the text again.");
    }

    // Commit the ID before creating tabs or touching a composer. Never persist
    // a prompt, a selected passage or a URL containing the search query.
    await chrome.storage.session.set({
      lastStatus: record("pending", "Finding the provider tab…"),
      recent: [...recent, id].slice(-40),
    });
    await setBadge("pending");

    const target = provider === "chatgpt" ? S.chatgptTarget(settings.chatgptUrl) : null;
    if (provider === "chatgpt" && !target)
      return await save("blocked", "Choose a valid ChatGPT destination in Options.");
    const home = target?.url ?? PROVIDER_URLS[provider];
    if (provider === "perplexity") {
      const url = home + encodeURIComponent(text);
      await reserveTab("Checking the search…", settings.background);
      attempted = true;
      await chrome.tabs.update(tabId, { url });
      const tab = await waitComplete(tabId);
      if (!tab || tab.windowId !== windowId || new URL(tab.url).origin !== S.origins.perplexity)
        return await save("unknown", "The search page changed or did not load.");
      const docId = await injectScripts(tabId);
      const result = await providerRun(tabId, [docId], "verify", { provider, id, text });
      return await save(result.state === "opened" ? "opened" : "unknown", result.reason);
    }

    const args = { provider, id, target };
    const existing = await findChatTab(windowId, home, args, settings.background, sourceId);
    if (existing?.blocked) {
      tabId = existing.tabId;
      return await save("blocked", existing.blocked);
    }
    let documentId = existing?.documentId;
    if (existing) {
      tabId = existing.tabId;
      if (!settings.background) await chrome.tabs.update(tabId, { active: true });
    } else {
      await reserveTab("Waiting for the chat…", settings.background);
      await chrome.tabs.update(tabId, { url: home });
      const tab = await waitComplete(tabId);
      if (!tab || tab.url !== home || tab.windowId !== windowId)
        return await save("blocked", "The requested chat did not open. Check the link and sign-in.");
      documentId = await injectScripts(tabId);
      const deadline = Date.now() + 8000;
      while (true) {
        const probe = await providerRun(tabId, [documentId], "probe", args);
        if (probe.state === "ready") break;
        if (!probe.wait || Date.now() >= deadline)
          return await save("blocked", probe.reason || "The chat is unavailable.");
        await sleep(200);
      }
    }

    await save("pending", "Checking the editor…");
    const cur = await chrome.tabs.get(tabId);
    if (
      cur.url !== home || cur.pendingUrl || cur.windowId !== windowId ||
      cur.status !== "complete" || (settings.background && cur.active)
    )
      return await save("blocked", "The provider tab changed.");
    attempted = true;
    // The provider confirms a new matching message in this same document.
    // There is no second injection or fallback submit after this point.
    const result = await providerRun(tabId, [documentId], "send", { ...args, text });
    return await save(result.state, result.reason);
  } catch {
    const state = attempted ? "unknown" : "blocked";
    const reason = attempted
      ? "Delivery could not be verified. Check the provider tab."
      : "Could not prepare the provider tab.";
    return await save(state, reason).catch(() => record(state, reason));
  } finally {
    inFlight = null;
  }
}

function dispatch({ provider, selection, choice, id, mode }, tab) {
  if (
    !PROVIDER_IDS.includes(provider) ||
    !Number.isInteger(tab?.windowId) ||
    typeof selection !== "string" ||
    !selection.trim() ||
    typeof id !== "string" ||
    !/^[\w-]{1,80}$/.test(id)
  ) {
    return Promise.resolve({ state: "blocked", reason: "Select text and try again." });
  }
  return handleSend(provider, selection, choice, id, mode, tab);
}

chrome.runtime.onMessage.addListener((msg, sender, respond) => {
  if (sender.id !== chrome.runtime.id || msg?.type !== "send") return false;
  dispatch(msg, sender.tab).then(respond, () =>
    respond({ state: "unknown", reason: "Check the provider tab before trying again." })
  );
  return true;
});

async function rebuildMenus() {
  const settings = await S.load();
  await chrome.contextMenus.removeAll();
  function add(id, title, parentId) {
    chrome.contextMenus.create({ id, title, parentId, contexts: ["selection"] });
  }
  add(MENU_ROOT, "Send selection to…");
  for (const provider of settings.order) {
    if (!settings.enabled.includes(provider)) continue;
    const parent = [provider, settings.mode].join(":");
    add(parent, PROVIDERS[provider], MENU_ROOT);
    if (settings.mode === "ask") {
      for (const { id, name } of S.choices(settings)) add(parent + ":" + id, name, parent);
    }
  }
}

let menus = Promise.resolve();
function updateMenus() {
  menus = menus.then(rebuildMenus, rebuildMenus);
}
chrome.runtime.onInstalled.addListener(updateMenus);
chrome.runtime.onStartup.addListener(updateMenus);
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes.settings) updateMenus();
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  const [provider, mode, choice] = String(info.menuItemId).split(":");
  if (mode === "ask" && !choice) return;
  dispatch(
    { provider, mode, choice, id: crypto.randomUUID(), selection: info.selectionText },
    tab
  ).catch(() => setBadge("unknown"));
});
