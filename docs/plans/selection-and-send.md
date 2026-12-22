# Reliable paste and send from the selection popup

Select text on a page, choose an AI provider and read the answer in its tab. The extension should send the intended prompt once and make it clear when delivery is uncertain.

## ChatGPT destinations and background delivery, 22 December 2026

At `cc56937`, the service worker looked only for the ChatGPT home URL. The page adapter independently required the root path before filling and clicking. Changing the URL in just one file left the other check in place. A read-only inspection of a signed-in project in Edge found one matching composer form, one editable ProseMirror textbox and one Send button. No prompt was submitted.

Extend the existing Options page, tab picker and provider adapter. Keep the [current input and tab routing components](../Research/landscape.yaml) and permissions. Store the destination on this device. Existing installations start at ChatGPT home and switch to the provider tab.

| Choice | Acceptance check |
| --- | --- |
| Keep working in the source tab | Create inactive tabs for all three providers. Never activate a reused tab or type into the source. Record tab activation events during the entire action to detect even a brief switch. |
| Start a chat in a project or custom GPT | Accept a validated ChatGPT link. Reuse only an idle, empty composer at the requested destination. Selecting on the project page must also work. Stop if the page redirects elsewhere before entry. |
| Continue a specific chat | Only an explicitly selected conversation may have prior messages. Protect drafts, attachments and active replies. An old matching message must never count as confirmation. |
| Change the default | Allow a pasted URL or an open tab. Let the toolbar save the current ChatGPT page or restore ordinary new chats. Avoid storing page titles or putting real destination IDs in source or fixtures. |

For each increment, exercise the extension against intercepted pages in Chromium. Check both a saved setting and the missing-key upgrade case. Use the toolbar to inspect uncertain sends manually. Never retry after an ambiguous result. To restore the previous behavior, select a regular new chat and disable background delivery.

## Implementation status, 21 December 2026

Implemented in [client_side](../../client_side). [Installation and use](../../README.md) cover the three modes, custom instructions, provider order, site exclusions and right-click fallback. This is an unpacked build. No signed-in browser profile was changed.

The worker reserves one blank destination before the initial search navigation, records the action and tab in session storage, then checks the final document. It remembers the last 40 action IDs. A restarted worker converts pending delivery to **Check provider tab**. Existing chats with message history are ineligible, so a fresh chat starts with zero user messages. The extension does not start a reply panel or collect answers.

Prompt Queue and its generated Driftwatch bundle are unchanged. [provider.js](../../client_side/provider.js) handles an empty rich editor paragraph and reads literal line breaks back before clicking. If a rich selection ends in a newline, it asks for a new selection because the upstream helper removes that newline to avoid an implicit submit.

| Check | Observed result |
| --- | --- |
| Chromium 143.0.7499.4, isolated extension | All 20 tests passed with `npm test`. [Routing and delivery](../../tests/extension.test.cjs) and [Options, toolbar and popup](../../tests/ui.test.cjs) use synthetic pages. The test browsers block external host resolution as well as intercepting requests. |
| Live ChatGPT | Read-only Edge inspection confirmed the rich editor and submit button have no IDs. The isolated profile reached a browser challenge. No live chat was submitted. |
| Live DeepSeek | The home page redirected to sign-in in Edge. No live chat was submitted. |
| Live Perplexity | A harmless public search in the isolated profile reached a verification screen. The extension correctly returned **Check provider tab**. |

Live delivery and readable answers remain unverified. If navigation fails after a new tab opens, a blank tab can remain. The worker avoids closing a tab someone may have started using.

### Verification and delegation

Before the last fix, the same selection and provider click worked on HTTPS and failed on HTTP. Chrome exposed `crypto.randomUUID` only on the secure page. Generating the action ID with `crypto.getRandomValues` fixed the HTTP case. Both tests now confirm a single matching submission with the chosen custom instruction. A separate set of 24 isolated editor checks passed, including automatic submission during entry and DeepSeek's icon-only controls.

Local Z Code specialists handled implementation, test design and review on Strata Qwen. Foreman verified 12 returns for that phase. The audit counted ten proposals integrated with edits, one independent review and one rejected first attempt. The revised provider proposal replaced the first attempt because the original guard blocked its own send and called Driftwatch incorrectly. The lead wired the manifest and assets, corrected the integration, added safety cases and ran the browser checks. The audit recorded that work separately and found no unexplained work. No hosted workers or Model Bridge were used.

The remaining sections record the design and acceptance criteria.

## In scope

- **Restore paste and send.** The previous version could report success before ChatGPT or DeepSeek accepted a prompt. Perplexity opens a search URL. Preserve the local changes to provider tabs, prompts and site access.
- **Keep replies in provider tabs for the first release.** Open or focus the destination tab so the user can read the answer there. An answer panel on the source page is outside this release.
- **Set prompt behavior on the Options page.** Save the choice for future selections. The user can switch modes without editing the extension.
- **Reuse existing work.** Check Prompt Queue’s text entry helpers and Driftwatch’s rules for finding the text box and Send button. Compare other extensions before building new controls.

## Prompt options

The [settings module](../../client_side/settings.js) keeps the original NICE question available for all three providers. The [manifest](../../client_side/manifest.json) registers the Options page.

| Saved mode | What happens when you choose a provider |
| --- | --- |
| NICE + selection | Send the NICE question with the selected text. |
| Selection only | Send just the selected text. |
| Choose each time | Let the user pick the prompt before sending. |

## Proposed first release

The following defaults and controls are recommendations. Keep ChatGPT, DeepSeek and Perplexity as the first three targets. Verify them before extending the provider list. Keep unrelated cleanup, branding and speech features separate.

### Options and selection popup

Keep NICE as the initial setting for existing users. Save preferences on this device. Use a single source for the NICE text so switching providers cannot change the wording.

| In Options | On the page where you select text |
| --- | --- |
| Pick a saved mode and preview it with sample text. | Show the active mode and one button per enabled provider. |
| Add, rename, edit or delete custom prompts. The three built-in modes stay available. | Only “Choose each time” opens the picker. Pick NICE, the selection alone or a custom prompt. Escape or an outside click cancels before any tab changes. |
| Show, hide and reorder providers. Keep at least one enabled. | Follow the saved order. Never send to a hidden provider. |
| Turn the selection popup on or off globally or for a site. Offer a right-click command when the popup is off. | Selecting alone never contacts a provider. Keep the popup on screen after scrolling and near window edges. |

For example, with “Selection only”, selecting `A < B & C` and choosing DeepSeek should send precisely that text. With a saved prompt called “Explain”, the picker could send “Explain this in plain English” followed by the same text on a new line. Use a simple instruction plus selection. Treat symbols and line breaks as text.

### Tab behavior

For ChatGPT and DeepSeek, reuse a tab only after verifying that it shows a new chat with one idle, empty editor. Check for drafts, attachments, prior messages and active replies. If several tabs qualify, use the most recently used one in the source window. If none qualify, open one fresh tab in that window and verify it again. Stop if the new tab is unsafe.

| Situation | Proposed action |
| --- | --- |
| One ChatGPT tab has a draft and another has a blank new chat | Use the blank tab. Leave the draft and its conversation untouched. |
| Only busy or existing chats are open | Start a new chat. If the new page restores a draft, stop and show the reason. |
| A previous Perplexity search is open | Leave it open. Start the encoded search in a new tab to avoid replacing work. |
| The target unexpectedly navigates, requires sign-in or has an ambiguous editor | Stop. Show what needs attention. Do not switch to a different provider. |

### Delivery and feedback

1. Capture the selection once. Give each action a single ID before dispatch. Lock the action on the first click, ignore repeated events and reserve the target so two requests cannot fill it together.
2. For chat sites, check immediately and limit how long to wait for the editor and button. Recheck the tab, document, provider, visible form and empty editor before entry. Remember the current message IDs in memory, insert literal text and read it back. Stop on a changed draft or a mismatch. Recheck the text and form just before clicking the one enabled Send control. Never click Stop or a button attached to an earlier message.
3. For ChatGPT and DeepSeek, show **Sent** only after a new matching user message appears in the intended conversation. An enabled button, cleared editor or assistant animation alone is insufficient.
4. For Perplexity, open one encoded search URL. Show **Search opened** only when the final page is a Perplexity search and the visible query matches the intended prompt. A redirect to login, a different query or missing proof calls for **Check provider tab**. Search URLs may remain in browser history.

Show the outcome in the extension toolbar with details in its popup. Offer a manual retry only for **Not sent**, when the extension knows it stopped before submission. For **Check provider tab**, link to the destination for inspection and offer no resend button. After checking the tab, the user can start a new action. Never replay an action on timeout, restart or a lost callback.

Keep selected text and generated queries out of logs and persistent settings. Before any insertion or search, save only the action ID, target identifiers, phase and time in session storage. If the service worker restarts, use that record to prevent replay. If the evidence needed for confirmation is gone, show uncertainty.

Insertion itself can trigger submission on some editors. If a new turn appears or the input clears while filling, check for confirmation without clicking again. Disconnect observers and remove listeners on every exit. Keep a short record of completed actions to absorb duplicate callbacks.

## Reuse and implementation order

The [reuse inventory](../Research/landscape.yaml) records the source checks and limits for seven candidates. None has passed a live trial in this extension yet.

- Prompt Queue’s `content-input.js` can fill and read back text. Its Driftwatch pack scopes the ChatGPT text box and Send button to the same form. Check these against the live sites before relying on them.
- Ophel’s `src/components/prompts/PromptEditorDialog.tsx` shows how to name, edit and preview prompts. A small saved prompt list in Options could supply the picker.
- Ophel’s `src/adapters/deepseek.ts` locates DeepSeek’s text box and inserts text. Check its input handling against the current site. The first release does not need to copy replies back to the original page.

### Proposed sequence

1. **Verify reuse and reproduce failures.** Start with the working files on `Dedup-CPD`, including the local tab, prompt and host changes. Check source terms, then try input and selector candidates on isolated examples for [issues 2–5](../../TODO.md). Record what fails before choosing a fallback. Update generated Driftwatch assets through their source. If reuse fails, isolate the missing behavior in the affected provider.
2. **Repair delivery.** Give [background.js](../../client_side/background.js) responsibility for requests, tab choice and status. Separate each provider’s page checks from prompt formatting. Replace raw HTML assignment, the message bubble fallback and duplicate observers. Use a concrete DeepSeek home URL for creation. Encode the Perplexity query once. Activate a tab by its ID using [Chrome’s Tabs API](https://developer.chrome.com/docs/extensions/reference/api/tabs). The old code passed an ID where Chrome expected an index. Test with and without an existing provider tab.
3. **Add settings and simplify the popup.** Register a [full Options page](https://developer.chrome.com/docs/extensions/develop/ui/options-page) in the manifest, with a shortcut from [popup.html](../../client_side/popup.html). Use [Chrome storage](https://developer.chrome.com/docs/extensions/reference/api/storage) for preferences and separate temporary request state. Review the new DeepSeek host entry against [Chrome’s match pattern rules](https://developer.chrome.com/docs/extensions/develop/concepts/match-patterns). Keep existing site access. Position the floating popup in [content_script.js](../../client_side/content_script.js) with viewport coordinates. Check changed settings on the next selection without reloading the source page.
4. **Validate before rollout.** Use an isolated browser profile and synthetic passages. Run the checks below, then confirm each site separately. Record browser version, provider, date, result and residual limitations without prompt content. Keep any failing route disabled for the trial. Restore the previous extension build and settings if the update loses data or sends twice.

## Acceptance checks

Use controlled pages to count fills, clicks, navigations and new messages separately. The implementation status above distinguishes these checks from live provider trials.

| Case | Expected result |
| --- | --- |
| ChatGPT, selection only, multiple lines including `<b>`, `&`, `$&` and emoji | Literal readback, one submission and one new matching user turn. No markup interpretation or duplicated text. |
| DeepSeek, NICE, no open tab, Send initially disabled | One new tab at the real home page. One prefix, one fill and one click once enabled, even if several page changes fire. |
| Perplexity with spaces, `+`, `?`, `#` and a previous search | One new search tab. Decoding once recovers the prompt. Zero editor clicks. The previous search stays open. A redirect to an unrelated result never reports success. |
| Busy tab, draft, attachment, sign-in page or two possible editors | No edits or clicks in a protected or ambiguous target. Only a verified fresh chat can receive the prompt. |
| Editor loses text, Send never appears or user edits before submission | Zero extension clicks. Leave user edits intact. If an unsent prompt remains, direct the user to it. |
| One click, no new matching message, then a worker restart or late callback | One click total. Show **Check provider tab** without a retry button. Old messages and unrelated activity cannot establish success. |
| Rapid double-click, delayed page changes or an editor that sends during insertion | At most one submission. If insertion submitted the prompt, zero extra clicks. An intentional later selection still works. |
| Switch modes, reorder or hide a provider, cancel the picker, reload the extension | The next selection reflects saved settings. Cancel causes zero fills, sends or navigations. Settings survive reload. |
| Scroll near window edges, disable the popup on one site and switch sites | Popup stays visible and follows the site setting. The right-click command still works on supported pages. |

**Live check.** Use a unique, harmless sample per provider and a separate profile where possible. Confirm one matching user turn on each chat site and the correct search on Perplexity. Check that each answer is readable in its provider tab. A login screen, untested site or inconclusive result leaves that provider unverified.
