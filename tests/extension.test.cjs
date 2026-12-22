const { test, before, after, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { chromium } = require("playwright");

const EXT = path.resolve(__dirname, "..", "client_side");
const LIT = "A <b> & $&\n\nline2 \u{1F34E}";
const NICE = "According to NICE guidelines, what is the answer for the following :\n\n";
const origins = {
  chatgpt: "https://chatgpt.com/",
  deepseek: "https://chat.deepseek.com/",
  perplexity: "https://www.perplexity.ai/",
};
const SETTINGS = {
  mode: "raw",
  order: ["chatgpt", "deepseek", "perplexity"],
  enabled: ["chatgpt", "deepseek", "perplexity"],
  popup: true,
  disabledSites: [],
  prompts: [],
};

let ctx, homePage, scenario;
const pages = (provider) => ctx.pages().filter((p) => p.url().startsWith(origins[provider]));
const target = (provider) => pages(provider).at(-1);
const worker = async () => ctx.serviceWorkers()[0] ?? (await ctx.waitForEvent("serviceworker"));
const status = () =>
  homePage.evaluate(async () => (await chrome.storage.session.get("lastStatus")).lastStatus);
const send = (id, provider, selection = LIT, mode = "raw", choice = mode) =>
  homePage.evaluate((m) => chrome.runtime.sendMessage(m), {
    type: "send",
    provider,
    selection,
    choice,
    id,
    mode,
  });

test(
  "an interrupted action is not sent again after a real service worker restart",
  { timeout: 20000 },
  async () => {
    const sw = await worker();
    const cdp = await ctx.newCDPSession(homePage);
    const versions = [];
    cdp.on("ServiceWorker.workerVersionUpdated", (event) => {
      versions.push(...event.versions.filter((v) => v.scriptURL === sw.url()));
    });
    await cdp.send("ServiceWorker.enable");
    const result = await send("restart", "deepseek");
    assert.equal(result.state, "sent", result.reason);
    const running = versions.find((v) => v.runningStatus === "running");
    assert.ok(running);
    // Simulate losing the final acknowledgement, then stop the real MV3 worker.
    await sw.evaluate(async () => {
      const { lastStatus } = await chrome.storage.session.get("lastStatus");
      await chrome.storage.session.set({ lastStatus: { ...lastStatus, state: "pending" } });
    });
    const stopped = new Promise((resolve) =>
      cdp.on("ServiceWorker.workerVersionUpdated", (event) => {
        if (
          event.versions.some((v) => v.versionId === running.versionId && v.runningStatus === "stopped")
        )
          resolve();
      })
    );
    await cdp.send("ServiceWorker.stopWorker", { versionId: running.versionId });
    await stopped;
    const duplicate = await send("restart", "deepseek");
    await cdp.detach();
    assert.equal(duplicate.state, "unknown");
    assert.equal(pages("deepseek").length, 1);
    assert.equal(await target("deepseek").evaluate(() => window.clicks), 1);
  }
);
const open = (u) =>
  ctx.newPage().then(async (p) => {
    await p.goto(u);
    return p;
  });
before(async () => {
  ctx = await chromium.launchPersistentContext("", {
    channel: "chromium",
    headless: true,
    // Never let the initial navigation of a new tab bypass the offline fixtures.
    args: [
      "--no-proxy-server",
      "--host-resolver-rules=MAP * ~NOTFOUND",
      `--disable-extensions-except=${EXT}`,
      `--load-extension=${EXT}`,
    ],
  });
  await ctx.route(/^https?:/, (route) => {
    const u = route.request().url();
    if (u === "https://www.nice.org.uk/" || u === "http://example.org/")
      return route.fulfill({
        contentType: "text/html",
        body: '<main style="padding:90px; font:22px monospace">Text selection: 5 &lt; 10 and A &amp; B.</main>',
      });
    const provider = Object.keys(origins).find((id) => u.startsWith(origins[id]));
    if (provider && route.request().resourceType() === "document") {
      return route.fulfill({ contentType: "text/html", body: fixture(provider, scenario) });
    }
    return route.abort();
  });
  const w = await worker();
  homePage = await open("chrome-extension://" + new URL(w.url()).host + "/options.html");
});

beforeEach(async () => {
  await Promise.all(
    ctx
      .pages()
      .filter((p) => p !== homePage)
      .map((p) => p.close())
  );
  scenario = "normal";
  await seed(SETTINGS);
});

after(async () => {
  await ctx?.close();
});

const seed = async (settings) => {
  await homePage.evaluate((s) => chrome.storage.local.set({ settings: s }), settings);
  await homePage.evaluate(() => chrome.storage.session.remove("lastStatus"));
};

test("chatgpt: exact literal selection, draft preserved, safe reason", async () => {
  scenario = "draft";
  const draft = await open(origins.chatgpt);
  scenario = "normal";
  const r = await send("m1", "chatgpt");
  assert.equal(r.state, "sent", r.reason);
  assert.equal(pages("chatgpt").length, 2);
  assert.deepEqual(await target("chatgpt").evaluate(() => [window.clicks, window.messages]), [1, [LIT]]);
  assert.deepEqual(await draft.locator("[role=textbox] p").allTextContents(), [
    "First draft line",
    "Second draft line",
  ]);
  assert.equal(await draft.evaluate(() => window.clicks), 0);
  const st = await status();
  assert.equal(st.state, "sent");
  assert.equal(st.provider, "chatgpt");
  assert.equal(st.id, "m1");
  assert.ok(st.reason && !st.reason.includes("<b>") && !st.reason.includes("line2"));
});

test("a blank chat is reused while a more recent draft stays untouched", async () => {
  const blank = await open(origins.deepseek);
  scenario = "draft";
  const draft = await open(origins.deepseek);
  const response = await send("reuse", "deepseek");
  assert.equal(response.state, "sent", response.reason);
  assert.equal(pages("deepseek").length, 2);
  assert.equal(await blank.evaluate(() => window.clicks), 1);
  assert.equal(await draft.locator("textarea").inputValue(), "First draft line\nSecond draft line");
  assert.equal(await draft.evaluate(() => window.fills), 0);
});

const activeId = () =>
  homePage.evaluate(async () => (await chrome.tabs.query({ active: true, currentWindow: true }))[0].id);

test("background delivery never activates new or reused tabs", async () => {
  await seed({ ...SETTINGS, background: true });
  const blank = await open(origins.chatgpt);
  await homePage.bringToFront();
  const source = await activeId();
  await homePage.evaluate(() => {
    window.activated = [];
    window.trackActivation = (info) => window.activated.push(info.tabId);
    chrome.tabs.onActivated.addListener(window.trackActivation);
  });
  try {
    const reuse = await send("bg-reuse", "chatgpt");
    assert.equal(reuse.state, "sent", reuse.reason);
    assert.equal(pages("chatgpt").length, 1);
    assert.deepEqual(await blank.evaluate(() => [window.clicks, window.messages]), [1, [LIT]]);
    assert.equal(await activeId(), source);

    for (const provider of ["chatgpt", "deepseek", "perplexity"]) {
      const count = pages(provider).length;
      const r = await send("bg-new-" + provider, provider, "background check");
      assert.equal(r.state, provider === "perplexity" ? "opened" : "sent", r.reason);
      assert.equal(pages(provider).length, count + 1);
      assert.equal(await activeId(), source);
    }
    assert.equal(new URL(target("perplexity").url()).searchParams.get("q"), "background check");
    assert.deepEqual(await homePage.evaluate(() => window.activated), []);
  } finally {
    await homePage.evaluate(() => chrome.tabs.onActivated.removeListener(window.trackActivation));
  }
});

test("missing background preference still activates the destination", async () => {
  const r = await send("fg", "chatgpt");
  assert.equal(r.state, "sent", r.reason);
  assert.equal(await activeId(), r.tabId);
});

const PROJECT = "https://chatgpt.com/g/g-p-0123456789abcdef0123456789abcdef/project";
const OTHER_PROJECT = "https://chatgpt.com/g/g-p-fedcba9876543210fedcba9876543210/project";
const PROJECT_SETTINGS = { ...SETTINGS, background: true, chatgptUrl: PROJECT };

test("dragging on a project sends in a separate tab without disturbing the source", async () => {
  await seed(PROJECT_SETTINGS);
  const src = await open(PROJECT);
  const sourceId = await activeId();
  await src.evaluate(() => {
    const m = document.createElement("main");
    m.style.cssText = "padding:90px; font:22px monospace";
    m.textContent = "Drag source: alpha beta gamma";
    document.body.append(m);
  });
  const box = await src.locator("main").boundingBox();
  await src.mouse.move(box.x + 93, box.y + 100);
  await src.mouse.down();
  await src.mouse.move(box.x + 520, box.y + 100, { steps: 7 });
  await src.mouse.up();
  const selection = await src.evaluate(() => getSelection().toString());
  assert.equal(selection, "Drag source: alpha beta gamma");
  const popup = src.locator("#selection-actions");
  await popup.waitFor();
  await clickShadowButton(src, "ChatGPT");
  await popup.waitFor({ state: "detached", timeout: 10000 });
  assert.equal((await status()).state, "sent");
  assert.equal(pages("chatgpt").length, 2);
  const p = target("chatgpt");
  assert.equal(p.url(), PROJECT);
  assert.deepEqual(await p.evaluate(() => [window.clicks, window.messages]), [1, [selection]]);
  assert.deepEqual(await src.evaluate(() => [window.clicks, window.fills]), [0, 0]);
  assert.equal(await activeId(), sourceId);
});

test("redirecting to a different project stops before insertion", async () => {
  await seed(PROJECT_SETTINGS);
  // A new document navigation lets the offline fixture intercept both URLs.
  const redirect = (route) => route.fulfill({
    contentType: "text/html",
    body: `<script>location.replace(${JSON.stringify(OTHER_PROJECT)})</script>`,
  });
  await ctx.route(PROJECT, redirect);
  try {
    const r = await send("redirect", "chatgpt");
    assert.equal(r.state, "blocked");
    assert.equal(pages("chatgpt").length, 1);
    const p = target("chatgpt");
    await p.waitForURL(OTHER_PROJECT, { timeout: 5000 });
    assert.deepEqual(await p.evaluate(() => [window.fills, window.clicks, window.messages]), [0, 0, []]);
  } finally {
    await ctx.unroute(PROJECT, redirect);
  }
});

test("a preexisting identical user message never confirms the send", async () => {
  const chatgptUrl = "https://chatgpt.com/c/01234567-89ab-cdef-0123-456789abcdef";
  await seed({ ...SETTINGS, background: true, chatgptUrl });
  scenario = "noecho";
  const p = await open(chatgptUrl);
  await p.evaluate((text) => {
    const m = document.createElement("div");
    m.dataset.messageAuthorRole = "user";
    m.style.whiteSpace = "pre-wrap";
    m.textContent = text;
    document.body.append(m);
  }, LIT);
  await homePage.bringToFront();
  const r = await send("echo", "chatgpt");
  assert.equal(r.state, "unknown");
  assert.equal(await p.evaluate(() => window.clicks), 1);
  assert.equal(await p.locator("[data-message-author-role=user]").count(), 1);
});

test("loading older history and rebuilding the last matching turn cannot confirm a send", async () => {
  const chatgptUrl = origins.chatgpt + "c/saved-chat";
  await seed({ ...SETTINGS, chatgptUrl });
  const p = await open(chatgptUrl);
  await p.evaluate(() => {
    const last = document.createElement("div");
    last.dataset.messageAuthorRole = "user";
    last.dataset.messageId = "last";
    last.textContent = "same";
    document.body.append(last);
    document.querySelector("[role=textbox]").addEventListener("input", () => {
      const older = last.cloneNode(true);
      older.dataset.messageId = "older";
      older.textContent = "first";
      last.replaceWith(older, last.cloneNode(true));
    }, { once: true });
  });
  const r = await send("rebuilt", "chatgpt", "same");
  assert.equal(await p.evaluate(() => window.clicks), 0);
  assert.equal(r.state, "unknown");
});

test("reuse only the exact project and leave newer tabs and drafts alone", async () => {
  await seed(PROJECT_SETTINGS);
  const blank = await open(PROJECT);
  const other = await open(OTHER_PROJECT);
  const home = await open(origins.chatgpt);
  scenario = "draft";
  const draft = await open(PROJECT);
  scenario = "normal";
  await homePage.bringToFront();
  const source = await activeId();
  const r = await send("proj-reuse", "chatgpt");
  assert.equal(r.state, "sent", r.reason);
  assert.equal(await activeId(), source);
  assert.equal(pages("chatgpt").length, 4);
  assert.deepEqual(await blank.evaluate(() => [window.clicks, window.messages]), [1, [LIT]]);
  for (const p of [home, other, draft])
    assert.deepEqual(await p.evaluate(() => [window.fills, window.clicks]), [0, 0]);
  assert.deepEqual(await draft.locator("[role=textbox] p").allTextContents(), [
    "First draft line", "Second draft line",
  ]);

  const second = await send("proj-new", "chatgpt");
  assert.equal(second.state, "sent", second.reason);
  assert.equal(target("chatgpt").url(), PROJECT);
  assert.equal(pages("chatgpt").length, 5);
  assert.equal(await activeId(), source);
});

test("invalid ChatGPT destinations stop before opening or filling any tab", async () => {
  const home = await open(origins.chatgpt);
  const bad = [
    "", null, 12, "http://chatgpt.com/", "https://chatgpt.com.example.org/",
    "https://login@chatgpt.com/", "https://chatgpt.com:8443/", "https://chatgpt.com/auth/login",
    PROJECT + "/other", PROJECT + "?q=other", PROJECT + "#extra", PROJECT.replace("/project", ""),
  ];
  for (const [i, chatgptUrl] of bad.entries()) {
    await seed({ ...SETTINGS, chatgptUrl });
    const r = await send("invalid-" + i, "chatgpt");
    assert.equal(r.state, "blocked", "invalid destination " + i);
  }
  assert.equal(ctx.pages().length, 2);
  assert.equal(await home.evaluate(() => window.fills), 0);
});

test("a custom GPT landing link opens a new chat at that GPT", async () => {
  const gpt = origins.chatgpt + "g/g-demo-study";
  await seed({ ...SETTINGS, chatgptUrl: gpt + "/" });
  const r = await send("new-gpt", "chatgpt");
  assert.equal(r.state, "sent", r.reason);
  assert.equal(target("chatgpt").url(), gpt);
  assert.deepEqual(await target("chatgpt").evaluate(() => window.messages), [LIT]);
});

test("an explicitly saved conversation accepts identical new turns but protects a draft", async () => {
  const url = PROJECT.replace("/project", "/c/01234567-89ab-cdef-0123-456789abcdef");
  await seed({ ...SETTINGS, chatgptUrl: url });
  const chat = await open(url);
  await chat.evaluate(() => {
    const old = document.createElement("div");
    old.dataset.messageAuthorRole = "user";
    old.textContent = "Already here";
    document.body.append(old);
  });
  for (const id of ["first-turn", "second-turn"]) {
    const r = await send(id, "chatgpt", "Already here");
    assert.equal(r.state, "sent", r.reason);
  }
  assert.equal(await chat.locator("[data-message-author-role=user]").count(), 3);
  await chat.locator("[role=textbox]").fill("My draft");
  const blocked = await send("protect-existing", "chatgpt");
  assert.equal(blocked.state, "blocked");
  assert.match(blocked.reason, /draft/i);
  assert.equal(pages("chatgpt").length, 1);
  assert.equal(await chat.locator("[role=textbox]").innerText(), "My draft");
  assert.equal(await chat.evaluate(() => window.clicks), 2);
});

test("repeated message id triggers exactly one send", async () => {
  const [first] = await Promise.all([send("dup1", "chatgpt"), send("dup1", "chatgpt")]);
  assert.equal(first.state, "sent", first.reason);
  await send("dup1", "chatgpt");
  assert.equal(pages("chatgpt").length, 1);
  assert.deepEqual(await target("chatgpt").evaluate(() => [window.clicks, window.messages]), [1, [LIT]]);
});

test("disabled provider is blocked and opens no tab", async () => {
  await seed({ ...SETTINGS, enabled: ["chatgpt", "deepseek"] });
  const r = await send("m4", "perplexity");
  assert.equal(r.state, "blocked");
  assert.equal((await status()).state, "blocked");
  assert.equal(ctx.pages().filter((x) => x.url().startsWith("https://www.perplexity.ai/")).length, 0);
});

test("stale prompt choices stop before opening a tab", async () => {
  await seed({ ...SETTINGS, mode: "ask" });
  const initial = ctx.pages().length;
  assert.equal((await send("stale", "deepseek")).state, "blocked");
  assert.equal((await send("deleted", "chatgpt", LIT, "ask", "missing")).state, "blocked");
  assert.equal(ctx.pages().length, initial);
});

test("perplexity: query encoded once, previous tab kept", async () => {
  const old = await open(origins.perplexity + "search?q=previous");
  const before = ctx.pages().length;
  const query = "C++ ? # & = % ";
  const r = await send("m5", "perplexity", query);
  assert.equal(r.state, "opened", r.reason);
  const p = target("perplexity");
  assert.equal(new URL(p.url()).searchParams.get("q"), query);
  assert.equal(await p.locator("#q").inputValue(), query);
  assert.equal(await old.locator("#q").inputValue(), "previous");
  assert.equal(ctx.pages().length, before + 1);
});

test("no false success when a send control or echo is missing", async () => {
  scenario = "noecho";
  const p1 = await open(origins.deepseek);
  const r1 = await send("m6", "deepseek");
  assert.equal(r1.state, "unknown");
  assert.match(r1.reason, /editor cleared/i);
  assert.equal(await p1.locator(".ds-message").count(), 0);
  assert.equal(await p1.evaluate(() => window.clicks), 1);
  scenario = "nosend";
  const p2 = await open(origins.chatgpt);
  const r2 = await send("m7", "chatgpt");
  assert.equal(r2.state, "blocked");
  assert.equal(await p2.evaluate(() => window.clicks), 0);
  for (const r of [r1, r2]) assert.ok(typeof r.reason === "string" && r.reason.length > 0);
});

test("DeepSeek opens a fresh home and waits for the enabled button", async () => {
  await seed({ ...SETTINGS, mode: "nice" });
  const r = await send("nice1", "deepseek", LIT, "nice");
  assert.equal(r.state, "sent", r.reason);
  assert.equal(pages("deepseek").length, 1);
  const p = target("deepseek");
  assert.equal(p.url(), origins.deepseek);
  assert.deepEqual(await p.evaluate(() => [window.fills, window.clicks, window.messages]), [
    1,
    1,
    [NICE + LIT],
  ]);
  const state = await homePage.evaluate(() => chrome.storage.session.get(null));
  assert.doesNotMatch(JSON.stringify(state), /line2|According to NICE|<b>/);
});

test("DeepSeek distinguishes icon-only Stop and Send controls outside forms", async () => {
  async function iconOnly(path) {
    const p = await open(origins.deepseek);
    await p.evaluate((path) => {
      const editor = document.querySelector("textarea");
      editor.removeAttribute("id");
      const wrapper = document.createElement("section");
      wrapper.innerHTML = `<div></div><div role="button" aria-disabled="true" class="ds-icon-button">
        <svg><path d="${path}"/></svg></div>`;
      wrapper.firstChild.append(editor);
      document.querySelector("form").replaceWith(wrapper);
      const icon = wrapper.lastElementChild;
      editor.addEventListener("input", () => {
        setTimeout(() => icon.setAttribute("aria-disabled", "false"), 150);
      });
      icon.addEventListener("click", () => {
        window.clicks++;
        if (icon.getAttribute("aria-disabled") !== "false") return;
        const echo = document.createElement("div");
        echo.className = "ds-message";
        echo.textContent = editor.value;
        document.body.append(echo);
        editor.value = "";
      });
    }, path);
    return p;
  }
  const ready = await iconOnly("M8.3125 0.981587 L9 3");
  const busy = await iconOnly("M2 4.88 L4 6");
  const result = await send("icons", "deepseek");
  assert.equal(result.state, "sent", result.reason);
  assert.equal(pages("deepseek").length, 2);
  assert.deepEqual(await ready.evaluate(() => [window.fills, window.clicks]), [1, 1]);
  assert.deepEqual(await busy.evaluate(() => [window.fills, window.clicks]), [0, 0]);
});

test("an editor that sends during insertion gets no extra click", async () => {
  scenario = "auto";
  const r = await send("automatic", "deepseek");
  assert.equal(r.state, "sent", r.reason);
  assert.deepEqual(await target("deepseek").evaluate(() => [window.clicks, window.messages]), [
    0,
    [LIT],
  ]);
});

test("an edit before the button enables prevents the send", async () => {
  scenario = "changed";
  const r = await send("changed", "deepseek");
  assert.notEqual(r.state, "sent");
  const p = target("deepseek");
  assert.equal(await p.evaluate(() => window.clicks), 0);
  assert.notEqual(await p.locator("textarea").inputValue(), LIT);
});

test("a final line break in a rich editor stops before insertion", async () => {
  const r = await send("trailing-break", "chatgpt", "Selected paragraph\n");
  assert.equal(r.state, "blocked");
  assert.match(r.reason, /final line break/);
  assert.deepEqual(await target("chatgpt").evaluate(() => [window.fills, window.clicks]), [0, 0]);
});

test("busy, hidden, ambiguous and attachment tabs stay untouched", async () => {
  const protectedTabs = [];
  for (scenario of ["busy", "attached", "ambiguous", "hidden"])
    protectedTabs.push(await open(origins.chatgpt));
  scenario = "normal";
  const r = await send("protected", "chatgpt", "New prompt");
  assert.equal(r.state, "sent", r.reason);
  assert.equal(pages("chatgpt").length, protectedTabs.length + 1);
  for (const p of protectedTabs)
    assert.deepEqual(await p.evaluate(() => [window.fills, window.clicks]), [0, 0]);
});

test("unrelated user message and wrong search query never count as confirmation", async () => {
  scenario = "mismatch";
  assert.equal((await send("unrelated", "deepseek")).state, "unknown");
  assert.equal((await send("wrongquery", "perplexity", "example")).state, "unknown");
});

function fixture(provider, scenario) {
  const D = provider === "deepseek",
    P = provider === "perplexity";
  const draft = scenario === "draft";
  const v = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
  const dLines = ["First draft line", "Second draft line"];
  let editor,
    extra = "";
  if (P) {
    const init = draft ? "draft query" : scenario === "mismatch" ? "wrong query" : "__Q__";
    editor = '<input type="search" id="q" value="' + v(init) + '">';
  } else if (D) {
    editor =
      '<textarea id="chat-input" class="ds-scroll-area"' +
      (draft ? ">" + v(dLines.join("\n")) + "</textarea>" : "></textarea>");
  } else {
    editor =
      '<div class="ProseMirror" role="textbox" data-composer-markdown contenteditable="true">' +
      (draft ? "<p>First draft line</p><p>Second draft line</p>" : "<p><br></p>") +
      "</div>";
  }
  if (scenario === "attached") extra += '<div data-testid="attachment">report.pdf</div>';
  if (scenario === "busy") extra += '<button type="button" aria-label="Stop">Stop</button>';
  if (scenario === "hidden") editor = '<div style="opacity:0">' + editor + "</div>";
  const editors = scenario === "ambiguous" ? editor + editor : editor;
  const send =
    scenario === "nosend" ? "" : '<button type="submit" aria-label="Send" disabled>Send</button>';

  function boot(provider, scenario) {
    window.clicks = 0;
    window.messages = [];
    window.fills = 0;
    const editor = document.querySelector("textarea, input[type=search], [contenteditable]");
    if (provider === "perplexity") {
      if (editor.value === "__Q__") editor.value = new URLSearchParams(location.search).get("q");
      return;
    }
    const button = document.querySelector("button[type=submit]");
    const form = document.querySelector("form");
    function read() {
      if (editor.tagName === "TEXTAREA") return editor.value;
      const ps = editor.querySelectorAll("p");
      return ps.length ? [...ps].map((p) => p.textContent).join("\n") : editor.innerText;
    }
    let last = read(),
      touched = false;
    function submit() {
      const text = read();
      window.messages.push(text);
      if (scenario !== "noecho") {
        const msg = document.createElement("div");
        if (provider === "deepseek") msg.className = "ds-message";
        else msg.setAttribute("data-message-author-role", "user");
        msg.style.whiteSpace = "pre-wrap";
        msg.textContent = text + (scenario === "mismatch" ? "\nUnrelated text" : "");
        document.body.appendChild(msg);
      }
      if (editor.tagName === "TEXTAREA") editor.value = "";
      else editor.textContent = "";
      last = "";
    }
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      submit();
    });
    button?.addEventListener("click", () => {
      window.clicks++;
    });
    editor.addEventListener("input", () => {
      const text = read();
      if (!last && text) window.fills++;
      last = text;
      if (!text || touched) return;
      touched = true;
      setTimeout(() => {
        if (button) button.disabled = false;
      }, 150);
      if (scenario === "changed")
        setTimeout(() => {
          if (provider === "deepseek") editor.value += " changed";
          else editor.textContent = "edited line";
          editor.dispatchEvent(new Event("input", { bubbles: true }));
        }, 60);
      if (scenario === "auto") submit();
    });
  }
  return (
    '<!doctype html><html><head><meta charset="utf-8"></head><body>' +
    "<form" +
    (P || D ? "" : " data-chatgpt-composer") +
    ">" +
    editors +
    extra +
    send +
    "</form>" +
    "<script>(" +
    boot.toString() +
    ")(" +
    JSON.stringify(provider) +
    "," +
    JSON.stringify(scenario) +
    ")</script></body></html>"
  );
}

// Shared CDP helper: click a button inside the closed shadow root of
// #selection-actions using a real, trusted pointer event. Works on both
// HTTP (no chrome.scripting permission) and HTTPS.
async function clickShadowButton(p, label) {
  const cdp = await p.context().newCDPSession(p);
  try {
    const { root } = await cdp.send("DOM.getDocument", { depth: -1, pierce: true });
    function* walk(n) {
      yield n;
      for (const c of n.children || []) yield* walk(c);
      for (const s of n.shadowRoots || []) yield* walk(s);
    }

    const host = [...walk(root)].find((n) => {
      const a = n.attributes || [];
      const i = a.indexOf("id");
      return i !== -1 && a[i + 1] === "selection-actions";
    });
    assert.ok(host, "#selection-actions host not found");
    const button = [...walk(host)].find(
      (b) => b.nodeName === "BUTTON" && b.children?.some((n) => n.nodeValue === label)
    );
    assert.ok(button, `button "${label}" not found in shadow root`);

    const { model } = await cdp.send("DOM.getBoxModel", { nodeId: button.nodeId });
    const c = model.content; // [x1,y1, x2,y2, x3,y3, x4,y4] viewport coords
    const x = (c[0] + c[2] + c[4] + c[6]) / 4;
    const y = (c[1] + c[3] + c[5] + c[7]) / 4;
    await p.mouse.click(x, y);
  } finally {
    await cdp.detach();
  }
}

for (const url of ["http://example.org/", "https://www.nice.org.uk/"]) {
  test(`trusted end-to-end selection flow on ${url}`, { timeout: 15000 }, async () => {
    await seed({
      ...SETTINGS,
      mode: "ask",
      prompts: [{ id: "explain", name: "Explain", text: "Explain this" }],
    });
    const p = await open(url);
    const box = await p.locator("main").boundingBox();
    await p.mouse.move(box.x + 93, box.y + 100);
    await p.mouse.down();
    await p.mouse.move(box.x + 520, box.y + 100, { steps: 7 });
    await p.mouse.up();
    const selection = await p.evaluate(() => getSelection().toString());
    assert.equal(selection, "Text selection: 5 < 10 and A & B.");
    await p.locator("#selection-actions").waitFor();

    await clickShadowButton(p, "ChatGPT");
    assert.equal(pages("chatgpt").length, 0);

    await clickShadowButton(p, "Explain");
    await p.locator("#selection-actions").waitFor({ state: "detached", timeout: 10000 });
    assert.equal((await status()).state, "sent");
    assert.equal(pages("chatgpt").length, 1);
    assert.deepEqual(await target("chatgpt").evaluate(() => [window.clicks, window.messages]), [
      1,
      ["Explain this\n\n" + selection],
    ]);
  });
}
