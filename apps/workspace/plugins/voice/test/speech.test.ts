import { getEventListeners } from "node:events";
import { afterEach, expect, it, vi } from "vitest";
import { playHostReply } from "../web/speech.js";

vi.mock("@/lib/session-token.js", () => ({ ensureSessionToken: async () => "local" }));

afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

it.each(["complete", "cancel", "decode error", "blocked"] as const)(
	"releases the reply audio and abort listener after %s",
	async (outcome) => {
		const controller = new AbortController();
		const revoke = vi.spyOn(URL, "revokeObjectURL");
		const fetch = vi.fn(async () => new Response("sound"));
		vi.stubGlobal("fetch", fetch);
		const pause = vi.fn(),
			removeAttribute = vi.fn();
		vi.stubGlobal(
			"Audio",
			class {
				onended?: () => void;
				onerror?: () => void;
				pause = pause;
				removeAttribute = removeAttribute;
				async play() {
					if (outcome === "blocked") throw new Error("Autoplay blocked");
					if (outcome === "cancel") controller.abort();
					else if (outcome === "decode error") this.onerror?.();
					else this.onended?.();
				}
			},
		);
		const playback = playHostReply("Read it", controller.signal);
		if (outcome === "blocked") await expect(playback).rejects.toThrow("Autoplay blocked");
		else if (outcome === "decode error") await expect(playback).rejects.toThrow("Playback unavailable");
		else await expect(playback).resolves.toBeUndefined();
		expect(fetch).toHaveBeenCalledWith(
			"/api/voice/speak",
			expect.objectContaining({
				body: "Read it",
				headers: { "x-tome-token": "local" },
				signal: controller.signal,
				redirect: "error",
			}),
		);
		expect(pause).toHaveBeenCalledOnce();
		expect(removeAttribute).toHaveBeenCalledWith("src");
		expect(revoke).toHaveBeenCalledOnce();
		expect(getEventListeners(controller.signal, "abort")).toHaveLength(0);
	},
);

it("does not play failed or late audio", async () => {
	const controller = new AbortController();
	const create = vi.spyOn(URL, "createObjectURL");
	vi.stubGlobal("fetch", async () => new Response("busy", { status: 503 }));
	await expect(playHostReply("error", controller.signal)).rejects.toThrow("Speech generation failed");
	vi.stubGlobal("fetch", async () => {
		controller.abort(new Error("interrupted"));
		return new Response("late");
	});
	await expect(playHostReply("late", controller.signal)).rejects.toThrow("interrupted");
	expect(create).not.toHaveBeenCalled();
});
