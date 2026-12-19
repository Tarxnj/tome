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
});
