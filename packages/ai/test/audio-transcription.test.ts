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
	it("discards late responses and releases unread error bodies", async () => {
		const abort = new AbortController();
		const pending = Promise.withResolvers<Response>();
		const cancel = vi.fn();
		const send = vi
			.fn<typeof fetch>()
			.mockReturnValueOnce(pending.promise)
			.mockResolvedValueOnce(new Response(new ReadableStream({ cancel }), { status: 503 }));
		const transcribe = createHttpTranscriber({ url: "http://localhost", model: "local", fetch: send });
		const audio = new Blob(["sample"]);
		const result = transcribe(audio, { signal: abort.signal });
		abort.abort(new Error("recording cancelled"));
		const late = Response.json({ text: "late" });
		pending.resolve(late);
		await expect(result).rejects.toBe(abort.signal.reason);
		expect(late.bodyUsed).toBe(true);
		await expect(transcribe(audio)).rejects.toThrow(/503/);
		expect(cancel).toHaveBeenCalledOnce();
	});
	it("cancels an in-progress response read when the caller leaves", async () => {
		const abort = new AbortController();
		const reading = Promise.withResolvers<void>();
		const cancel = vi.fn();
		const body = new ReadableStream<Uint8Array>({ pull: () => reading.resolve(), cancel }, { highWaterMark: 0 });
		const transcribe = createHttpTranscriber({
			url: "http://localhost",
			model: "local",
			fetch: async () => new Response(body),
		});
		const result = transcribe(new Blob(["sample"]), { signal: abort.signal });
		await reading.promise;
		abort.abort(new Error("recording cancelled"));
		expect(cancel).toHaveBeenCalledOnce();
		await expect(result).rejects.toBe(abort.signal.reason);
		expect(body.locked).toBe(false);
	});
});

it.each([
	["audio/mp4;codecs=aac", "m4a"],
	["audio/mpeg", "mp3"],
	["audio/not+recognized", "bin"],
])("uses a safe upload name for %s", async (type, ext) => {
	const recording = new Blob(["sample"], { type });
	const transcribe = createHttpTranscriber({ url: "http://localhost/audio", model: "local" });
	vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
		const body = await new Request(input, init).formData();
		expect(body.get("file")).toMatchObject({ name: `speech.${ext}` });
		return Response.json({ text: "yes" });
	});
	try {
		await expect(transcribe(recording)).resolves.toBe("yes");
	} finally {
		vi.unstubAllGlobals();
	}
});
