"use strict";
const path = require("path"),
  assert = require("node:assert/strict"),
  test = require("node:test"),
  { chromium } = require("playwright");
const SIDE = path.resolve(__dirname, "..", "client_side"); // contract: tests live at repo-root/tests
const PAGE = `<!doctype html><meta charset=utf8><title>Synthetic</title>
<style>body{margin:0;font:17px monospace}p{margin:0;padding:2px 8px;text-align:right}</style>
<div style="height:180vh"></div><p>STATIC SOURCE TEXT FOR SELECTION DRAG.</p>`;
async function ctxFor(t) {
  const ctx = await chromium.launchPersistentContext("", {
    channel: "chromium",
    headless: true,
    args: [
      "--no-proxy-server",
      "--host-resolver-rules=MAP * ~NOTFOUND",
      "--disable-extensions-except=" + SIDE,
      "--load-extension=" + SIDE,
    ],
  });
  // https-only routing; synthetic page for example.org; all other http(s) aborted. Extension/chrome URLs pass through (must not be aborted).
  await ctx.route(/^https?:\/\//, (r) => {
    const u = r.request().url();
    if (u.startsWith("https://example.org"))
      return r.fulfill({ status: 200, contentType: "text/html", body: PAGE });
    return r.abort();
  });
  t.after(() => ctx.close());
  const sw = ctx.serviceWorkers()[0] || (await ctx.waitForEvent("serviceworker", { timeout: 20000 }));
  return { ctx, id: new URL(sw.url()).host };
}
test("options settings persist across reload", async (t) => {
  const { ctx, id } = await ctxFor(t);
  const p = await ctx.newPage();
  await p.goto(`chrome-extension://${id}/options.html`);
  await p.waitForSelector("#provList li");
  assert.equal(await p.isChecked("#background"), false);
  await p.check("#background");
  await p.check('input[value="ask"]');
  const NAME = "unit-prompt",
    TEXT = "Reply with the exact token ZULU-42 and nothing else.";
  await p.fill("#pName", NAME);
  await p.fill("#pText", TEXT);
  await p.click("#pAdd");
  const sample = ((await p.locator("#sample").textContent()) || "").trim();
  assert.ok(sample === TEXT || sample.includes(TEXT), "#sample must reflect literal custom instruction");
  await p.selectOption("#askChoice", "raw");
  await p.locator('[aria-label="Move ChatGPT up"]').click();
  await p.getByLabel("Enable Perplexity").uncheck();
  await p.fill("#siteInput", "https://ignore.test/path");
  await p.click("#siteAdd");
  await p.click("#save");
  await p.waitForFunction(
    () => (document.querySelector("#status") || {}).textContent?.includes("Saved"),
    null,
    { timeout: 8000 }
  );
  assert.ok((await p.locator("#status").textContent()).includes("Saved"));
  await p.reload();
  const items = p.locator("#promptList li");
  await items.first().waitFor({ timeout: 8000 });
  assert.equal(await p.isChecked("#background"), true);
  assert.ok((await items.count()) >= 1, "prompt list renders after reload");
  assert.ok((await items.allTextContents()).some((x) => x.includes(NAME)));
  const s = await p.evaluate(() => chrome.storage.local.get("settings").then((r) => r.settings));
  assert.equal(s.mode, "ask");
  assert.equal(s.order[0], "chatgpt");
  assert.ok(Array.isArray(s.enabled) && !s.enabled.includes("perplexity"));
  assert.ok(s.disabledSites.includes("ignore.test"));
  assert.ok(Array.isArray(s.prompts) && s.prompts.length >= 1);
  for (const q of s.prompts) {
    assert.ok(q && typeof q.id === "string" && typeof q.name === "string" && typeof q.text === "string");
  }
  assert.ok(s.prompts.some((q) => q.name === NAME && q.text === TEXT));
  // deleting the last custom prompt is allowed
  await p.getByLabel("Delete prompt " + NAME).click();
  assert.equal(await items.count(), 0);
});
test("Options validates saved destinations and explains when a chat will be continued", async (t) => {
  const { ctx, id } = await ctxFor(t);
  const p = await ctx.newPage();
  await p.goto(`chrome-extension://${id}/options.html`);
  await p.waitForSelector("#provList li");
  const link = p.locator("#chatgptUrl");
  const info = p.locator("#chatgptInfo");
  assert.equal(await link.inputValue(), "https://chatgpt.com/");
  await link.fill("https://example.com/c/another");
  await p.click("#save");
  assert.match(await p.locator("#status").innerText(), /link/i);
  assert.equal(await p.evaluate(async () => (await chrome.storage.local.get("settings")).settings), undefined);

  await link.fill("https://chatgpt.com/g/g-demo123");
  assert.match(await info.innerText(), /custom GPT/);
  const chat = "https://chatgpt.com/c/demo-thread";
  await link.fill(chat);
  assert.match(await info.innerText(), /existing conversation/);
  await p.click("#save");
  await p.getByText("Saved", { exact: true }).waitFor();
  await p.reload();
  await p.waitForSelector("#provList li");
  assert.equal(await link.inputValue(), chat);
  await p.click("#newChat");
  await p.click("#save");
  await p.getByText("Saved", { exact: true }).waitFor();
  const saved = await p.evaluate(async () => (await chrome.storage.local.get("settings")).settings);
  assert.equal(saved.chatgptUrl, "https://chatgpt.com/");
});

test("toolbar saves the current project and resets it without losing other preferences", async (t) => {
  const { ctx, id } = await ctxFor(t);
  const base = `chrome-extension://${id}/`;
  const options = await ctx.newPage();
  await options.goto(base + "options.html");
  await options.waitForSelector("#provList li");
  await options.check("#background");
  await options.click("#save");
  await options.getByText("Saved", { exact: true }).waitFor();
  const url = "https://chatgpt.com/g/g-p-example/project";
  await ctx.route(url, (r) => r.fulfill({ contentType: "text/html", body: "<main>Project</main>" }));
  const popup = await ctx.newPage();
  const project = await ctx.newPage();
  await project.goto(url);
  await project.bringToFront();
  // Run the popup document while the project remains the active tab.
  await popup.goto(base + "popup.html");
  await popup.getByText("Use this project as default").waitFor({ timeout: 5000 });
  await popup.locator("#useTab").evaluate((button) => button.click());
  await popup.getByText("ChatGPT · New chat in project").waitFor({ timeout: 5000 });
  const settings = () => popup.evaluate(async () => (await chrome.storage.local.get("settings")).settings);
  assert.equal((await settings()).chatgptUrl, url);
  assert.equal(await options.inputValue("#chatgptUrl"), url);
  await popup.locator("#newChat").evaluate((button) => button.click());
  await popup.getByText("ChatGPT · Regular new chat").waitFor({ timeout: 5000 });
  assert.equal((await settings()).chatgptUrl, "https://chatgpt.com/");
  assert.equal((await settings()).background, true);
});

test("mouseup selection popup on real drag, disabled via storage", async (t) => {
  const { ctx, id } = await ctxFor(t);
  const p = await ctx.newPage();
  const pages0 = ctx.pages().length;
  await p.goto("https://example.org/");
  await p.locator("p").scrollIntoViewIfNeeded();
  const { x, y, width, height } = await p.locator("p").boundingBox();
  const sel = async () => {
    await p.mouse.move(x + width - 143, y + height / 2);
    await p.mouse.down();
    await p.mouse.move(x + width - 6, y + height / 2, { steps: 8 });
    await p.mouse.up();
    assert.ok(await p.evaluate(() => window.getSelection().toString().length > 0));
  };
  await sel();
  const host = await p.waitForSelector("#selection-actions", { timeout: 8000 });
  assert.ok(await host.isVisible());
  const r = await host.boundingBox();
  const vp = p.viewportSize();
  assert.ok(
    r && r.x >= -1 && r.y >= -1 && r.x + r.width <= vp.width + 1 && r.y + r.height <= vp.height + 1,
    "host clamped inside viewport"
  );
  await p.keyboard.press("Escape");
  await p.waitForFunction(() => !document.getElementById("selection-actions"), null, { timeout: 5000 });
  assert.equal(ctx.pages().length, pages0, "no extra tabs from selection");
  const op = await ctx.newPage();
  await op.goto(`chrome-extension://${id}/options.html`);
  await op.evaluate(() =>
    chrome.storage.local.get("settings").then((s) => {
      s = s.settings || {};
      s.disabledSites = [...(s.disabledSites || []), "example.org"];
      return chrome.storage.local.set({ settings: s });
    })
  );
  await op.close();
  await p.bringToFront();
  await sel();
  await p.waitForTimeout(600);
  assert.equal(
    await p.evaluate(() => !!document.getElementById("selection-actions")),
    false,
    "no popup when site disabled"
  );
  assert.equal(ctx.pages().length, pages0);
});

test("toolbar tracks status, focuses only the original provider and links to Options", async (t) => {
  const { ctx, id } = await ctxFor(t);
  const sw = ctx.serviceWorkers()[0];
  const url = "chrome-extension://" + id + "/";
  const page = await ctx.newPage();
  const other = await ctx.newPage();
  await ctx.route("https://chatgpt.com/**", (r) =>
    r.fulfill({ contentType: "text/html", body: "<main>Ready</main>" })
  );
  await other.goto("https://chatgpt.com/");
  const tabId = await sw.evaluate(
    async () => (await chrome.tabs.query({ url: "https://chatgpt.com/*" }))[0].id
  );
  const active = () => sw.evaluate(async () => (await chrome.tabs.query({ active: true }))[0].id);
  await page.bringToFront();
  await page.goto(url + "popup.html");
  const setStatus = (state) =>
    sw.evaluate(
      ([state, tabId]) =>
        chrome.storage.session.set({
          lastStatus: {
            state,
            provider: "chatgpt",
            tabId,
            reason: state === "unknown" ? "No matching message appeared." : "",
          },
        }),
      [state, tabId]
    );
  await setStatus("pending");
  await page.getByText("ChatGPT · Preparing").waitFor();
  await setStatus("unknown");
  await page.getByText("ChatGPT · Check provider tab").waitFor();
  assert.equal(await page.getByRole("button").count(), 2);
  await page.click("#focus");
  assert.equal(await active(), tabId);
  await other.goto("https://example.org/");
  await page.bringToFront();
  await page.click("#focus");
  await page.locator("#focus").waitFor({ state: "hidden" });
  assert.notEqual(await active(), tabId);
  const options = ctx.waitForEvent("page");
  await page.click("#options");
  await (await options).waitForURL(url + "options.html");
});
