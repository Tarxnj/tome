# Providers and Authentication

tome manages all AI model connections through `@tome/ai` and stores credentials encrypted on disk in `~/.tome-workspace/tome.sqlite`.

## Where the model list comes from

The tome source project can run a weekly catalog review. It builds a separate candidate and checks the generated API reference, tests and package installs. tome keeps its pinned archives. A maintainer reviews model removals, pricing and limits before [updating the framework](../README.md#update-the-framework-packages).

tome reads the models in its installed `@tome/ai` package and the endpoints you configure. The picker filters that list. All 42 built-in providers in this release use bundled catalogs. New entries for OpenAI and ChatGPT arrive when you update the tome packages, rebuild and restart the host. Signing in again renews access to an account. It does not install a new catalog or guarantee access to every listed model.

From the repository root, run `npm ci` and `npm run verify`. Restart the host after verification. For a custom endpoint, use **Discover** in its editor.

## Connection Methods

Open **Settings → AI Providers** to add or switch providers. On first launch or in Settings, use **Find a provider** to filter sign-in options, API keys and local endpoints by name. For a local server, try searching for `Ollama`. Clear the search to show all options.

### 1. Account OAuth Sign-In

Choose one of the account sign-in options supported by the provider. Eligibility and usage limits depend on the account.

- **Claude** (browser or copy-code sign-in)
- **ChatGPT** (OpenAI browser or device-code login chooser)
- **GitHub Copilot** (device-code flow)
- **OpenRouter** (browser OAuth)
- **xAI (Grok)** (device-code flow)

On desktop, follow the sign-in link in your system browser. When the provider sends you back to tome’s local page, **Sign-in complete** means the provider accepted the exchange. Close that tab and check the connected account in tome. A provider that uses a device code controls its own confirmation page. Enter the code from tome there and return to the app. If the browser blocks clipboard access, **Could not copy** appears. You can still select the displayed code or type it manually.

If the page says **Sign-in failed**, start again from the app. If you chose a manual method, paste the requested code or redirect into the sign-in dialog. Keep codes and redirect URLs out of chat. tome encrypts eligible credentials in SQLite and renews them through `@tome/ai`.

### 2. Developer API Keys

Choose a provider under **Bring your API key**, paste its key and select **Save key**.

- Anthropic
- OpenAI
- Google Gemini
- xAI (Grok)
- OpenRouter
- OpenCode Console and OpenCode Go
- DeepSeek
- Groq
- Mistral

Choose Console or Go to save an [OpenCode API key](https://opencode.ai/docs/console/api) for that catalog. The host also accepts `OPENCODE_API_KEY` for both. Saving a key loads the local model list. Send a short request to verify access with the provider.

Environment variables (such as `ANTHROPIC_API_KEY` or `OPENAI_API_KEY`) are also detected automatically as read-only environment connections if present when starting the server.

### 3. Local and Custom OpenAI-Compatible Endpoints

Connect any OpenAI-compatible HTTP endpoint:

- **Ollama** (preset `http://127.0.0.1:11434/v1`)
- **LM Studio** (preset `http://127.0.0.1:1234/v1`)
- **Custom endpoint** (vLLM, LiteLLM, llama.cpp server, or hosted compatible gateways)

Click **Discover** in the endpoint dialog to query `/models` and populate available model IDs automatically, or type any model ID manually.

If tome cannot open a saved custom provider key on refresh, it drops that endpoint from the active catalog. Check the provider named in the host warning and save a valid key again. The warning leaves out the key.

## Control prompt cost

Open **⋯ → Conversation details** after a reply. Input includes new input, cache reads and cache writes. Providers that omit cache counters can report all prompt tokens as input. A zero in a cache field means no tokens were reported in that category. When a price is available, the estimate includes the cache rates. Check the provider's usage page for actual charges.

Use [Context and spending](chat-and-voice.md#continue-a-conversation) to see what takes up space before trimming instructions or disconnecting a tool. tome estimates section sizes locally. A request can reuse cached content at a different rate, so a section’s share of tokens cannot establish its dollar cost. The spending charts use the saved usage record for each reply. Check your provider’s invoice for other activity, such as summary requests.

The first request includes the agent instructions, enabled tool definitions and your message. An agent with many connected apps can send much more than the text you typed. Use **Tool access** to keep only the tools this agent needs. That changes all its conversations. A separate chat-only agent can have no tools. Code Mode stays on for the default agent and looks up script signatures when needed. It can still call the same permitted tools.

Keep using the same conversation for related requests. tome supplies a session identifier to providers that support it. The usual retention preference is short. Set `TOME_CACHE_RETENTION=long` in the host environment before startup to request longer retention on supporting providers. Providers determine eligibility and billing. Changes to the model, instructions or tool list can prevent prefix reuse. tome makes no background requests just to keep the cache warm. Automatic compaction can issue a separate summary request.

## Speech input

Voice input is separate from model sign-in. For a local executable set `TOME_WHISPER_MODEL` and optionally `TOME_WHISPER_CLI`. For an HTTP endpoint configure `TOME_TRANSCRIPTION_URL`, `TOME_TRANSCRIPTION_MODEL` and the service key if required. Keep keys on the host. [Test voice and dictation](chat-and-voice.md#speak-to-an-agent)

## Encryption at Rest

On first startup, tome generates a 32-byte random master key at `~/.tome-workspace/master.key` with file mode `0600`. Every OAuth token bundle, API key, custom endpoint key, MCP environment block, and A2A Bearer token is encrypted with AES-256-GCM (`v1:<iv>:<tag>:<ciphertext>`) before being written to SQLite.

Keep the master key in a private regular file. tome refuses a symbolic link or a file with multiple hard links. A read-only worker can use a private key file without changing its permissions.

## Expiration and reconnecting

The sign-in dialog uses the device code lifetime reported by the provider. Starting another sign-in for that provider cancels the old flow. Expired codes are cleared. Once connected, tome refreshes an expired account and stores the rotated credential encrypted. Concurrent catalog reads share an in-flight renewal. A revoked credential is shown as unavailable with a reconnect action. [Chat model and effort controls](chat-and-voice.md)

## Remote MCP sign-in

tome shows **Sign-in complete** after the app connects. **One more step** means sign-in succeeded but the tools are unavailable. Open the app in **MCP apps** and reconnect to retry discovery. **Sign-in failed** means you need to start sign-in again.

Open **Apps & A2A → MCP apps → + Connect app** and select the service and workspaces. Compatible remote services use the provider’s protected-resource and authorization-server metadata. tome registers a public client when supported and starts a browser authorization-code flow with PKCE. The callback is `http://127.0.0.1:<host-port>/app-sign-in-callback`. Keep the host running and complete sign-in on that computer. A sign-in request expires after ten minutes. Existing encrypted grants survive a restart. When the service revokes a grant, open the app card and sign in again.

For GitHub, the host owner registers an app with that callback, sets `TOME_GITHUB_CLIENT_ID` and supplies `TOME_GITHUB_CLIENT_SECRET` when the registration requires it. Restart the host after setting the environment. tome can use only the account and repositories the user authorized. The **Access token** option also accepts an existing scoped bearer token. [GitHub MCP](https://github.com/github/github-mcp-server)

## Connect a Google Workspace app

1. Enable the Gmail, Calendar or Drive API and its corresponding Workspace MCP service. Create an AI-agent OAuth client in your Google Cloud project. For a web client using tome’s default port, register `http://127.0.0.1:4188/google-workspace-callback` as its authorized redirect URI. Match the port if you change it. [Google Workspace MCP setup](https://developers.google.com/workspace/guides/configure-mcp-servers)
2. Set `TOME_GOOGLE_CLIENT_ID` for the tome server. For a client issued a secret, also set `TOME_GOOGLE_CLIENT_SECRET`. Restart the host.
3. Open **Apps & A2A → MCP apps → + Connect app**. Choose Gmail, Google Calendar or Google Drive. For Gmail, choose **Read only** or **Read, draft and send**. Choose the workspaces with access. Select **Set up Google sign-in**, then **Continue to Google** to complete consent. Use **Sign in to Google** on a saved connection to retry.
4. Check that the app reports **Connected** and lists tools. If Google accepted your sign-in but discovery failed, check the enabled services and the error in Apps, then choose **Reconnect**.

Each connection requests offline access and its own read scope. Gmail adds `gmail.compose` when you choose **Read, draft and send**. Calendar and Drive use read-only scopes. To change Gmail's permission level, remove the connection and add it with the desired access. You can revoke an earlier grant in your Google Account.

tome uses PKCE and a single-use state that expires after ten minutes. It stores returned credentials encrypted and renews expiring access tokens. Disabling or deleting the app cancels its pending sign-in. A revoked grant requires a new sign-in. A custom HTTP app can use a bearer token you supply. Replace an expired manual token by adding the connection with a new token.

Canceling a pending connection invalidates its callback, including while discovery or a token exchange is running. A retry starts a new attempt. Model-provider sign-in updates carry a revision so that a late HTTP response cannot replace a newer failure, cancellation or success shown in the browser.
