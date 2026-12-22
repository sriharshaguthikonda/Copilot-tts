# Selection search

Load [client_side](client_side) as an unpacked extension in Chrome or Edge. If that folder is already loaded, reload the extension and refresh any page that was open during the update. No build step is needed.

Drag over text on a page, then choose **Perplexity**, **ChatGPT** or **DeepSeek**. The answer stays in the provider tab. Selecting text alone sends nothing.

Open **Options** from the extension toolbar to choose what a click sends.

| Mode | What goes to the provider |
| --- | --- |
| NICE + selection | The original NICE question followed by your selection. This is the default. |
| Selection only | The selected text on its own. |
| Choose each time | Pick the NICE question, the selection alone or a saved instruction after choosing the provider. Escape cancels. |

Under **Choose each time**, name a custom prompt and enter its instructions. The preview shows how a sample selection will be appended. You can also change the order of the providers, hide individual providers or turn off the floating popup globally or by site. Click **Save settings**. The right-click menu still works with the popup turned off.

## Choose where ChatGPT sends selections

Open a project in ChatGPT, click the extension in the browser toolbar and choose **Use this project as default**. The next ChatGPT selection starts a new chat in that project. The toolbar also lets you pick the current custom GPT or conversation, or **Reset to regular new chat**. These shortcuts save immediately and send nothing.

You can also paste a direct link in **Options → ChatGPT destination** and click **Save settings**. The description under the link shows what will happen.

| ChatGPT page | Result |
| --- | --- |
| Regular new chat | Start a fresh conversation outside a project. This is the original default. |
| Project page ending in `/project` | Start a fresh conversation inside the project. |
| Custom GPT landing page | Start a fresh conversation with that GPT. |
| Conversation link containing `/c/` | Add each selection to that specific conversation, including its existing context. |

Use a direct `https://chatgpt.com/` link without a query or fragment. A redirect before entry, an invalid destination or a protected conversation stops the action. For a saved conversation, keep one idle copy open in the source window or let the extension open it. The link is stored locally. Anyone with access to the destination chat or shared project may see what you send.

## Keep reading while a provider opens

In **Options → Provider tabs**, check **Send in the background and stay on this tab** and save. This applies to both the selection popup and the right-click menu. The extension skips the source tab and active tabs when looking for a chat to reuse. Open the extension and click **View provider tab** when you want to switch. Leave the box unchecked to switch immediately.

## Checking delivery

Open the extension toolbar for details. **Sent** means a matching new user message appeared. **Search opened** means the Perplexity page showed the query. Neither guarantees an answer. **Not sent** means the extension stopped before submission. **Check provider tab** means delivery is uncertain. Check the tab before starting another action.

If the selection ends with a line break, the ChatGPT editor may treat it as a send command. The extension stops before pasting and asks you to select the text without that final line break. Line breaks inside the selection are preserved.

Only send text you are comfortable sharing with the chosen provider. Perplexity puts the query in the URL, where it may remain in your browser history. Preferences and custom instructions are stored locally. The extension does not save selections in its settings.

## Development

Run the offline tests with Node.js 22 and Playwright. The tests load the real extension in a temporary Chromium profile and intercept the provider pages.

```sh
npm ci
npx playwright install chromium
npm test
```

See the [delivery plan and verification notes](docs/plans/selection-and-send.md) and [reuse inventory](docs/Research/landscape.yaml). The two files in [client_side/vendor](client_side/vendor) are unchanged copies from Prompt Queue at `7be9ac5180c1`. Update the generated Driftwatch bundle at its source and copy it back with its matching ChatGPT pack. The provider icons come from the original extension.
