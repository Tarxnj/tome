import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { createLocalTranscriber } from "../server/transcription.js";

const audio = new Blob(["RIFF1234WAVEfmt ", new Uint8Array(80)], { type: "audio/wav" });
it("only sends the clip to the selected executable through standard input and keeps host details private", async () => {
	const dir = await mkdtemp(join(tmpdir(), "speech-tool-"));
	try {
		const command = join(dir, "voice cli.cjs");
		await writeFile(
			command,
			`#!/usr/bin/env node
			const bytes = require("node:fs").readFileSync(0);
			if (process.argv[3] !== "local model; file" || bytes.length !== 96) process.exit(2);
			console.log("  Confirm the draft.  ");
		`,
			{ mode: 0o700 },
		);
		const transcribe = createLocalTranscriber("local model; file", command);
		const first = transcribe(audio);
		await expect(transcribe(audio)).rejects.toThrow(/busy/);
		expect(await first).toBe("Confirm the draft.");
		await expect(transcribe(new Blob(["bad"], { type: "audio/wav" }))).rejects.toThrow(/WAV/);
		await expect(transcribe(audio, { signal: AbortSignal.abort() })).rejects.toMatchObject({ name: "AbortError" });
		await expect(createLocalTranscriber("private model name", join(dir, "missing"))(audio)).rejects.toThrow(
			/^Local transcription failed\. Check whisper-cli and the model file\.$/,
		);
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
});
