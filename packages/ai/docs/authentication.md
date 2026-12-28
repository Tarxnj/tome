# Authentication

A provider declares its supported login methods. A `Models` collection resolves credentials for model requests. The application supplies the credential store and the interface that shows login prompts.

## Login and credential storage

`models.login(providerId, "oauth", { prompt, notify, signal })` starts the provider's OAuth flow and stores its returned credential. Providers with API-key login use `"api_key"`. A cancelled prompt does not save its response. You can supply `onCredentialCommit()` on the interaction to disable cancellation as soon as the store starts the write. Wait for `models.login()` to settle before reporting success or failure.

`prompt` receives selections, text, secret input or a manual authorization code. `notify` receives a browser URL, device code or progress message. The application displays these events and opens the browser. The AI library does not implement a terminal interface or launch the browser itself.

`getAuth()` resolves a usable credential and returns the request authentication. Concurrent refreshes share the credential store's update operation. The store writes the replacement before later callers use it. The in-memory store keeps credentials only for the current process. A file store survives restarts.

An OAuth refresh already in progress can save a rotated token even after the requesting caller cancels. A separate 15-second deadline releases the credential lock if the refresh stalls. A late result cannot overwrite a replacement account.

The `tome-ai login <provider>` command uses `auth.json` in its current directory. Applications that use the library choose their own store location. Secrets do not belong in session messages or telemetry.

Closing the terminal input or pressing Ctrl+C during sign-in cancels pending prompts. The command discards credentials returned after cancellation and leaves the existing file unchanged.

The command preserves other saved entries and restricts the file to its owner's access. An existing file must contain a JSON object. Invalid JSON syntax, arrays, `null` and other scalar roots fail before login without changing the file. Repair or move the file before trying again.

## Supported OAuth flows

| Provider        | Login                                        | Renewal                                                                          |
| --------------- | -------------------------------------------- | -------------------------------------------------------------------------------- |
| OpenAI ChatGPT  | Browser callback or full redirect URL        | Refresh token, retaining the issued client ID and granted scopes                 |
| Legacy ChatGPT  | Browser callback or device code              | Refresh token, with an account ID read from the access token                     |
| Google AI Ultra | Browser callback or full redirect URL        | Refresh token and the private key saved at sign-in                               |
| Anthropic       | Browser callback or copied code              | Refresh token                                                                    |
| GitHub Copilot  | Device code, with optional Enterprise domain | Renewed account token and account-specific model catalog                         |
| OpenRouter      | Browser callback or pasted code              | Permanent API key, with no periodic token refresh                                |
| Kimi Code       | Device code                                  | Refresh token, with bounded retries for transient failures                       |
| Meta            | Device code followed by an API-key exchange  | A new API key minted from the saved identity token                               |
| xAI             | Device code                                  | Refresh token, retaining the previous token when the response does not rotate it |

[Register Google AI Ultra](../README.md#google-ai-ultra) with your desktop OAuth client before login. The account must grant access to its plan quota. If the stored credential loses its private key, sign in again.

Meta's identity token cannot renew itself. A rejected identity requires another login. Copilot filters models through the authenticated account's capabilities and policies. Its login can enable known, eligible models. A credential refresh does not retry a throttled catalog request. Login and refresh store `availableModelIds` for chat and `availableClassifierModelIds` for decision models. A valid empty list hides that model type; an absent or malformed list leaves its catalog available.

OpenAI ChatGPT sign-in belongs to the `openai` provider. Pass `getDeviceId` in the fourth `models.login()` argument. It must return a UUID that identifies the installation; the application owns its persistence. An optional `agentName` labels the application during authorization. The callback issues a client ID, which is saved with the credential and used during renewal. The grant must include direct token usage. This login uses the OpenAI Responses API, excludes classifier models, and omits API-key-only request fields such as temperature and maximum output tokens. The `openai-codex` provider remains a separate login and request route.

## Callbacks and cancellation

Browser flows use a local HTTP callback server. The server checks the callback path and state when the provider supports state. The listener rejects repeated parameters and contradictory success and error fields without closing the attempt. A valid callback can still complete it. Pasted redirect URLs use the same checks. It claims one callback before exchanging a code. A second callback cannot repeat that exchange. Each listener keeps the redirect path, state and code exchange it received at startup, even if the caller reuses the options object for another login.

The callback can race with a manual prompt. A completed browser login cancels the unused prompt. Pasting a code cancels an unclaimed callback. Each flow closes its listener after success or failure. Callback failures reject the login and produce an error page.

ChatGPT registration has its own callback handler. A provider rejection is reported before checking state or an authorization code, because a rejected authorization can omit both. An invalid success callback returns an error page and leaves the login available for another callback. The application's manual prompt must honor the supplied abort signal.

OpenAI ChatGPT uses port 1455 and requires that port to be available. Its manual prompt accepts the complete redirect URL, including the code, state and issued client ID. The registered redirect is `http://127.0.0.1:1455/auth/callback`. Legacy ChatGPT also uses port 1455; if occupied, its manual prompt remains available. Anthropic first tries port 53692, then an available port. OpenRouter uses an available port and a random callback path. `TOME_OAUTH_CALLBACK_HOST` selects the listening host for these flows without changing a provider's registered redirect.

Device flows honor the server's polling interval and expiry. A slow-down reply updates the interval. Cancellation stops the waiting period. A failed server reply does not create credentials.

## Runtime loading

OAuth modules load when needed. Node callback modules stay outside browser-facing imports. A Node bundle can call `registerLazyOAuthFlows()` from `@tome/ai/lazy-oauth` to retain literal dynamic imports as lazy chunks. Normal installed packages use their default module loaders.

The toolkit includes direct ChatGPT and legacy ChatGPT authentication. Hosted partner authentication is excluded.

## Provider configuration

API-key providers prefer a stored key, then their declared environment variables in order. Request-scoped `env` values override ambient variables. The default authentication context ignores blank ambient values. The application chooses the credential store; the adapters do not create another store.

Qwen Token Plan separates Team and Individual keys in each region. Team uses `QWEN_TOKEN_PLAN_TEAM_API_KEY` or `QWEN_TOKEN_PLAN_TEAM_CN_API_KEY`. Individual uses `QWEN_TOKEN_PLAN_INDIVIDUAL_API_KEY` or `QWEN_TOKEN_PLAN_INDIVIDUAL_CN_API_KEY`. Each plan falls back to the older `QWEN_TOKEN_PLAN_API_KEY` or `QWEN_TOKEN_PLAN_CN_API_KEY` for its region.

Anthropic resolves a stored key before `ANTHROPIC_AUTH_TOKEN`, `ANTHROPIC_OAUTH_TOKEN` and `ANTHROPIC_API_KEY`. The auth token becomes a bearer header. Workload identity federation is the fallback after those credentials. It needs the federation rule ID, organization ID and identity-token file. Optional service-account and workspace IDs travel as provider configuration.

Amazon Bedrock can save a bearer key or a profile, or use the AWS SDK's credential chain. Connecting a source confirms configuration. Send a model request to verify access.

```ts
await models.completeSimple(model, context, {
	env: { AWS_PROFILE: "scoped" },
});
```

1. For Bedrock, `models.stream` and `models.complete` accept a `bearerToken` or `profile` directly. The token takes priority over `apiKey`, followed by a saved bearer key. A direct profile sets `AWS_PROFILE` for the request. Empty or whitespace-only values for either option fail.
2. Providing a Bedrock credential field in the request's `env` selects credentials for that request alone. The resolver checks the supplied bearer token, profile, complete static key pair, container credentials and web identity in that order. Static keys need both `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY`. Include `AWS_SESSION_TOKEN` in the same request if needed. Blank or incomplete selections fail.
3. Otherwise, a saved profile takes priority over the authentication context. A request that changes only the region or proxy keeps normal credential lookup.

On Node, a profile selected by a request, saved configuration or custom `authContext` uses the SDK's profile provider. A missing or rejected profile fails. The SDK follows the profile's own `source_profile`, SSO or web identity configuration. Only profiles discovered by the default context keep the SDK's default chain. The SDK receives credentials separately from model content and observations.

A custom API-key resolver can read the original request values in `requestEnv` and use `ctx.env` for merged lookups. On Node, a custom context can also supply either role source below.

| Source       | Required settings                                                                | Optional settings                                                                                                                 |
| ------------ | -------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| ECS          | `AWS_CONTAINER_CREDENTIALS_RELATIVE_URI` or `AWS_CONTAINER_CREDENTIALS_FULL_URI` | `AWS_CONTAINER_AUTHORIZATION_TOKEN` or `AWS_CONTAINER_AUTHORIZATION_TOKEN_FILE`; the file takes precedence when both are supplied |
| Web identity | `AWS_ROLE_ARN` and `AWS_WEB_IDENTITY_TOKEN_FILE`                                 | `AWS_ROLE_SESSION_NAME`; otherwise a new session name is generated                                                                |

Unset scoped authorization tokens, token files, alternate container URIs and role-session names are not borrowed from ambient variables. Partial configuration for a selected role fails the request. The SDK validates container endpoint URLs and reads the selected token file. New invocations read rotated token files. Profile, SSO and STS web-identity requests share the selected proxy handler, including one selected after regional endpoint resolution. ECS metadata uses its SDK credential provider's own HTTP handler. Unscoped requests retain the SDK's ordinary credential chain.

Google Vertex accepts `GOOGLE_CLOUD_API_KEY` or Application Default Credentials. ADC also needs a project and location. Configure `GOOGLE_CLOUD_PROJECT` or `GCLOUD_PROJECT`, plus `GOOGLE_CLOUD_LOCATION`. A saved credentials-file path overrides `GOOGLE_APPLICATION_CREDENTIALS`; otherwise the default gcloud ADC path is checked. The setup flow can save project, location and a service-account file path. The model collection passes the resolved project, location and any configured file path to the Vertex client, including values supplied by a custom `authContext`.

Cloudflare Workers AI needs an API key and account ID. AI Gateway also needs a gateway ID. Stored fields merge individually with environment values, so a saved key can use an ambient account or gateway. Gateway authentication uses `cf-aig-authorization` and removes ordinary provider authorization headers. Endpoint placeholders are filled from the resolved account and gateway without changing the catalog model.

Azure uses its own API key and endpoint configuration. Endpoint and deployment errors appear in the returned stream. A deployment override changes the outgoing request's model name while retaining the catalog model ID. OpenCode routing adds `x-opencode-session` when a session ID exists, unless the caller already supplied that header in any letter case.

OpenRouter's account-specific catalog helper requests `/models/user`. Cancelling a check stops waiting for headers or a stalled response body so a replacement account can start its own check. It keeps permitted chat models, applies reported limits and prices, and retains image and classifier models. Missing authentication leaves the catalog unchanged. A 401, 403 or 404 also preserves it. Other failures reject the refresh. Zero or absent reported limits retain catalog defaults, and invalid or negative base prices become zero.
