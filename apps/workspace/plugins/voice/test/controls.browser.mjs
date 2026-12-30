import assert from "node:assert/strict";
import { fauxAssistantMessage } from "@tome/ai";
import { visitPage } from "../../../test/browser/browser-host.mjs";

function installAudio() {
	const track = new EventTarget();
	window.audioEvents = [];
	track.stop = () => window.audioEvents.push("mic off");
	window.deviceStream = { getTracks: () => [track], getAudioTracks: () => [track] };
	Object.defineProperty(navigator, "mediaDevices", {
		configurable: true,
		value: { getUserMedia: async () => window.deviceStream },
	});
	window.AudioContext = class {
		sampleRate = 16000;
		audioWorklet = { addModule: async () => {} };
		createMediaStreamSource() {
			return { connect() {} };
		}
		createGain() {
			return { gain: {}, connect() {} };
		}
		async resume() {}
		async close() {
			window.audioEvents.push("audio off");
		}
	};
	window.AudioWorkletNode = class {
		port = {
			postMessage(data) {
				this.onmessage({ data });
			},
		};
		constructor() {
			window.capture = this.port;
		}
		connect() {}
	};
	Object.defineProperty(window, "speechSynthesis", {
		configurable: true,
		value: {
			getVoices: () => [{}],
			speak({ text }) {
				window.audioEvents.push(text);
			},
			cancel() {
				window.audioEvents.push("interrupted");
			},
		},
	});
	window.SpeechSynthesisUtterance = class {
		constructor(text) {
			this.text = text;
		}
	};
}

export async function checkVoiceControls(page, server, model) {
	const chat = await server.runtime.createChannel({ agentId: "agent-tome" });
	const spoken = "Your project label is Studio. ".repeat(100).slice(0, 2999);
	model.setResponses([fauxAssistantMessage(`${spoken}🌒 More details follow.`)]);
	const button = (name) => page.getByRole("button", { name, exact: true });
	await page.route("**/api/voice", (route) => route.fulfill({ json: { service: "Test microphone" } }));
	await page.route("**/api/voice/transcribe", (route) => route.fulfill({ json: { text: "Read my project label." } }));
	const speak = () => page.evaluate(() => window.capture.onmessage({ data: new Float32Array(4096).fill(0.2) }));
	try {
		await visitPage(page, `${server.url}/channel/${chat.id}`);
		await page.evaluate(installAudio);
		await button("Voice input").click();
		await button("Start voice call").click();
		await button("Send now").waitFor();
		await speak();
		await button("Send now").click();
		await button("Interrupt reply").click();
		await button("End call").click();
		assert.deepEqual(await page.evaluate(() => window.audioEvents), [spoken, "interrupted", "mic off", "audio off"]);

		const dictate = button("Dictate a draft");
		await dictate.click();
		await button("Finish dictation").waitFor();
		await speak();
		await button("Finish dictation").click();
		const draft = page.getByRole("textbox", { name: "Message", exact: true });
		await button("Voice input").waitFor();
		assert.equal(await draft.inputValue(), "Read my project label.");
		await draft.fill("Keep this text.");
		await page.evaluate(() => {
			window.permission = Promise.withResolvers();
			navigator.mediaDevices.getUserMedia = () => window.permission.promise;
		});
		await button("Voice input").click();
		await dictate.click();
		await button("Cancel dictation").click();
		await page.evaluate(() => window.permission.resolve(window.deviceStream));
		await page.waitForFunction(() => window.audioEvents.filter((x) => x === "mic off").length === 3);
		assert.equal(await draft.inputValue(), "Keep this text.");
		assert.equal(await page.getByRole("alert").count(), 0);
	} finally {
		await page.unroute("**/api/voice");
		await page.unroute("**/api/voice/transcribe");
	}
}
