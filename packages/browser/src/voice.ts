import type { AudioTranscriber } from "@tome/ai/audio";

interface VoiceInput {
	pause(paused: boolean): void;
	finish(): void;
}
type SpeechResult = { isFinal: boolean; 0: { transcript: string } };
interface BrowserRecognition {
	continuous: boolean;
	interimResults: boolean;
	lang: string;
	onresult: ((event: { resultIndex: number; results: ArrayLike<SpeechResult> }) => void) | null;
	onerror: ((event: { error: string }) => void) | null;
	onend: (() => void) | null;
	start(): void;
	stop(): void;
	abort(): void;
}
function browserRecognition() {
	const host = globalThis as typeof globalThis & {
		SpeechRecognition?: new () => BrowserRecognition;
		webkitSpeechRecognition?: new () => BrowserRecognition;
	};
	return host.SpeechRecognition ?? host.webkitSpeechRecognition;
}
export function hasBrowserRecognition() {
	return Boolean(browserRecognition());
}

function encodeWav(frames: Float32Array[], rate: number): Blob {
	const samples = frames.reduce((sum, frame) => sum + frame.length, 0);
	const bytes = new ArrayBuffer(44 + 2 * samples);
	const view = new DataView(bytes);
	const tag = (pos: number, value: string) => {
		for (let i = 0; i < value.length; i++) view.setUint8(pos + i, value.charCodeAt(i));
	};
	tag(0, "RIFF");
	view.setUint32(4, 36 + samples * 2, true);
	tag(8, "WAVE");
	tag(12, "fmt ");
	view.setUint32(16, 16, true);
	view.setUint16(20, 1, true);
	view.setUint16(22, 1, true);
	view.setUint32(24, rate, true);
	view.setUint32(28, rate * 2, true);
	view.setUint16(32, 2, true);
	view.setUint16(34, 16, true);
	tag(36, "data");
	view.setUint32(40, samples * 2, true);
	let offset = 44;
	for (const frame of frames)
		for (const value of frame) {
			view.setInt16(offset, Math.max(-1, Math.min(1, value)) * (value < 0 ? 32768 : 32767), true);
			offset += 2;
		}
	return new Blob([bytes], { type: "audio/wav" });
}

async function openInput(
	transcribe: AudioTranscriber | undefined,
	signal: AbortSignal,
	onText: (text: string) => void | Promise<void>,
	onError: (message: string) => void,
): Promise<VoiceInput> {
	signal.throwIfAborted();
	if (!transcribe) {
		const Speech = browserRecognition();
		if (!Speech) throw new Error("Provide an audio transcriber to enable voice in this browser.");
		const recognition = new Speech();
		let paused = false;
		let running = true;
		const resume = () => {
			if (paused || running || signal.aborted) return;
			try {
				recognition.start();
				running = true;
			} catch (error) {
				onError(String(error));
			}
		};
		recognition.continuous = true;
		recognition.interimResults = false;
		recognition.lang = navigator.language;
		let pending = Promise.resolve();
		recognition.onresult = (event) => {
			if (paused || signal.aborted) return;
			for (let i = event.resultIndex; i < event.results.length; i++) {
				const result = event.results[i];
				if (result?.isFinal && result[0].transcript.trim()) {
					const text = result[0].transcript.trim();
					pending = pending
						.then(async () => {
							if (!signal.aborted) await onText(text);
						})
						.catch((error) => {
							if (!signal.aborted) onError(String(error));
						});
				}
			}
		};
		recognition.onerror = ({ error }) => {
			if (error === "aborted" || error === "no-speech") return;
			onError(`Browser speech recognition failed (${error}). Try keyboard dictation or a local transcriber.`);
		};
		recognition.onend = () => {
			running = false;
			resume();
		};
		const close = () => {
			paused = true;
			recognition.onend = null;
			recognition.onresult = null;
			recognition.onerror = null;
			recognition.abort();
		};
		signal.addEventListener("abort", close, { once: true });
		recognition.start();
		return {
			pause(value) {
				paused = value;
				if (value) recognition.abort();
				else resume();
			},
			finish() {
				recognition.stop();
			},
		};
	}
	if (!navigator.mediaDevices?.getUserMedia) throw new Error("Microphone access requires localhost or HTTPS.");
	const stream = await navigator.mediaDevices.getUserMedia({
		audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
	});
	let context: AudioContext | undefined;
	let released = false;
	const close = () => {
		if (released) return;
		released = true;
		signal.removeEventListener("abort", close);
		for (const track of stream.getTracks()) track.stop();
		if (context && context.state !== "closed") {
			void context.close().catch(() => console.warn("Could not close the microphone audio context."));
		}
	};
	signal.addEventListener("abort", close, { once: true });
	try {
		signal.throwIfAborted();
		for (const track of stream.getAudioTracks()) {
			track.addEventListener("ended", () => onError("Microphone disconnected. Reconnect it and start again."), {
				signal,
			});
		}
		context = new AudioContext({ sampleRate: 16_000 });
		await context.audioWorklet.addModule(new URL("./microphone-worklet.js", import.meta.url));
		signal.throwIfAborted();
		const source = context.createMediaStreamSource(stream);
		const node = new AudioWorkletNode(context, "tome-voice-capture");
		node.onprocessorerror = () => {
			if (!signal.aborted) onError("Audio capture stopped. Start the microphone again.");
		};
		const silent = context.createGain();
		silent.gain.value = 0;
		source.connect(node);
		node.connect(silent);
		silent.connect(context.destination);
		await context.resume();
		signal.throwIfAborted();
		const rate = context.sampleRate;
		let frames: Float32Array[] = [];
		let preRoll: Float32Array[] = [];
		let speechSamples = 0,
			quietSamples = 0,
			total = 0;
		let paused = false;
		let pendingResets = 0;
		let uploads = Promise.resolve();
		let queued = 0;
		const reset = () => {
			frames = [];
			preRoll = [];
			speechSamples = 0;
			quietSamples = 0;
			total = 0;
		};
		const finish = () => {
			if (speechSamples > rate * 0.12 && !signal.aborted) {
				if (queued >= 3) {
					reset();
					onError("Transcription is taking too long. Retry the call when the service is available.");
					return;
				}
				queued++;
				const blob = encodeWav(frames, rate);
				uploads = uploads
					.then(async () => {
						if (signal.aborted) return;
						const text = await transcribe(blob, { signal });
						if (text && !signal.aborted) await onText(text);
					})
					.catch((error) => {
						if (!signal.aborted) onError(error instanceof Error ? error.message : String(error));
					})
					.finally(() => {
						queued--;
					});
			}
			reset();
		};
		node.port.onmessage = (event: MessageEvent<Float32Array | "finish" | "reset">) => {
			const frame = event.data;
			if (frame === "reset") {
				pendingResets--;
				return;
			}
			if (paused || signal.aborted || pendingResets) return;
			if (frame === "finish") return finish();
			let power = 0;
			for (const value of frame) power += value * value;
			const voiced = power / frame.length > 0.0001;
			if (!frames.length && !voiced) {
				preRoll = [...preRoll.slice(-1), frame];
				return;
			}
			if (!frames.length) frames = preRoll;
			frames.push(frame);
			total += frame.length;
			quietSamples = voiced ? 0 : quietSamples + frame.length;
			if (voiced) speechSamples += frame.length;
			if (quietSamples >= rate * 0.8 || total >= rate * 25) finish();
		};
		return {
			pause(value) {
				paused = value;
				reset();
				if (!value) {
					pendingResets++;
					node.port.postMessage("reset");
				}
				for (const track of stream.getAudioTracks()) track.enabled = !value;
			},
			finish() {
				if (!paused) node.port.postMessage("finish");
			},
		};
	} catch (error) {
		close();
		throw error;
	}
}

export interface VoiceCall {
	setMuted(muted: boolean): void;
	/** Transcribe speech collected so far when using an audio transcriber. */
	finishUtterance(): void;
	/** Read a reply with the browser voice while pausing microphone input. */
	speak(text: string): void;
	interrupt(): void;
	close(): void;
}

/** Start microphone capture. Each utterance is delivered independently of any agent run. */
export async function openVoiceCall(options: {
	transcribe?: AudioTranscriber;
	signal?: AbortSignal;
	onText(text: string): void | Promise<void>;
	onError(message: string): void;
	onSpeakingChange?(speaking: boolean): void;
	/** Resolve after audio finishes. Stop playback when the signal aborts. */
	playReply?(text: string, signal: AbortSignal): Promise<void>;
	/** Playback failures are nonfatal. The microphone resumes unless muted. */
	onPlaybackError?(): void;
}): Promise<VoiceCall> {
	const owner = new AbortController();
	const signal = options.signal ? AbortSignal.any([owner.signal, options.signal]) : owner.signal;
	// Browsers can leave a permission request open after the caller hangs up.
	const cancelled = Promise.withResolvers<never>();
	const cancel = () => cancelled.reject(signal.reason);
	signal.addEventListener("abort", cancel, { once: true });
	const opening = openInput(options.transcribe, signal, options.onText, (message) => {
		if (signal.aborted) return;
		owner.abort();
		options.onError(message);
	});
	let input: VoiceInput;
	try {
		input = await Promise.race([opening, cancelled.promise]);
	} catch (error) {
		owner.abort();
		throw error;
	} finally {
		signal.removeEventListener("abort", cancel);
	}
	let muted = false;
	let current: AbortController | undefined;
	const speech = globalThis.speechSynthesis;
	const interrupt = () => {
		if (!current) return;
		const playing = current;
		current = undefined;
		playing.abort();
		if (current) return;
		if (!signal.aborted) input.pause(muted);
		options.onSpeakingChange?.(false);
	};
	signal.addEventListener("abort", interrupt, { once: true });
	signal.throwIfAborted();
	return {
		setMuted(value) {
			if (signal.aborted || value === muted) return;
			muted = value;
			if (!current) input.pause(value);
		},
		finishUtterance() {
			if (!signal.aborted) input.finish();
		},
		speak(text) {
			if (signal.aborted || !text.trim()) return;
			const previous = current;
			const playback = new AbortController();
			current = playback;
			if (previous) previous.abort();
			else {
				input.pause(true);
				options.onSpeakingChange?.(true);
			}
			if (playback.signal.aborted) return;
			const done = (failed = false) => {
				if (current !== playback) return;
				current = undefined;
				if (!signal.aborted) input.pause(muted);
				options.onSpeakingChange?.(false);
				if (failed) options.onPlaybackError?.();
			};
			try {
				if (options.playReply) {
					void options.playReply(text, playback.signal).then(
						() => done(),
						() => done(true),
					);
					return;
				}
				if (!speech || typeof SpeechSynthesisUtterance === "undefined") return done(true);
				const utterance = new SpeechSynthesisUtterance(text);
				utterance.lang = navigator.language;
				utterance.onend = () => done();
				utterance.onerror = () => done(true);
				playback.signal.addEventListener("abort", () => speech.cancel(), { once: true });
				speech.speak(utterance);
			} catch {
				done(true);
			}
		},
		interrupt,
		close() {
			owner.abort();
		},
	};
}
