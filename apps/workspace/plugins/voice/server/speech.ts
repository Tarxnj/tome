import { execFile } from "node:child_process";
import { voiceCommand } from "./command.js";
import { HttpError } from "../../../src/http/http-body.js";

export function localSpeaker(command: string) {
	let busy = false;
	return async (text: string, signal: AbortSignal) => {
		signal.throwIfAborted();
		if (busy) throw new HttpError(429, "Speech playback is busy.");
		busy = true;
		try {
			const audio = await new Promise<Buffer>((resolve, reject) => {
				const child = execFile(
					...voiceCommand(command, ["--stdin", "--stdout"]),
					{
						encoding: "buffer",
						signal,
						timeout: 15000,
						killSignal: "SIGKILL",
						maxBuffer: 12 * 1024 * 1024,
						env: { PATH: process.env.PATH },
					},
					(error, wav) => {
						if (error) reject(new HttpError(502, "Speech generation failed. Check the eSpeak NG executable."));
						else resolve(wav);
					},
				);
				child.stdin?.on("error", () => {});
				child.stdin?.end(text);
			});
			if (
				audio.length <= 44 ||
				audio.toString("ascii", 0, 4) !== "RIFF" ||
				audio.toString("ascii", 8, 12) !== "WAVE" ||
				audio.toString("ascii", 36, 40) !== "data"
			)
				throw new HttpError(502, "The speech engine did not return a WAV file.");
			// eSpeak streams a placeholder length when it writes to stdout.
			audio.writeUInt32LE(audio.length - 8, 4);
			audio.writeUInt32LE(audio.length - 44, 40);
			return audio;
		} finally {
			busy = false;
		}
	};
}
