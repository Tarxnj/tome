import { ensureSessionToken } from "@/lib/session-token.js";

export async function playHostReply(text: string, signal: AbortSignal): Promise<void> {
	const token = await ensureSessionToken();
	const response = await fetch("/api/voice/speak", {
		method: "POST",
		body: text,
		signal,
		headers: token ? { "x-tome-token": token } : {},
		credentials: "same-origin",
		redirect: "error",
	});
	if (!response.ok) throw new Error("Speech generation failed.");
	const blob = await response.blob();
	signal.throwIfAborted();
	const audio = new Audio();
	const url = URL.createObjectURL(blob);
	const playback = new AbortController();
	try {
		audio.src = url;
		await new Promise<void>((resolve, reject) => {
			audio.onended = () => resolve();
			audio.onerror = () => reject(new Error("Playback unavailable."));
			signal.addEventListener("abort", () => resolve(), { signal: playback.signal });
			void audio.play().catch(reject);
		});
	} finally {
		playback.abort();
		audio.pause();
		audio.removeAttribute("src");
		URL.revokeObjectURL(url);
	}
}
