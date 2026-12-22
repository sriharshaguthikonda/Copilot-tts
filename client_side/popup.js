"use strict";

const statusText = document.getElementById("status");
const reason = document.getElementById("reason");
const focusTab = document.getElementById("focus");
const labels = {
  pending: "Preparing",
  sent: "Sent",
  opened: "Search opened",
  blocked: "Not sent",
  unknown: "Check provider tab",
};

async function render() {
  const { lastStatus: action } = await chrome.storage.session.get("lastStatus");
  if (!action || !labels[action.state]) return;
  const provider = SelectionSettings.providers[action.provider];
  statusText.textContent = provider + " · " + labels[action.state];
  reason.textContent = action.reason || "";
  focusTab.hidden = !Number.isInteger(action.tabId);
  focusTab.onclick = async () => {
    try {
      const tab = await chrome.tabs.get(action.tabId);
      if (new URL(tab.pendingUrl || tab.url).origin !== SelectionSettings.origins[action.provider]) {
        throw new Error("Tab changed");
      }
      await chrome.tabs.update(tab.id, { active: true });
      await chrome.windows.update(tab.windowId, { focused: true });
    } catch {
      focusTab.hidden = true;
      reason.textContent = "The original provider tab has closed or moved.";
    }
  };
}

const destination = document.getElementById("destination");
const useTab = document.getElementById("useTab");
const newChat = document.getElementById("newChat");
const S = SelectionSettings;

async function activeTarget() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab && !tab.pendingUrl ? S.chatgptTarget(tab.url) : null;
}

async function renderDestination() {
  const { chatgptUrl } = await S.load();
  const saved = S.chatgptTarget(chatgptUrl);
  const current = await activeTarget();
  const labels = {
    home: "Regular new chat",
    project: "New chat in project",
    gpt: "New chat with custom GPT",
    chat: "Append to saved conversation",
  };
  destination.textContent = "ChatGPT · " + (saved ? labels[saved.kind] : "Check the link in Options");
  newChat.hidden = saved?.kind === "home";
  useTab.hidden = !current || current.kind === "home" || current.url === saved?.url;
  if (!useTab.hidden) {
    useTab.textContent = {
      project: "Use this project as default",
      gpt: "Use this GPT as default",
      chat: "Send future selections to this conversation",
    }[current.kind];
    useTab.onclick = () => saveDestination(current.url);
  }
}

async function saveDestination(url) {
  try {
    const settings = await S.load();
    if (url !== S.defaults.chatgptUrl && (await activeTarget())?.url !== url) {
      destination.textContent = "Tab changed. Reopen the extension to try again.";
      return;
    }
    await S.save({ ...settings, chatgptUrl: url });
  } catch {
    destination.textContent = "Could not save the ChatGPT destination.";
  }
}

newChat.onclick = () => saveDestination(S.defaults.chatgptUrl);
document.getElementById("options").onclick = () => chrome.runtime.openOptionsPage();
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "session" && changes.lastStatus) render();
  if (area === "local" && changes.settings) renderDestination();
});
render();
renderDestination();
