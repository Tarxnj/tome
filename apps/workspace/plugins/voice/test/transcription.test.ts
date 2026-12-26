import { describe, expect, it, vi } from "vitest";
import { useChatHost } from "../../../test/support/chat-host.js";

describe("transcription", () => {
	const { start } = useChatHost();
	it("hands microphone uploads only to the configured transcription service", async () => {
		const transcribe = vi.fn(async (audio: Blob) => `received ${audio.size}`);
		const { call, live } = await start({ voice: { label: "Local speech", transcribe } });
		expect(await (await call("/api/voice")).json()).toEqual({ service: "Local speech" });
		const send = (type: string, body: string) =>
			call("/api/voice/transcribe", { method: "POST", headers: { "content-type": type }, body });
		expect((await fetch(`${live.url}/api/voice/transcribe`, { method: "POST", body: "sample" })).status).toBe(401);
		expect((await send("text/plain", "sample")).status).toBe(415);
		expect((await send("audio/wav", "")).status).toBe(400);
		expect(await (await send("audio/wav", "sample")).json()).toEqual({ text: "received 6" });
		transcribe.mockRejectedValueOnce(new Error("Speech service unavailable"));
		expect((await send("audio/wav", "sample")).status).toBe(502);
	});

	it("does not accept a late transcript from a service that ignores cancellation", async () => {
		const deadline = new AbortController();
		const result = Promise.withResolvers<string>();
		const started = Promise.withResolvers<void>();
		const { call } = await start({
			voice: {
				label: "Slow speech",
				transcribe: () => {
					started.resolve();
					return result.promise;
				},
			},
		});
		const timeout = AbortSignal.timeout.bind(AbortSignal);
		const clock = vi
			.spyOn(AbortSignal, "timeout")
			.mockImplementation((ms) => (ms === 60_000 ? deadline.signal : timeout(ms)));
		try {
			const response = call("/api/voice/transcribe", {
				method: "POST",
				headers: { "content-type": "audio/wav" },
				body: "clip",
			});
			await started.promise;
			deadline.abort();
			result.resolve("Late words");
			expect((await response).status).toBe(502);
		} finally {
			clock.mockRestore();
			result.resolve("");
		}
	});
});
