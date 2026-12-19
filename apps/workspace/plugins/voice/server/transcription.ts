import { execFile } from "node:child_process";
import { voiceCommand } from "./command.js";
import type { AudioTranscriber } from "@tome/ai/audio";

export function createLocalTranscriber(model: string, command = "whisper-cli"): AudioTranscriber {
	let busy = false;
	return async (audio, { signal } = {}) => {
		signal?.throwIfAborted();
		if (busy) throw new Error("Local transcription is busy. Try again in a moment.");
		busy = true;
		try {
			const wav = Buffer.from(await audio.arrayBuffer());
			if (
				audio.type !== "audio/wav" ||
				wav.length <= 44 ||
				wav.toString("ascii", 0, 4) !== "RIFF" ||
				wav.toString("ascii", 8, 12) !== "WAVE"
			)
				throw new Error("Local transcription requires a WAV recording.");
			signal?.throwIfAborted();
			return await new Promise<string>((resolve, reject) => {
				const args = ["-m", model, "-f", "-", "-nt", "-np", "-ng", "-t", "3", "-otxt", "-of", "-"];
				const child = execFile(
					...voiceCommand(command, args),
					{
						signal,
						timeout: 55_000,
						killSignal: "SIGKILL",
						maxBuffer: 64 * 1024,
						env: { PATH: process.env.PATH },
					},
					(error, stdout) => {
						if (error) reject(new Error("Local transcription failed. Check whisper-cli and the model file."));
						else resolve(stdout.trim());
					},
				);
				// A failed model load can close stdin before the write completes.
				child.stdin?.on("error", () => child.kill());
				child.stdin?.end(wav);
			});
		} finally {
			busy = false;
		}
	};
}
