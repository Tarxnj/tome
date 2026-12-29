import { fauxProvider } from "@tome/ai";
import { parseSchema } from "@tome/kit/http";
import { expect, it, vi } from "vitest";
import { createTestHost } from "../../../src/extensions/testing.js";
import { OAuthSessionStateSchema } from "../contract.js";

it("connects the normal Copilot account through its blank enterprise question and device authorization", async () => {
	const app = await createTestHost();
	const { auth } = app.host;
	const original = globalThis.fetch;
	const requests: string[] = [];
	const model = auth.models.getModels("github-copilot")[0];
	if (!model) throw new Error("Missing Copilot model");
	const remote = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
		const url = new URL(input instanceof Request ? input.url : String(input));
		if (url.hostname === "127.0.0.1") return original(input, init);
		requests.push(url.href);
		switch (url.href) {
			case "https://github.com/login/device/code":
				return Response.json({
					device_code: "fixture-device",
					user_code: "FIXTURE-CODE",
					verification_uri: "https://github.com/login/device",
					expires_in: 60,
					interval: 1,
				});
			case "https://github.com/login/oauth/access_token":
				return Response.json({ access_token: "fixture-refresh" });
			case "https://api.github.com/copilot_internal/v2/token":
				return Response.json({ token: "fixture-access", expires_at: Math.floor(Date.now() / 1000) + 3600 });
			case "https://api.individual.githubcopilot.com/models":
				return Response.json({ data: [{ id: model.id, model_picker_enabled: true }] });
			default:
				throw new Error(`Unexpected fixture request: ${url.origin}${url.pathname}`);
		}
	});
	try {
		const session = auth.startOAuth("github-copilot");
		await expect.poll(() => auth.getOAuthSession(session.id)?.promptType).toBe("text");
		const current = auth.getOAuthSession(session.id);
		expect(current).toMatchObject({ promptOptional: true, promptId: expect.any(String) });
		const response = await app.request(`/api/ai/oauth/${session.id}/submit`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ code: "", promptId: current?.promptId }),
		});
		expect(response.status).toBe(200);
		await expect.poll(() => auth.getOAuthSession(session.id)?.status).toBe("waiting_device");
		expect(auth.getOAuthSession(session.id)).toMatchObject({
			userCode: "FIXTURE-CODE",
			verificationUrl: "https://github.com/login/device",
			promptId: null,
			promptOptional: false,
		});
		await expect.poll(() => auth.getOAuthSession(session.id)?.status).toBe("completed");
		expect(requests).toEqual([
			"https://github.com/login/device/code",
			"https://github.com/login/oauth/access_token",
			"https://api.github.com/copilot_internal/v2/token",
			"https://api.individual.githubcopilot.com/models",
		]);
		expect((await auth.getCatalogue()).connections.find(({ id }) => id === "github-copilot")).toMatchObject({
			ready: true,
			login: "oauth",
		});
		const receipt = await app.request(`/api/ai/oauth/${session.id}`);
		expect(await receipt.text()).not.toMatch(/fixture-access|fixture-refresh|fixture-device/);
	} finally {
		remote.mockRestore();
		await app.dispose();
	}
});

it("refuses missing and stale question IDs without consuming the current answer", async () => {
	const app = await createTestHost();
	const { auth } = app.host;
	const answers: string[] = [];
	const provider = fauxProvider({ provider: "question-fixture" }).provider;
	auth.models.setProvider({
		...provider,
		auth: {
			oauth: {
				name: "Question fixture",
				async login({ prompt }) {
					answers.push(await prompt({ type: "text", message: "Account" }));
					answers.push(await prompt({ type: "text", message: "Organization" }));
					return { type: "oauth", access: "fixture", refresh: "fixture", expires: Date.now() + 3600000 };
				},
				refresh: async (credential) => credential,
				toAuth: async (credential) => ({ apiKey: credential.access }),
			},
		},
	});
	try {
		const session = auth.startOAuth(provider.id);
		const send = (body: unknown) =>
			app.request(`/api/ai/oauth/${session.id}/submit`, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify(body),
			});
		await expect.poll(() => auth.getOAuthSession(session.id)?.promptMessage).toBe("Account");
		const first = auth.getOAuthSession(session.id);
		expect((await send({ code: "first" })).status).toBe(400);
		expect((await send({ code: "", promptId: first?.promptId })).status).toBe(400);
		expect(answers).toEqual([]);
		expect((await send({ code: "first", promptId: first?.promptId })).status).toBe(200);
		await expect.poll(() => auth.getOAuthSession(session.id)?.promptMessage).toBe("Organization");
		const second = auth.getOAuthSession(session.id);
		expect(second?.promptId).not.toBe(first?.promptId);
		expect((await send({ code: "first", promptId: first?.promptId })).status).toBe(409);
		expect(answers).toEqual(["first"]);
		expect(auth.getOAuthSession(session.id)).toBe(second);
		expect((await send({ code: "second", promptId: second?.promptId })).status).toBe(200);
		await expect.poll(() => auth.getOAuthSession(session.id)?.status).toBe("completed");
		expect((await send({ code: "duplicate", promptId: second?.promptId })).status).toBe(409);
		expect(answers).toEqual(["first", "second"]);
	} finally {
		await app.dispose();
	}
});

it("reports expired attempts and unavailable sign-in methods to the caller", async () => {
	const app = await createTestHost();
	const send = (path: string, body: object) =>
		app.request(`/api/ai/${path}`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify(body),
		});
	try {
		expect((await send("oauth/expired/submit", { promptId: "unused", code: "fixture" })).status).toBe(404);
		expect((await send("oauth/start", { provider: "unknown" })).status).toBe(400);
		expect((await send("endpoint", { id: "openai", name: "Taken", baseUrl: "http://localhost" })).status).toBe(400);
	} finally {
		await app.dispose();
	}
});

it("defaults absent question metadata to a required unanswered state", () => {
	const session = parseSchema(OAuthSessionStateSchema, {
		revision: 1,
		id: "fixture",
		provider: "fixture",
		status: "waiting_code",
		authUrl: null,
		userCode: null,
		verificationUrl: null,
		promptType: "text",
		promptMessage: "Account",
		promptPlaceholder: null,
		promptOptions: null,
		error: null,
		createdAt: "2026-01-01T00:00:00Z",
		expiresAt: "2026-01-01T00:05:00Z",
	});
	expect(session).toMatchObject({ promptId: null, promptOptional: false });
});
