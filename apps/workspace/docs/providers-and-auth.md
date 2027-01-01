# Providers and Authentication

tome manages all AI model connections through `@tome/ai` and stores encrypted credentials in `tome.sqlite` in the [host data directory](desktop-and-cli.md#data-and-backup).

The workspace owner can manage connections and prompt cache settings from the host or a paired owner session. Changes apply across the workspace. A guest invitation does not grant access to these controls.

## Where the model list comes from

The source project can run a weekly [catalog review](../../../packages/ai/docs/catalog.md#review-a-proposed-update) on a separate candidate. A maintainer reviews model removals, pricing and limits before [updating the framework](../README.md#update-the-framework-packages).

tome reads models from its installed `@tome/ai` package, the endpoints you configure and enabled [provider plugins](#plugin-providers). The picker filters that list. The default provider registry uses bundled catalogs. New entries for OpenAI and ChatGPT arrive when you update the tome packages, rebuild and restart the host. Signing in again renews access to an account. It does not install a new catalog or guarantee access to every listed model.

On first connection, tome checks the configured default, the provider’s recommendation and then the first chat model in the list, in that order. It skips choices missing from the account’s current list. Choosing a different model in a chat keeps that choice with the chat.

A bundled list can include models that need additional access. For example, xAI starts on Grok 4.7. Select Grok 5 Beta only if your account has beta access. For a new Moonshot AI connection, tome recommends Kimi K3.1 Pro. Existing chats keep their selected model.

The picker waits for tome to check all connected accounts. Checks for saved sign-ins run in parallel. Once a conversation has a provider, sending a message checks only that provider. A renewal on an unrelated account cannot hold up that check. If a saved model becomes unavailable, choose another model or reconnect the account in **AI Providers**. An explicit selection cannot silently switch to a different provider. A custom endpoint can supply its own default when you leave the model unset.

From the repository root, run `npm ci` and `npm run verify`. Restart the host after verification. For a custom endpoint, use **Discover** in its editor.

### Check which chat models your OpenRouter account can use

1. Open **Settings → AI Providers**. Sign in with OpenRouter or save an API key.
2. Under **Connected providers**, select **Check models**. tome asks OpenRouter for this account's chat models. The picker keeps installed matches and uses the limits and prices the account reports. Image models and classifiers stay available separately.
3. Use **Refresh models** after changing access at OpenRouter. **Show all** restores the installed list without making a network request.

The checked list is encrypted with the saved connection and survives restarts. Switching keys, signing in again or disconnecting clears the list and cancels any check in progress. If a check fails or finds no matching installed models, tome keeps your previous list. Environment-only keys use the installed list. The check does not guarantee that a request will succeed or that the account has enough credit.

## Plugin providers

A trusted [host plugin](app-extensions.md#add-a-model-provider) can supply a model and its connection method. In **Settings → AI Providers**, look for the plugin name under the provider. Enter your key or sign in if required. Models that the plugin can use immediately appear in the picker.

If a plugin cannot read its model list, tome marks that connection unavailable. You can still use other connections. When installing a plugin, the host checks that session workers agree on its model list, recommended model, supported APIs and prompt cache lifetimes. A refreshed suggestion applies only to models available to the connected account. It leaves your explicit model choice in place.

Disabling or removing the plugin stops new requests to its models and cancels any unanswered sign-in prompts. An unavailable provider with a saved login or default stays visible by ID. You can re-enable the plugin, choose a new default or select **Disconnect** to forget the saved login and clear that default. A plugin using the same ID can use the saved connection when it returns. Disconnect before installing an unrelated plugin with the same name.

## Connection Methods

Open **Settings → AI Providers** to add or switch providers. On first launch or in Settings, use **Find a provider** to search by name or connection method. Try `Ollama` or `API key`. Press Enter to focus the first match or Escape to clear the search.

After you select **Save key** or **Save endpoint**, the form stays open and locks its fields until the host replies. If the save fails, edit the same form and retry. You can still cancel a sign-in that is waiting for the provider. When **Saving…** appears, wait for the result before disconnecting, starting another sign-in or updating that provider’s plugin. Connecting a service that offers only image generation or classification leaves setup open so you can choose a chat model.

### 1. Account OAuth Sign-In

Choose one of the account sign-in options supported by the provider. Eligibility and usage limits depend on the account.

- **Claude** (browser or copy-code sign-in)
- **ChatGPT** (OpenAI browser or device-code login chooser)
- **GitHub Copilot** (device-code flow)
- **OpenRouter** (browser OAuth)
- **xAI (Grok)** (device-code flow)

For GitHub Copilot on github.com, leave **GitHub Enterprise URL/domain** blank and choose **Continue**. Enter a domain only for an Enterprise account. Other text fields, secrets and authorization codes require an answer unless the provider marks the text field optional.

On desktop, follow the sign-in link in your system browser. When the provider sends you back to tome’s local page, **Sign-in complete** means the provider accepted the exchange. Close that tab and check the connected account in tome. A provider that uses a device code controls its own confirmation page. Enter the code from tome there and return to the app. If the browser blocks clipboard access, **Could not copy** appears. You can still select the displayed code or type it manually.

If the page says **Sign-in failed**, start again from the app. If you chose a manual method, paste the requested code or redirect into the sign-in dialog. Keep codes and redirect URLs out of chat. tome encrypts eligible credentials in SQLite and renews them through `@tome/ai`.

Each window follows the sign-in it started. A late reply cannot replace a newer sign-in status or erase a code you entered for the next step. Starting a second sign-in for the same provider cancels the earlier attempt if it is still waiting for input or authorization. Use **Try again** in the window you want to keep. If the service is temporarily unavailable, you can resubmit the code with **Continue** or Enter. If it has expired, request a fresh code.

When a provider asks a new question, tome clears the previous answer, including consecutive text questions. Updating the sign-in link keeps the answer you are typing.

### 2. Developer API Keys

Choose a provider under **Bring your API key**, paste its key and select **Save key**.

- Anthropic
- OpenAI
- Google Gemini
- xAI (Grok)
- OpenRouter
- TypeSafe for classification
- OpenCode Console and OpenCode Go
- DeepSeek
- Groq
- Mistral

Choose Console or Go to save an [OpenCode API key](https://opencode.ai/docs/console/api) for that catalog. The host also accepts `OPENCODE_API_KEY` for both. Saving a key loads the local model list. Send a short request to verify access with the provider.

Environment variables (such as `ANTHROPIC_API_KEY` or `OPENAI_API_KEY`) are also detected automatically as read-only environment connections if present when starting the server.

### 3. Local and custom endpoints

In **Settings → AI Providers**, find **Local and custom endpoints**. Choose the preset for your server or select **Custom server**.

- **Ollama (Local)** defaults to `http://127.0.0.1:11434/v1`.
- **LM Studio (Local)** defaults to `http://127.0.0.1:1234/v1`.
- **Custom server** lets you choose the protocol and base URL. Opening this form starts a new connection, even if another server has the same name. Retrying in the same form keeps the same connection ID.

Choose **API format** to match the protocol your server speaks. Enter the URL up to the prefix in this table, without a query, fragment or embedded credentials. Use the separate key field if your server requires one.

| Format                   | Example base URL                | Request path after the prefix        |
| ------------------------ | ------------------------------- | ------------------------------------ |
| OpenAI Chat Completions  | `http://127.0.0.1:11434/v1`     | `/chat/completions`                  |
| OpenAI Responses         | `https://server.example/v1`     | `/responses`                         |
| Anthropic Messages       | `https://server.example`        | `/v1/messages`                       |
| Google Gemini            | `https://server.example/v1beta` | `/models/{id}:streamGenerateContent` |
| Mistral Chat Completions | `https://server.example`        | `/v1/chat/completions`               |

1. Choose **Discover** or type a **Default model ID**. Discovery lists up to 64 model IDs. The first is a suggestion. Changing the URL, format or key clears discovery results. A model you type or select stays in place. Changing the URL also clears the key.
2. Expand **Model settings** for the chosen ID. Enter the **Context window** and **Max output** in tokens. Check **Image input** and **Reasoning** only if the model supports them. The four optional rates are US dollars per million tokens. Use zero to leave a category unpriced.
3. Choose **Save endpoint** and send a short message to test the connection. Discovery alone does not check that the server can generate a reply.
4. Use **Edit models** on the connected row to adjust another model or choose **Add a model**. **Save model** keeps the server address, saved key and other model settings. If another window has changed this connection, close and reopen the editor before applying your change.

When you enter just an ID, tome starts with a 128,000-token window, a 16,384-token output limit, image input enabled, a reasoning estimate based on the ID and zero rates. Check your server’s limits. A small window may leave little room for a reply after instructions, tools and history. The host scales the default summary thresholds for smaller models.

If tome cannot open a saved custom provider key on refresh, it drops that endpoint from the active catalog. Check the provider named in the host warning and save a valid key again. The warning leaves out the key.

## Generate images and classify information

Keep your chat model selected. It can ask a different model to create an image or answer a set of classification questions. The second provider receives the tool input and any image references. A request can incur a separate charge. Check [approval settings](chat-and-voice.md#choose-who-approves-actions) before using sensitive data.

1. In **Settings → AI Providers**, connect an account that offers image generation or classification. The provider list shows available model types. An account with only specialist models will not appear in the chat picker. If you connect one during setup, choose a chat model too.
2. Check **Specialist models** in **Tool access**. Check the profile and project too if a tool is missing.
3. Ask "Which image generators and classifiers can you use here?" The agent checks connected accounts with `list_models`. Availability can change. If the list is incomplete, check the provider connection before trying again.
4. Try "Generate a square image of a blue tent under the northern lights." Select an image in the result to enlarge or download it. For a variation, ask tome to use that image as a reference. The selected model must accept images.
5. Try "Classify 'I was charged twice' as billing, delivery or technical support." Review the label and confidence in the conversation. For a score, the first level is 0. A result of **Strong 4/4** means the model picked the highest of five levels. **Confidence** shows how sure the model is about its answer. Check the result before you act on it.

The result identifies the provider and model. When cost data is available, you can inspect it with the result and in usage totals. If a request stops before a result arrives, check the provider before retrying. A provider can process a request even if tome never receives the response.

## Control prompt cost

Open **⋯ → Conversation details** after a reply. Input includes new input, cache reads and cache writes. Providers that omit cache counters can report all prompt tokens as input. A zero in a cache field means no tokens were reported in that category. When a price is available, the estimate includes the cache rates. Check the provider's usage page for actual charges.

Use [Context and spending](chat-and-voice.md#continue-a-conversation) to see what takes up space before trimming instructions or disconnecting a tool. tome estimates section sizes locally. A request can reuse cached content at a different rate, so a section’s share of tokens cannot establish its dollar cost. The spending charts use the saved usage record for each reply. Check your provider’s invoice for other activity, such as summary requests.

To inspect the text and tool names behind those estimates, open [Agent instructions](chat-and-voice.md#inspect-agent-instructions). Viewing the saved context does not call the model.

The first request includes the agent instructions, enabled tool definitions and your message. An agent with many connected apps can send much more than the text you typed. Use **Tool access** to keep only the tools this agent needs. That changes all its conversations. A separate chat-only agent can have no tools. Code Mode stays on for the default agent and looks up script signatures when needed. It can still call the same permitted tools.

If one of the models available to your account declares a cache lifetime, open **Settings → AI Providers → Prompt cache**. Choose **Off**, **Short** or **Long**. Providers determine eligibility, lifetimes and billing. A short-only model falls back to Short when another model on the same connection supports Long. Before you choose, providers normally request short retention. `TOME_CACHE_RETENTION=long` changes the host default where supported. Changing the model, instructions or tool list can prevent prefix reuse.

**Keep the cache warm** is off by default. With Short retention, eligible Anthropic Messages models can refresh an expensive prompt during a long response and for up to 30 idle minutes. This resends a snapshot of the original chat context and may incur charges. Each refresh requests one output token, runs no tools and adds no messages. tome estimates savings first, so a short prompt may never trigger one.

tome skips a refresh if the entry has expired, an extension changed the outgoing request body or the request used custom credentials, environment variables or headers. A subagent worker stops refreshing when its reply finishes. A new request, compaction, a changed account, a settings change or an idle worker yielding to another chat can also end the refresh cycle.

Reopen provider settings to see refresh counts and estimated costs separately from chat usage. Changing accounts clears the refresh settings and totals. A late result after a settings change can be missing from these estimates. Check your provider’s usage page for actual charges, including requests for automatic compaction.

## Speech input

Voice input is separate from model sign-in. For a local executable set `TOME_WHISPER_MODEL` and optionally `TOME_WHISPER_CLI`. For an HTTP endpoint configure `TOME_TRANSCRIPTION_URL`, `TOME_TRANSCRIPTION_MODEL` and the service key if required. Keep keys on the host. [Test voice and dictation](chat-and-voice.md#speak-to-an-agent)

## Encryption at Rest

On first startup, tome generates a 32-byte random master key in `master.key` beside that database with file mode `0600`. Each saved OAuth token bundle, API key, custom endpoint key, MCP environment block, A2A bearer token and Discord bot token is encrypted with AES-256-GCM (`v1:<iv>:<tag>:<ciphertext>`) before being written to SQLite.

In **Settings → Data & Backup → Credential storage**, move the key to the [system keychain](credential-storage.md) or keep it in the private file. The host checks the key identity independently of where it is stored. It rejects symbolic links and multiple hard links for both the key file and a keychain reference. Export the key separately for recovery.

## Expiration and reconnecting

The sign-in dialog uses the device code lifetime reported by the provider and clears expired codes. When a saved sign-in expires, tome renews it and encrypts the new credential. Concurrent model list requests share one renewal per account.

If renewal fails, choose **Reconnect** under **Connected providers**. If tome cannot read a saved sign-in, check the [workspace key](credential-storage.md). To replace that sign-in, choose **Disconnect** and sign in again. Other accounts remain available.

A provider can ask tome to check a device code less often. Leave the dialog open while you confirm sign-in. If a token request fails, use the status and error code to troubleshoot. For `invalid_grant`, sign in again. Keep authorization codes, callback URLs and token responses private.

## Remote MCP sign-in

tome shows **Sign-in complete** after the app connects. **One more step** means sign-in succeeded but the tools are unavailable. Open the app in **MCP apps** and reconnect to retry discovery. **Sign-in failed** means you need to start sign-in again.

Open **Settings → Apps → MCP apps → Connect app** and choose a service and workspaces. [Connect an app](connections-and-skills.md#connect-an-app) covers the sign-in controls. For an HTTP server, **Automatic** first tries to discover tools without credentials. A request for authorization lets you sign in with the browser. A service can request additional permissions later. Check the destination and requested access before continuing.

tome discovers where to sign in from the server’s authorization challenge or its published metadata. It uses an authorization code with PKCE S256 and a single-use state. The return address is `http://127.0.0.1:<host-port>/app-sign-in-callback`. Keep the host running and complete sign-in on that computer within ten minutes. A new sign-in for the same app replaces the previous link.

In the desktop window, **Continue** opens your default browser. If nothing opens, check that your computer has a working default browser, then choose **Open again**. On Linux the desktop uses `xdg-open`. Return to **Apps** to check the connection and review the available tools.

If the browser approves access but cannot return to the host, leave the sign-in open in tome. This can happen when you use a forwarded port. Expand **Browser couldn’t return?** after choosing **Continue**. Copy the full address from your browser’s last page, paste it into **Return address** and choose **Finish sign-in**. Only use the address from your own current attempt. Keep it out of chat and support logs. If the attempt expired or you already completed it, check the app status before starting a new one.

- If the service supports public client registration, tome registers as a native app using its loopback return address.
- If you already registered a public client, use **Browser sign-in → Use a registered client ID**. Use the exact return address shown in the form. After the first successful sign-in, tome remembers which service issued that registration, even after sign-out. If the service changes, check the destination and use **Change sign-in** to supply the new registration.
- An operator with a published HTTPS client metadata document can set `TOME_MCP_CLIENT_METADATA_URL` before starting the host. Services advertising support can use this document instead of registering a new client. The document must describe this client and its callback.
- If the server accepts only a token, choose **Access token**. Use HTTPS for remote credentials. Browser sign-in also works with HTTP endpoints on the same loopback origin for local development.

Saved browser grants are encrypted. When the service provides a refresh token, tome can renew an expiring grant. An authorization rejection can trigger one renewal and a retry. A revoked grant requires a new sign-in. If the service rejects an automatic client registration during renewal, the next sign-in requests a new one. If you entered a client ID, check it with the service and use **Change sign-in** to correct it. **Sign out** removes the local grant and disconnects the tools. Revoke provider access at the service itself to invalidate the remote grant.

### Connect GitHub

1. Choose **GitHub** in **Connect app**. Keep **Browser sign-in** selected and choose **Set up sign-in** on the host.
2. Use **Register a GitHub client** to open [GitHub developer settings](https://github.com/settings/developers). Copy the callback address shown in tome. With the default port it is `http://127.0.0.1:4188/app-sign-in-callback`.
3. Enter the client ID and the secret GitHub issued. Choose **Save and connect** and review the requested access before continuing. Each registration stays on this host for this connection. The **Access token** option accepts a scoped bearer token instead. [GitHub MCP server](https://github.com/github/github-mcp-server)

A host operator can supply defaults in `TOME_GITHUB_CLIENT_ID` and `TOME_GITHUB_CLIENT_SECRET`. Restart the host after changing those variables. A registration saved in Apps takes priority over both defaults.

## Connect a Google Workspace app

When you add or reconfigure a Google Workspace preset, use Google sign-in. The host rejects manual access tokens for these requests. Existing connections keep their saved credentials.

1. Select **Settings → Apps → MCP apps → Connect app**. Choose Gmail, Google Calendar or Google Drive. For Gmail, choose **Read only** or **Read, draft and send**. Choose the workspaces with access and select **Set up Google sign-in**.
2. If tome asks for a client, open **Register a Google client**. For personal use, follow [Google's setup guide](https://developers.google.com/workspace/gmail/api/guides/configure-mcp-server). Use a web application client for an AI agent. Copy the return address shown in tome into Google's authorized redirect URIs. The default is `http://127.0.0.1:4188/google-workspace-callback`. Your Google Cloud project must have the matching API and MCP service enabled.
3. Enter the client ID and any issued secret in the setup window on the host. Choose **Save and connect**, then **Continue to Google**. Complete consent in your browser. When a registration is already available, go straight to **Continue to Google**.
4. Check that the app reports **Connected** and lists tools. If Google accepted your sign-in but discovery failed, check the enabled services and the error in Apps, then choose **Reconnect**.

A host operator can set `TOME_GOOGLE_CLIENT_ID` and `TOME_GOOGLE_CLIENT_SECRET` before starting the host. A registration saved on a connection overrides these defaults. Use **Change sign-in** with both fields blank to remove a local override. **Sign out** keeps the registration and removes the local grant. Never put a client secret or a token in chat.

Each connection requests offline access and its own read scope. Gmail adds `gmail.compose` when you choose **Read, draft and send**. Calendar and Drive use read-only scopes. To change Gmail's permission level, remove the connection and add it with the desired access. You can revoke an earlier grant in your Google Account.

tome uses PKCE and a single-use state that expires after ten minutes. It stores returned credentials encrypted and renews expiring access tokens. Disabling or deleting the app cancels its pending sign-in. A revoked grant requires a new sign-in.

Canceling a pending connection invalidates its callback, including while discovery or a token exchange is running. A retry starts a new attempt.
