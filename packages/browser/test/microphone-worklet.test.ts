import { spawnSync } from "node:child_process";
import { build } from "vite";
import { assert, expect, it, vi } from "vitest";

it("ships an executable microphone worklet when a browser build prefers source imports", async () => {
	const bundle = await build({
		configFile: false,
		logLevel: "silent",
		resolve: { conditions: ["source"] },
		build: {
			write: false,
			assetsInlineLimit: 0,
			rolldownOptions: { input: "@tome/browser/voice", preserveEntrySignatures: "strict" },
		},
	});
	assert(!Array.isArray(bundle) && "output" in bundle);
	const worklet = bundle.output.find((file) => file.type === "asset" && file.fileName.includes("microphone-worklet"));
	assert(worklet?.type === "asset");
	expect(worklet.fileName).toMatch(/\.js$/);
	const input = Buffer.from(worklet.source).toString();
	expect(input).toContain("tome-voice-capture");
	const result = spawnSync(process.execPath, ["--input-type=module", "--check"], { input, encoding: "utf8" });
	expect(result.status, result.stderr).toBe(0);
});

it("packs microphone samples in order across input blocks and transfers complete buffers", async () => {
	const frames: Float32Array[] = [];
	vi.stubGlobal(
		"AudioWorkletProcessor",
		class {
			readonly port = {
				postMessage(samples: Float32Array, transfer: ArrayBuffer[]) {
					frames.push(structuredClone(samples, { transfer }));
				},
			};
		},
	);
	type Capture = { process(inputs: Float32Array[][]): boolean };
	const registrations = new Map<string, new () => Capture>();
	vi.stubGlobal("registerProcessor", (name: string, ctor: new () => Capture) => registrations.set(name, ctor));
	try {
		await import("../src/microphone-worklet.ts");
		const CaptureProcessor = registrations.get("tome-voice-capture");
		if (!CaptureProcessor) throw new Error("Missing capture processor");
		const capture = new CaptureProcessor();
		expect(capture.process([])).toBe(true);
		const source = Float32Array.from({ length: 4096 }, (_, i) => i / 4096);
		expect(capture.process([[source.subarray(0, 1300)]])).toBe(true);
		expect(frames).toHaveLength(0);
		expect(capture.process([[source.subarray(1300)]])).toBe(true);
		expect(frames).toEqual([source.slice(0, 2048), source.slice(2048)]);
	} finally {
		vi.unstubAllGlobals();
	}
});
