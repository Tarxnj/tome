import { readResponseText, waitForHeaders } from "./internal/stream-cleanup.ts";
import { cancelStream } from "./utils/abort.ts";

/** A service that converts a single spoken utterance to text. */
export type AudioTranscriber = (audio: Blob, options?: { signal?: AbortSignal; language?: string }) => Promise<string>;

/** Connect a local or hosted multipart transcription endpoint returning a JSON text field. */
export function createHttpTranscriber(options: {
	url: string;
	model: string;
	apiKey?: string;
	fetch?: typeof fetch;
}): AudioTranscriber {
	const url = new URL(options.url);
	if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) {
		throw new Error("A transcription endpoint requires an HTTP or HTTPS URL without embedded credentials.");
	}
	if (!options.model.trim()) throw new Error("A transcription model name is required.");
	return async (audio, request = {}) => {
		request.signal?.throwIfAborted();
		if (!audio.size) throw new Error("The audio recording is empty.");
		const format = audio.type.split(";")[0]?.split("/")[1]?.replace(/^x-/, "") ?? "wav";
		const extension = format === "mp4" ? "m4a" : format === "mpeg" ? "mp3" : format;
		const form = new FormData();
		form.set("file", audio, `speech.${/^[a-z0-9]+$/.test(extension) ? extension : "bin"}`);
		form.set("model", options.model);
		if (request.language) form.set("language", request.language);
		const pending = (options.fetch ?? fetch)(url, {
			method: "POST",
			body: form,
			redirect: "error",
			...(options.apiKey ? { headers: { authorization: `Bearer ${options.apiKey}` } } : {}),
			...(request.signal ? { signal: request.signal } : {}),
		});
		const response = await waitForHeaders(pending, request.signal);
		if (!response.ok) {
			cancelStream(response.body);
			throw new Error(`The transcription service returned HTTP ${response.status}.`);
		}
		const payload: unknown = JSON.parse(await readResponseText(response, request.signal));
		if (typeof payload !== "object" || payload === null || !("text" in payload) || typeof payload.text !== "string")
			throw new Error("The transcription service returned an invalid transcript.");
		return payload.text.trim();
	};
}
