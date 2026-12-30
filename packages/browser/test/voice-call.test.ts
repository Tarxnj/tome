import { once } from "node:events";
import { MessageChannel, type MessagePort } from "node:worker_threads";
import { expectPresent } from "../../../test/expect-present.ts";
import { afterEach, expect, it, vi } from "vitest";
import { hasBrowserRecognition, openVoiceCall } from "../src/voice.ts";

class Recognition {
	static last: Recognition;
	onresult?: (event: unknown) => void;
	onerror?: (event: { error: string }) => void;
	onend?: () => void;
	start = vi.fn();
	stop = vi.fn();
	abort = vi.fn();
	constructor() {
		Recognition.last = this;
	}
}
afterEach(() => vi.unstubAllGlobals());
it("delivers final utterances, supports muting, and ignores audio after hangup", async () => {
	vi.stubGlobal("SpeechRecognition", Recognition);
	const heard = vi.fn();
	const error = vi.fn();
	const call = await openVoiceCall({ onText: heard, onError: error });
	const mic = Recognition.last;
	expect(hasBrowserRecognition()).toBe(true);
	mic.onresult?.({
		resultIndex: 0,
		results: [
			{ isFinal: false, 0: { transcript: "draft" } },
			{ isFinal: true, 0: { transcript: " Make a note " } },
		],
	});
	await vi.waitFor(() => expect(heard).toHaveBeenCalledWith("Make a note"));
	expect(heard).toHaveBeenCalledTimes(1);
	call.setMuted(true);
	mic.onresult?.({ resultIndex: 0, results: [{ isFinal: true, 0: { transcript: "late after muting" } }] });
	await Promise.resolve();
	expect(heard).toHaveBeenCalledTimes(1);
	mic.onend?.();
	call.setMuted(false);
	expect(mic.start).toHaveBeenCalledTimes(2);
	call.finishUtterance();
	expect(mic.stop).toHaveBeenCalledOnce();
	mic.onerror?.({ error: "no-speech" });
	mic.onerror?.({ error: "aborted" });
	expect(error).not.toHaveBeenCalled();
	mic.onerror?.({ error: "network" });
	expect(error).toHaveBeenCalledWith(expect.stringMatching(/network/));
	mic.onend?.();
	call.setMuted(false);
	expect(mic.start).toHaveBeenCalledTimes(2);
	expect(error).toHaveBeenCalledOnce();
	call.close();
	expect(mic.onresult).toBeNull();
});
it("drops queued browser speech and suppresses late errors after hangup", async () => {
	vi.stubGlobal("SpeechRecognition", Recognition);
	const first = Promise.withResolvers<void>();
	const onText = vi.fn(() => first.promise),
		onError = vi.fn();
	const call = await openVoiceCall({ onText, onError });
	const mic = Recognition.last;
	mic.onresult?.({
		resultIndex: 0,
		results: ["first", "pending"].map((transcript) => ({ isFinal: true, 0: { transcript } })),
	});
	await Promise.resolve();
	expect(onText).toHaveBeenCalledTimes(1);
	call.close();
	first.reject(new Error("obsolete delivery"));
	call.finishUtterance();
	call.speak("obsolete");
	await new Promise<void>((resolve) => setImmediate(resolve));
	expect(onText).toHaveBeenCalledTimes(1);
	expect(onError).not.toHaveBeenCalled();
	expect(mic.stop).not.toHaveBeenCalled();
});

it("keeps a muted microphone muted across playback and releases it on interruption", async () => {
	vi.stubGlobal("SpeechRecognition", Recognition);
	vi.stubGlobal(
		"SpeechSynthesisUtterance",
		class {
			text: string;
			constructor(text: string) {
				this.text = text;
			}
		},
	);
	const speech = { speak: vi.fn<(utterance: { onend(): void }) => void>(), cancel: vi.fn() };
	vi.stubGlobal("speechSynthesis", speech);
	vi.stubGlobal("navigator", { language: "en" });
	const state = vi.fn();
	const call = await openVoiceCall({ onText: vi.fn(), onError: vi.fn(), onSpeakingChange: state });
	call.setMuted(true);
	Recognition.last.onend?.();
	call.speak("Your draft is ready.");
	expect(speech.speak).toHaveBeenCalledOnce();
	expect(state).toHaveBeenCalledWith(true);
	expectPresent(speech.speak.mock.calls[0])[0].onend();
	expect(state).toHaveBeenCalledWith(false);
	expect(Recognition.last.start).toHaveBeenCalledTimes(1);
	call.setMuted(false);
	call.speak("Second reply");
	call.interrupt();
	expect(speech.cancel).toHaveBeenCalledOnce();
	call.close();
});
it("resumes listening after playback fails, and cancels the selected speaker on hangup", async () => {
	vi.stubGlobal("SpeechRecognition", Recognition);
	const onPlaybackError = vi.fn();
	const onSpeakingChange = vi.fn();
	const playback: AbortSignal[] = [];
	const call = await openVoiceCall({
		onText: vi.fn(),
		onError: vi.fn(),
		onPlaybackError,
		onSpeakingChange,
		async playReply(_, signal) {
			playback.push(signal);
			if (playback.length === 1) throw new Error("Voice unavailable");
			await new Promise<void>((resolve) => signal.addEventListener("abort", () => resolve(), { once: true }));
		},
	});
	call.speak("hello");
	Recognition.last.onend?.();
	await vi.waitFor(() => expect(onPlaybackError).toHaveBeenCalledOnce());
	expect(Recognition.last.start).toHaveBeenCalledTimes(2);
	expect(onSpeakingChange).toHaveBeenLastCalledWith(false);
	call.speak("second");
	call.interrupt();
	expect(playback[1]?.aborted).toBe(true);
	call.speak("last");
	call.close();
	expect(playback[2]?.aborted).toBe(true);
	expect(onPlaybackError).toHaveBeenCalledOnce();
});

it("declines a cancelled call before accessing the microphone and explains an unsupported browser", async () => {
	await expect(openVoiceCall({ signal: AbortSignal.abort(), onText: vi.fn(), onError: vi.fn() })).rejects.toThrow();
	expect(hasBrowserRecognition()).toBe(false);
	await expect(openVoiceCall({ onText: vi.fn(), onError: vi.fn() })).rejects.toThrow(/audio transcriber/);
});

function captureDevice(audioPort?: MessagePort) {
	let failCapture = () => {};
	const track = Object.assign(new EventTarget(), { enabled: true, stop: vi.fn() });
	vi.stubGlobal("navigator", {
		mediaDevices: { getUserMedia: async () => ({ getTracks: () => [track], getAudioTracks: () => [track] }) },
	});
	let deliver: (data: Float32Array) => void = () => {
		throw new Error("Capture is not ready");
	};
	const close = vi.fn(async () => {});
	vi.stubGlobal(
		"AudioContext",
		class {
			sampleRate = 16000;
			audioWorklet = { addModule: async () => {} };
			destination = {};
			createMediaStreamSource() {
				return { connect: vi.fn() };
			}
			createGain() {
				return { gain: { value: 1 }, connect: vi.fn() };
			}
			resume = async () => {};
			close = close;
		},
	);
	const port = {
		onmessage: (_event: { data: Float32Array | string }) => {},
		postMessage(data: string) {
			this.onmessage({ data });
		},
	};
	vi.stubGlobal(
		"AudioWorkletNode",
		class {
			port = audioPort ?? port;
			connect = vi.fn();
			onprocessorerror?: () => void;
			constructor() {
				failCapture = () => this.onprocessorerror?.();
				deliver = (data) => port.onmessage({ data });
			}
		},
	);
	return { track, close, deliver: (frame: Float32Array) => deliver(frame), failCapture: () => failCapture() };
}

it("includes the last partial microphone block and discards queued samples across a mute", async () => {
	const { port1, port2 } = new MessageChannel();
	captureDevice(port1);
	vi.stubGlobal(
		"AudioWorkletProcessor",
		class {
			port = port2;
		},
	);
	type Capture = { process(inputs: Float32Array[][]): boolean };
	const processors = new Map<string, new () => Capture>();
	vi.stubGlobal("registerProcessor", (name: string, ctor: new () => Capture) => processors.set(name, ctor));
	const transcribe = vi.fn(async (_audio: Blob) => "phrase");
	const call = await openVoiceCall({ transcribe, onText: vi.fn(), onError: vi.fn() });
	try {
		await import("../src/microphone-worklet.ts");
		const Processor = expectPresent(processors.get("tome-voice-capture"));
		const mic = new Processor();
		const samples = new Float32Array(3072).fill(0.25);
		const firstBlock = once(port1, "message");
		mic.process([[samples]]);
		await firstBlock;
		port1.postMessage("unrelated");
		call.finishUtterance();
		await vi.waitFor(() => expect(transcribe).toHaveBeenCalledOnce());
		const wave = new DataView(await expectPresent(transcribe.mock.calls[0])[0].arrayBuffer());
		expect(wave.getUint32(40, true)).toBe(samples.length * 2);
		const finished = Promise.withResolvers<void>();
		port1.on("message", (data) => {
			if (data === "finish") finished.resolve();
		});
		mic.process([[samples]]);
		call.setMuted(true);
		call.setMuted(false);
		call.finishUtterance();
		await finished.promise;
		expect(transcribe).toHaveBeenCalledOnce();
		const phrase = new Float32Array(2000).fill(-0.5);
		mic.process([[phrase]]);
		call.finishUtterance();
		await vi.waitFor(() => expect(transcribe).toHaveBeenCalledTimes(2));
		const next = new DataView(await expectPresent(transcribe.mock.calls[1])[0].arrayBuffer());
		expect(next.getUint32(40, true)).toBe(phrase.length * 2);
		expect(next.getInt16(44, true)).toBe(-16384);
	} finally {
		call.close();
		port1.close();
		port2.close();
	}
});

it("sends voiced audio as mono PCM in order, discards silence and releases capture on hangup", async () => {
	const { track, close, deliver } = captureDevice();
	const uploads: Blob[] = [];
	const transcribe = async (audio: Blob) => {
		uploads.push(audio);
		return `request ${uploads.length}`;
	};
	const onText = vi.fn(),
		onError = vi.fn();
	const call = await openVoiceCall({ transcribe, onText, onError });
	const silence = new Float32Array(2048);
	const speech = new Float32Array(2048).fill(0.4);
	deliver(silence);
	call.finishUtterance();
	call.setMuted(true);
	expect(track.enabled).toBe(false);
	deliver(speech);
	call.finishUtterance();
	await Promise.resolve();
	expect(uploads).toHaveLength(0);
	call.setMuted(false);
	deliver(silence);
	deliver(speech);
	for (let i = 0; i < 7; i++) deliver(silence);
	deliver(speech);
	call.finishUtterance();
	await vi.waitFor(() => expect(onText.mock.calls).toEqual([["request 1"], ["request 2"]]));
	const view = new DataView(await expectPresent(uploads[0]).arrayBuffer());
	expect(uploads[0]?.type).toBe("audio/wav");
	expect(view.getUint16(22, true)).toBe(1);
	expect(view.getUint32(24, true)).toBe(16000);
	expect(view.getInt16(44 + 2048 * 2, true)).toBeCloseTo(13106, 0);
	expect(onError).not.toHaveBeenCalled();
	call.close();
	call.close();
	expect(track.stop).toHaveBeenCalledOnce();
	expect(close).toHaveBeenCalledOnce();
	const interrupted = await openVoiceCall({ transcribe, onText, onError });
	track.dispatchEvent(new Event("ended"));
	expect(onError).toHaveBeenCalledWith(expect.stringMatching(/microphone.*disconnected/i));
	expect(close).toHaveBeenCalledTimes(2);
	interrupted.close();
	expect(track.stop).toHaveBeenCalledTimes(2);
});

it("keeps speech collected before a redundant unmute and clamps signed PCM samples", async () => {
	const { deliver } = captureDevice();
	const transcribe = vi.fn(async (_audio: Blob) => "phrase");
	const onText = vi.fn();
	const call = await openVoiceCall({ transcribe, onText, onError: vi.fn() });
	try {
		call.speak(" ");
		const audio = new Float32Array(2048).fill(-1.25);
		audio[1] = 1.4;
		deliver(audio);
		call.setMuted(false);
		call.finishUtterance();
		await new Promise<void>((resolve) => setImmediate(resolve));
		expect(onText).toHaveBeenCalledWith("phrase");
		const wav = new DataView(await expectPresent(transcribe.mock.calls[0])[0].arrayBuffer());
		expect(wav.getInt16(44, true)).toBe(-32768);
		expect(wav.getInt16(46, true)).toBe(32767);
	} finally {
		call.close();
	}
});

it.each(["resolve", "reject"])("drops pending and queued microphone uploads on hangup (%s)", async (outcome) => {
	const { deliver } = captureDevice();
	const pending = Promise.withResolvers<string>();
	const transcribe = vi.fn(() => pending.promise),
		onText = vi.fn(),
		onError = vi.fn();
	const call = await openVoiceCall({ transcribe, onText, onError });
	for (let i = 0; i < 2; i++) {
		deliver(new Float32Array(2048).fill(-0.5));
		call.finishUtterance();
	}
	await Promise.resolve();
	call.close();
	if (outcome === "resolve") pending.resolve("late");
	else pending.reject("lost");
	await new Promise<void>((resolve) => setImmediate(resolve));
	expect(transcribe).toHaveBeenCalledTimes(1);
	expect(onText).not.toHaveBeenCalled();
	expect(onError).not.toHaveBeenCalled();
});

it("explains when microphone capture is unavailable", async () => {
	vi.stubGlobal("navigator", {});
	await expect(openVoiceCall({ transcribe: async () => "", onText: vi.fn(), onError: vi.fn() })).rejects.toThrow(
		/localhost or HTTPS/,
	);
});

it("releases a microphone whose permission grant arrived after closing the call", async () => {
	const permission = Promise.withResolvers<{ getTracks: () => { stop: () => void }[] }>();
	vi.stubGlobal("navigator", { mediaDevices: { getUserMedia: () => permission.promise } });
	const controller = new AbortController();
	const stop = vi.fn();
	const start = openVoiceCall({ signal: controller.signal, transcribe: vi.fn(), onText: vi.fn(), onError: vi.fn() });
	controller.abort();
	await expect(Promise.race([start, new Promise((resolve) => setTimeout(resolve, 0))])).rejects.toBe(
		controller.signal.reason,
	);
	permission.resolve({ getTracks: () => [{ stop }] });
	await expect(start).rejects.toThrow();
	expect(stop).toHaveBeenCalledOnce();
});

it("releases capture once if the call ends while the audio worklet is loading", async () => {
	const track = Object.assign(new EventTarget(), { stop: vi.fn() });
	vi.stubGlobal("navigator", {
		mediaDevices: { getUserMedia: async () => ({ getTracks: () => [track], getAudioTracks: () => [track] }) },
	});
	const loading = Promise.withResolvers<void>();
	const started = Promise.withResolvers<void>();
	const close = vi.fn(async () => {});
	vi.stubGlobal(
		"AudioContext",
		class {
			close = close;
			audioWorklet = {
				addModule: () => {
					started.resolve();
					return loading.promise;
				},
			};
		},
	);
	const controller = new AbortController();
	const call = openVoiceCall({ signal: controller.signal, transcribe: vi.fn(), onText: vi.fn(), onError: vi.fn() });
	await started.promise;
	controller.abort();
	await expect(Promise.race([call, new Promise((resolve) => setTimeout(resolve, 0))])).rejects.toBe(
		controller.signal.reason,
	);
	loading.resolve();
	await expect(call).rejects.toMatchObject({ name: "AbortError" });
	expect(close).toHaveBeenCalledOnce();
	expect(track.stop).toHaveBeenCalledOnce();
});

it.each(["backlog", "transcription", "processor"])("releases the microphone on a %s failure", async (failure) => {
	const { deliver, failCapture, track } = captureDevice();
	const onError = vi.fn(),
		onText = vi.fn();
	const transcribe = vi.fn(async () => {
		throw new Error("unavailable");
	});
	const call = await openVoiceCall({ transcribe, onText, onError });
	if (failure === "processor") failCapture();
	else
		for (let n = 0; n < (failure === "backlog" ? 4 : 1); n++) {
			deliver(new Float32Array(2048).fill(0.4));
			call.finishUtterance();
		}
	const expected = failure === "processor" ? /capture stopped/ : failure === "backlog" ? /too long/ : /unavailable/;
	await vi.waitFor(() => expect(onError).toHaveBeenCalledWith(expect.stringMatching(expected)));
	call.close();
	failCapture();
	expect(track.stop).toHaveBeenCalledOnce();
	expect(onError).toHaveBeenCalledOnce();
	expect(onText).not.toHaveBeenCalled();
	expect(transcribe).toHaveBeenCalledTimes(failure === "transcription" ? 1 : 0);
});

it.each(["delivery", "restart"])(
	"resumes after speaker failure and reports a recognition %s failure",
	async (failure) => {
		vi.stubGlobal("SpeechRecognition", Recognition);
		const onError = vi.fn(),
			onPlaybackError = vi.fn();
		const call = await openVoiceCall({
			onText: async () => {
				throw new Error("message rejected");
			},
			onError,
			onPlaybackError,
			playReply() {
				throw new Error("missing speaker");
			},
		});
		try {
			const mic = Recognition.last;
			call.speak("reply");
			expect(onPlaybackError).toHaveBeenCalledOnce();
			if (failure === "restart") {
				mic.start.mockImplementationOnce(() => {
					throw new Error("recognition unavailable");
				});
				mic.onend?.();
				expect(onError).toHaveBeenCalledWith(expect.stringMatching(/recognition unavailable/));
			} else {
				mic.onresult?.({ resultIndex: 0, results: [{ isFinal: true, 0: { transcript: "speech" } }] });
				await vi.waitFor(() => expect(onError).toHaveBeenCalledWith(expect.stringMatching(/message rejected/)));
			}
		} finally {
			call.close();
		}
	},
);

it("stops recording once and reports failed audio cleanup without exposing device details", async () => {
	const { track, close } = captureDevice();
	close.mockRejectedValue(new Error("private microphone name"));
	using warning = vi.spyOn(console, "warn").mockImplementation(() => {});
	const call = await openVoiceCall({ transcribe: async () => "", onText: vi.fn(), onError: vi.fn() });
	call.close();
	call.close();
	await vi.waitFor(() => expect(warning).toHaveBeenCalledWith("Could not close the microphone audio context."), {
		timeout: 200,
	});
	expect(close).toHaveBeenCalledOnce();
	expect(track.stop).toHaveBeenCalledOnce();
});

it.each(["unmute", "end of playback"])("ends the call if recognition cannot resume on %s", async (trigger) => {
	vi.stubGlobal("SpeechRecognition", Recognition);
	const onError = vi.fn();
	const playing = Promise.withResolvers<void>();
	const call = await openVoiceCall({ onText: vi.fn(), onError, playReply: () => playing.promise });
	const mic = Recognition.last;
	if (trigger === "unmute") call.setMuted(true);
	else call.speak("Hi");
	mic.onend?.();
	mic.start.mockImplementationOnce(() => {
		throw new Error("Recognition unavailable");
	});
	if (trigger === "unmute") call.setMuted(false);
	else playing.resolve();
	await Promise.resolve();
	expect(onError).toHaveBeenCalledWith(expect.stringMatching(/Recognition unavailable/));
	expect(mic.onresult).toBeNull();
	call.close();
});

it("does not begin playback if the speaking notification closes the call", async () => {
	vi.stubGlobal("SpeechRecognition", Recognition);
	const controller = new AbortController();
	const playReply = vi.fn(async () => {});
	const call = await openVoiceCall({
		signal: controller.signal,
		onText: vi.fn(),
		onError: vi.fn(),
		onSpeakingChange: (speaking) => {
			if (speaking) controller.abort();
		},
		playReply,
	});
	call.speak("Canceled");
	expect(playReply).not.toHaveBeenCalled();
});

it("keeps recognition paused while replacing a spoken reply", async () => {
	vi.stubGlobal("SpeechRecognition", Recognition);
	const first = Promise.withResolvers<void>();
	const second = Promise.withResolvers<void>();
	const playReply = (text: string) => (text === "First" ? first : second).promise;
	const call = await openVoiceCall({ onText: vi.fn(), onError: vi.fn(), playReply });
	const mic = Recognition.last;
	call.speak("First");
	mic.onend?.();
	call.speak("Replacement");
	first.resolve();
	await Promise.resolve();
	expect.soft(mic.start).toHaveBeenCalledOnce();
	second.resolve();
	await Promise.resolve();
	expect(mic.start).toHaveBeenCalledTimes(2);
	call.close();
});

it.each(["missing", "error"])(
	"ignores a queued recognition error after hangup and reports %s speech playback",
	async (mode) => {
		vi.stubGlobal("SpeechRecognition", Recognition);
		vi.stubGlobal("SpeechSynthesisUtterance", class {});
		vi.stubGlobal(
			"speechSynthesis",
			mode === "missing"
				? undefined
				: {
						speak(message: { onerror(): void }) {
							message.onerror();
						},
					},
		);
		const onError = vi.fn(),
			onPlaybackError = vi.fn();
		const call = await openVoiceCall({ onText: vi.fn(), onError, onPlaybackError });
		const delayed = Recognition.last.onerror;
		call.speak("no synthesizer");
		expect(onPlaybackError).toHaveBeenCalledOnce();
		call.close();
		delayed?.({ error: "network" });
		expect(onError).not.toHaveBeenCalled();
	},
);

it("leaves the mic muted when cancellation immediately starts new playback", async () => {
	vi.stubGlobal("SpeechRecognition", Recognition);
	const pending = Promise.withResolvers<void>();
	const speaking: boolean[] = [];
	const call = await openVoiceCall({
		onText: vi.fn(),
		onError: vi.fn(),
		onSpeakingChange: (active) => speaking.push(active),
		playReply(text, signal) {
			if (text === "first") signal.addEventListener("abort", () => call.speak("second"), { once: true });
			return pending.promise;
		},
	});
	const input = Recognition.last;
	call.speak("first");
	input.onend?.();
	call.interrupt();
	call.setMuted(true);
	pending.resolve();
	await pending.promise;
	expect(speaking).toEqual([true, true, false]);
	expect(input.start).toHaveBeenCalledOnce();
	call.setMuted(false);
	expect(input.start).toHaveBeenCalledTimes(2);
	call.close();
});

it("does not restart input if a playback completion arrives inside microphone shutdown", async () => {
	vi.stubGlobal("SpeechRecognition", Recognition);
	vi.stubGlobal("SpeechSynthesisUtterance", class {});
	let finish = () => {};
	vi.stubGlobal("speechSynthesis", {
		speak(utterance: { onend(): void }) {
			finish = () => utterance.onend();
		},
		cancel: vi.fn(),
	});
	const speaking = vi.fn();
	const call = await openVoiceCall({ onText: vi.fn(), onError: vi.fn(), onSpeakingChange: speaking });
	call.speak("done");
	const input = Recognition.last;
	input.onend?.();
	input.abort.mockImplementationOnce(() => finish());
	call.close();
	expect(input.start).toHaveBeenCalledOnce();
	expect(speaking.mock.calls).toEqual([[true], [false]]);
});
it("delivers a non-Error transcription failure once and stops recording", async () => {
	const { deliver, track } = captureDevice();
	const onError = vi.fn();
	const call = await openVoiceCall({ onText: vi.fn(), onError, transcribe: () => Promise.reject("stream ended") });
	deliver(new Float32Array(2048).fill(0.8));
	call.finishUtterance();
	await vi.waitFor(() => expect(onError).toHaveBeenCalledExactlyOnceWith("stream ended"));
	expect(track.stop).toHaveBeenCalledOnce();
	call.close();
});
