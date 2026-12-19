import { describe, expect, it, vi } from "vitest";
import { createHttpTranscriber } from "../src/audio.ts";
describe("HTTP audio transcription", () => {
	it("sends audio and language to the chosen service and returns the transcript", async () => {
		const send = vi.fn<typeof fetch>(async (input, init) => {
			const request = new Request(input, init);
			expect(request.url).toBe("http://localhost:8080/inference");
			expect(request.headers.get("authorization")).toBe("Bearer fixture-key");
			const form = await request.formData();
			expect(form.get("language")).toBe("en");
			expect(form.get("model")).toBe("local");
			const audio = form.get("file");
			expect(audio).toBeInstanceOf(File);
			if (!(audio instanceof File)) throw new Error("Expected an audio upload");
			expect(audio.name).toBe("speech.wav");
			expect(await audio.text()).toBe("recorded");
			return Response.json({ text: " make a note " });
		});
		const transcribe = createHttpTranscriber({
			url: "http://localhost:8080/inference",
			model: "local",
			apiKey: "fixture-key",
			fetch: send,
		});
		expect(await transcribe(new Blob(["recorded"], { type: "audio/wav" }), { language: "en" })).toBe("make a note");
	});
	it("leaves silent results empty and rejects invalid responses, empty recordings and cancelled work", async () => {
		const send = vi
			.fn<typeof fetch>()
			.mockResolvedValueOnce(Response.json({ text: " " }))
			.mockResolvedValueOnce(Response.json({ segments: [] }))
			.mockResolvedValueOnce(new Response(null, { status: 503 }));
		const transcribe = createHttpTranscriber({ url: "http://localhost:9090", model: "test", fetch: send });
		const audio = new Blob(["sample"], { type: "audio/webm;codecs=opus" });
		expect(await transcribe(audio)).toBe("");
		await expect(transcribe(audio)).rejects.toThrow(/invalid transcript/);
		await expect(transcribe(audio)).rejects.toThrow(/503/);
		await expect(transcribe(new Blob())).rejects.toThrow(/empty/);
		await expect(transcribe(audio, { signal: AbortSignal.abort() })).rejects.toThrow();
		expect(send).toHaveBeenCalledTimes(3);
		expect(() => createHttpTranscriber({ url: "file:///sample", model: "test" })).toThrow(/HTTP/);
		expect(() => createHttpTranscriber({ url: "http://localhost", model: " " })).toThrow(/model/);
	});
});
