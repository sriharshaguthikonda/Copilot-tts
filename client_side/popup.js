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

document.getElementById("options").onclick = () => chrome.runtime.openOptionsPage();
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "session" && changes.lastStatus) render();
});
render();
