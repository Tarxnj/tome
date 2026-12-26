import { afterEach, expect, test, vi } from "vitest";
import type { OAuthCredential } from "../src/auth/auth-provider.ts";
import { anthropicOAuth } from "../src/auth/oauth/anthropic.ts";
import { githubCopilotOAuth } from "../src/auth/oauth/github-copilot.ts";
import { kimiCodingOAuth } from "../src/auth/oauth/kimi-coding.ts";
import { metaOAuth } from "../src/auth/oauth/meta.ts";
import { openaiChatGPTOAuth } from "../src/auth/oauth/openai-chatgpt.ts";
import { openaiCodexOAuth } from "../src/auth/oauth/openai-codex.ts";
import { xaiOAuth } from "../src/auth/oauth/xai.ts";

afterEach(() => vi.unstubAllGlobals());
const credential: OAuthCredential = {
	type: "oauth",
	access: "before",
	refresh: "saved",
	expires: 0,
	clientId: "test-client",
};
const secret = "private-response-value";
const refusal = {
	error: "invalid_grant",
	error_description: secret,
	access_token: secret,
	refresh_token: secret,
};

test.each([
	anthropicOAuth,
	githubCopilotOAuth,
	kimiCodingOAuth,
	metaOAuth,
	openaiChatGPTOAuth,
	openaiCodexOAuth,
	xaiOAuth,
])("$name refresh reports the status without exposing the provider payload", async (provider) => {
	const http = vi.fn(async () => Response.json(refusal, { status: 401, statusText: secret }));
	vi.stubGlobal("fetch", http);
	const request = provider.refresh(credential, new AbortController().signal);
	await expect(request).rejects.toThrow("401");
	await expect(request).rejects.not.toThrow(secret);
	expect(http).toHaveBeenCalledOnce();
});

test.each([kimiCodingOAuth, metaOAuth, openaiCodexOAuth])(
	"$name keeps partial device credentials out of a malformed-grant error",
	async (provider) => {
		const notify = vi.fn();
		vi.stubGlobal("fetch", async () => Response.json({ device_auth_id: secret, device_code: secret }));
		const login = provider.login({ signal: new AbortController().signal, prompt: async () => "device_code", notify });
		await expect(login).rejects.toThrow(/Invalid .* device/);
		await expect(login).rejects.not.toThrow(secret);
		expect(notify).not.toHaveBeenCalled();
	},
);
