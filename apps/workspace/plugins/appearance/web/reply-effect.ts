import { useEffect, useRef, useState } from "react";
import type { ChannelDetail } from "@tome/shared";
import { useTheme } from "./theme";

function releaseSound(audio: AudioContext) {
	if (audio.state !== "closed") void audio.close().catch(() => console.warn("Could not close the reply sound."));
}

export async function playChime(): Promise<boolean> {
	if (!window.AudioContext || !navigator.userActivation?.hasBeenActive) return false;
	let audio: AudioContext | undefined;
	let timeout: number | undefined;
	try {
		audio = new AudioContext();
		if (audio.state === "suspended") {
			// A browser waiting for a user gesture may never settle resume().
			await Promise.race([
				audio.resume(),
				new Promise<void>((resolve) => {
					timeout = window.setTimeout(resolve, 750);
				}),
			]);
		}
		if (audio.state !== "running") {
			releaseSound(audio);
			return false;
		}
		ring(audio);
		return true;
	} catch {
		if (audio) releaseSound(audio);
		return false;
	} finally {
		clearTimeout(timeout);
	}
}

function ring(audio: AudioContext) {
	const note = audio.createOscillator();
	const volume = audio.createGain();
	const now = audio.currentTime;
	note.frequency.setValueAtTime(660, now);
	note.frequency.setValueAtTime(880, now + 0.1);
	volume.gain.setValueAtTime(0, now);
	volume.gain.linearRampToValueAtTime(0.05, now + 0.015);
	volume.gain.exponentialRampToValueAtTime(0.0001, now + 0.36);
	note.connect(volume).connect(audio.destination);
	note.onended = () => releaseSound(audio);
	note.start(now);
	note.stop(now + 0.4);
}

export function useReplyEffect(detail?: ChannelDetail) {
	const { sound } = useTheme();
	const latest = detail?.messages.at(-1);
	const busy = detail?.channel.busy || detail?.streaming.active;
	const previous = useRef<string | null | undefined>(undefined);
	const [reply, setReply] = useState<string>();
	useEffect(() => {
		if (!detail || (busy && previous.current !== undefined)) return;
		const changed = previous.current !== undefined && previous.current !== latest?.id;
		previous.current = latest?.id ?? null;
		if (!changed || latest?.role !== "assistant" || !latest.content || latest.isCompaction || latest.errorMessage)
			return;
		setReply(latest.id);
		if (sound === "Chime") void playChime();
	}, [detail, busy, latest, sound]);
	return reply;
}
