import { useEffect, useRef, useState } from "react";
import type { ChannelDetail } from "@tome/shared";
import { useTheme } from "./theme";

export function playChime() {
	if (!window.AudioContext || !navigator.userActivation?.hasBeenActive) return;
	const audio = new AudioContext();
	if (audio.state !== "running") {
		void audio.close();
		return;
	}
	const note = audio.createOscillator();
	const volume = audio.createGain();
	const now = audio.currentTime;
	note.frequency.setValueAtTime(660, now);
	note.frequency.setValueAtTime(880, now + 0.1);
	volume.gain.setValueAtTime(0, now);
	volume.gain.linearRampToValueAtTime(0.05, now + 0.015);
	volume.gain.exponentialRampToValueAtTime(0.0001, now + 0.36);
	note.connect(volume).connect(audio.destination);
	note.onended = () => void audio.close();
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
		if (sound === "Chime") playChime();
	}, [detail, busy, latest, sound]);
	return reply;
}
