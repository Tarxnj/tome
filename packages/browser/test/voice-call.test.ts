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
	mic.onerror?.({ error: "network" });
	expect(error).toHaveBeenCalledWith(expect.stringMatching(/network/));
	mic.onend?.();
	call.setMuted(false);
	expect(mic.start).toHaveBeenCalledTimes(2);
	expect(error).toHaveBeenCalledOnce();
	call.close();
	expect(mic.onresult).toBeNull();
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
	const speech = { speak: vi.fn(), cancel: vi.fn() };
	vi.stubGlobal("speechSynthesis", speech);
	vi.stubGlobal("navigator", { language: "en" });
	const state = vi.fn();
	const call = await openVoiceCall({ onText: vi.fn(), onError: vi.fn(), onSpeakingChange: state });
	call.setMuted(true);
	Recognition.last.onend?.();
	call.speak("Your draft is ready.");
	expect(speech.speak).toHaveBeenCalledOnce();
	expect(state).toHaveBeenCalledWith(true);
	const utterance = speech.speak.mock.calls[0]?.[0] as { onend: () => void };
	utterance.onend();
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

function captureDevice() {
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
	vi.stubGlobal(
		"AudioWorkletNode",
		class {
			port = { onmessage: (_event: { data: Float32Array }) => {} };
			connect = vi.fn();
			onprocessorerror?: () => void;
			constructor() {
				failCapture = () => this.onprocessorerror?.();
				deliver = (data) => this.port.onmessage({ data });
			}
		},
	);
	return { track, close, deliver: (frame: Float32Array) => deliver(frame), failCapture: () => failCapture() };
}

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

it("releases a microphone whose permission grant arrived after closing the call", async () => {
	const permission = Promise.withResolvers<{ getTracks: () => { stop: () => void }[] }>();
	vi.stubGlobal("navigator", { mediaDevices: { getUserMedia: () => permission.promise } });
	const controller = new AbortController();
	const stop = vi.fn();
	const start = openVoiceCall({ signal: controller.signal, transcribe: vi.fn(), onText: vi.fn(), onError: vi.fn() });
	controller.abort();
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
