import type { AppExtension } from "../../../src/extensions/app-registry.js";
import { HttpError, sendJson, readRequestBody } from "@tome/spine/http";
import { localSpeaker } from "./speech.js";
import { createLocalTranscriber } from "./transcription.js";
import { createHttpTranscriber } from "@tome/ai/audio";
import { raceWithAbort } from "@tome/spine/platform";
export const voiceApp: AppExtension = {
	name: "voice",
	start({ options }) {
		const speak = process.env.TOME_ESPEAK_CLI ? localSpeaker(process.env.TOME_ESPEAK_CLI) : null;
		const voiceUrl = process.env.TOME_TRANSCRIPTION_URL;
		const localModel = process.env.TOME_WHISPER_MODEL;
		const voice =
			options.voice ??
			(localModel
				? {
						label: "Whisper on your host",
						transcribe: createLocalTranscriber(localModel, process.env.TOME_WHISPER_CLI),
					}
				: voiceUrl
					? {
							label: new URL(voiceUrl).host,
							transcribe: createHttpTranscriber({
								url: voiceUrl,
								model: process.env.TOME_TRANSCRIPTION_MODEL || "whisper-1",
								...(process.env.TOME_TRANSCRIPTION_KEY !== undefined && {
									apiKey: process.env.TOME_TRANSCRIPTION_KEY,
								}),
							}),
						}
					: null);
		return {
			async handle({ req, res, url, method }) {
				const path = url.pathname;
				if (method === "GET" && path === "/api/voice") {
					sendJson(res, 200, { service: voice?.label ?? null, ...(speak ? { hostPlayback: true } : {}) });
					return true;
				}
				if (method === "POST" && path === "/api/voice/speak") {
					if (!speak) throw new HttpError(409, "Host speech is not configured.");
					if (req.headers["content-type"]?.split(";")[0] !== "text/plain")
						throw new HttpError(415, "Send plain text.");
					const text = (await readRequestBody(req, 12000)).toString("utf8").trim();
					if (!text || text.length > 3000)
						throw new HttpError(400, "Provide up to 3,000 characters for playback.");
					const controller = new AbortController();
					res.once("close", () => controller.abort());
					const wav = await speak(text, controller.signal);
					res.writeHead(200, {
						"content-type": "audio/wav",
						"cache-control": "no-store",
						"content-length": wav.length,
					});
					res.end(wav);
					return true;
				}
				if (method === "POST" && path === "/api/voice/transcribe") {
					if (!voice) throw new HttpError(409, "Configure a transcription service to record audio here.");
					const type = req.headers["content-type"]?.split(";")[0];
					if (!type || !["audio/wav", "audio/webm", "audio/ogg", "audio/mp4", "audio/mpeg"].includes(type))
						throw new HttpError(415, "Unsupported audio format.");
					const bytes = await readRequestBody(req, 8 * 1024 * 1024);
					if (!bytes.length) throw new HttpError(400, "The recording is empty.");
					const controller = new AbortController();
					const onClose = () => controller.abort();
					res.once("close", onClose);
					try {
						const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(60_000)]);
						const audio = new Blob([new Uint8Array(bytes)], { type });
						const text = await raceWithAbort(voice.transcribe(audio, { signal }), signal);
						sendJson(res, 200, { text });
					} catch (error) {
						if (controller.signal.aborted) return true;
						throw new HttpError(502, error instanceof Error ? error.message : "Transcription failed.");
					} finally {
						res.off("close", onClose);
					}
					return true;
				}

				return false;
			},
		};
	},
};
