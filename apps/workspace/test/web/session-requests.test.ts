import { afterEach, expect, it, vi } from "vitest";

afterEach(() => {
	vi.unstubAllGlobals();
	vi.resetModules();
});

function browser(paired = false) {
	vi.stubGlobal("document", {
		querySelector: (query: string) => (paired && query.includes("tome-device") ? {} : null),
	});
	const send = vi.fn<typeof fetch>();
	vi.stubGlobal("fetch", send);
	return send;
}

it("shares one token request and ignores a non-string session response", async () => {
	const send = browser();
	send
		.mockResolvedValueOnce(Response.json({ token: { text: "malformed" } }))
		.mockResolvedValueOnce(Response.json({ token: "valid" }));
	const { ensureSessionToken } = await import("../../web/src/lib/session-token.js");
	expect(await Promise.all([ensureSessionToken(), ensureSessionToken()])).toEqual(["", ""]);
	expect(send).toHaveBeenCalledTimes(1);
	expect(await ensureSessionToken()).toBe("valid");
});

it("fetches again after an expired session and preserves the server error", async () => {
	const send = browser();
	send
		.mockResolvedValueOnce(Response.json({ token: "first" }))
		.mockResolvedValueOnce(Response.json({ error: "Session expired" }, { status: 401 }))
		.mockResolvedValueOnce(Response.json({ token: "second" }))
		.mockResolvedValueOnce(Response.json({ value: 4 }));
	const { requestJson } = await import("../../web/src/lib/http-client.js");
	await expect(requestJson("/api/item")).rejects.toThrow("Session expired");
	await expect(requestJson("/api/item")).resolves.toEqual({ value: 4 });
	expect(new Headers(send.mock.calls[3]?.[1]?.headers).get("x-tome-token")).toBe("second");
});

it("a paired browser uses its cookie without requesting a desktop token", async () => {
	const send = browser(true);
	send.mockResolvedValueOnce(Response.json({ value: 2 }));
	const { requestJson } = await import("../../web/src/lib/http-client.js");
	await expect(requestJson("/api/item")).resolves.toEqual({ value: 2 });
	expect(send).toHaveBeenCalledTimes(1);
	expect(new Headers(send.mock.calls[0]?.[1]?.headers).has("x-tome-token")).toBe(false);
});

it("rejects a broken history response before it can overwrite a chat", async () => {
	const send = browser(true);
	const message = { id: "m", role: "user", content: "hello", createdAt: "2026-12-16" };
	send
		.mockResolvedValueOnce(Response.json({ messages: [{ ...message, content: { private: "hidden" } }] }))
		.mockResolvedValueOnce(Response.json({ messages: [message], earlierThrough: 3 }));
	const { api } = await import("../../web/src/lib/workspace-api.js");
	await expect(api.getEarlierMessages("chat", 5)).rejects.toThrow("Invalid response from tome");
	await expect(api.getEarlierMessages("chat", 5)).resolves.toEqual({ messages: [message], earlierThrough: 3 });
});

it("does not let an invalid success reply stand in for saved data", async () => {
	const send = browser(true);
	send
		.mockResolvedValueOnce(Response.json({ ok: false }))
		.mockResolvedValueOnce(new Response(null, { status: 204 }))
		.mockResolvedValueOnce(Response.json({ ok: true }));
	const { api } = await import("../../web/src/lib/workspace-api.js");
	await expect(api.deleteAgent("a")).rejects.toThrow("Invalid response from tome");
	await expect(api.getAgent("a")).rejects.toThrow("Invalid response from tome");
	await expect(api.deleteAgent("a")).resolves.toEqual({ ok: true });
});

it("validates the service and playback flag on a paired device", async () => {
	const send = browser(true);
	send
		.mockResolvedValueOnce(Response.json({ service: null, hostPlayback: "false" }))
		.mockResolvedValueOnce(Response.json({ service: null, hostPlayback: false }));
	const { api } = await import("../../web/src/lib/workspace-api.js");
	await expect(api.voice()).rejects.toThrow("Invalid response from tome");
	await expect(api.voice()).resolves.toEqual({ service: null, hostPlayback: false });
});
