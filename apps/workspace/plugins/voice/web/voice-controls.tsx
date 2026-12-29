import { useLabels } from "@/lib/language";
import { Popover } from "@base-ui/react/popover";
import { Mic01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "@/lib/workspace-api";
import { playHostReply } from "./speech";
import { hasBrowserRecognition, openVoiceCall, type VoiceCall } from "@tome/browser/voice";
import { Button } from "@/components/ui/primitives";

export function VoiceControls({
	canCall,
	reply,
	onDictate,
	onTurn,
}: {
	canCall: boolean;
	reply?: { id: string; text: string };
	onDictate: (text: string) => void;
	onTurn: (text: string) => Promise<void>;
}) {
	const t = useLabels();

	const [open, setOpen] = useState(false);
	const [mode, setMode] = useState<"dictate" | "call" | null>(null);
	const [ready, setReady] = useState(false);
	const [muted, setMuted] = useState(false);
	const [speaking, setSpeaking] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const input = useRef<VoiceCall | null>(null);
	const current = useRef<AbortController | null>(null);

	const spoken = useRef<string | undefined>(undefined);
	const handlers = useRef({ onDictate, onTurn });
	handlers.current = { onDictate, onTurn };
	const voice = useQuery({
		queryKey: ["voice"],
		queryFn: api.voice,
		enabled: open || Boolean(mode),
		staleTime: 60_000,
	});
	const service = voice.data?.service ?? null;
	const release = useCallback(() => {
		const controller = current.current;
		current.current = null;
		input.current = null;
		controller?.abort();
	}, []);
	useEffect(() => release, [release]);
	const stop = useCallback(() => {
		release();
		setMode(null);
		setReady(false);
		setMuted(false);
		setSpeaking(false);
	}, [release]);
	const start = async (kind: "dictate" | "call") => {
		if (current.current) return;
		setError(null);
		setMode(kind);
		setMuted(false);

		const controller = new AbortController();
		current.current = controller;
		spoken.current = reply?.id;
		const fail = (message: string) => {
			if (current.current === controller) {
				stop();
				setError(message);
				setOpen(true);
			}
		};
		try {
			const recording = await openVoiceCall({
				signal: controller.signal,
				...(service
					? {
							transcribe: async (audio: Blob, options?: { signal?: AbortSignal }) =>
								(await api.transcribe(audio, options?.signal ?? controller.signal)).text,
						}
					: {}),
				onError: fail,
				...(voice.data?.hostPlayback ? { playReply: playHostReply } : {}),
				onPlaybackError() {
					if (current.current !== controller) return;
					setError(t("Spoken replies are unavailable. You can keep talking and read replies in chat."));
					setOpen(true);
				},
				onSpeakingChange: setSpeaking,
				async onText(text) {
					if (current.current !== controller) return;
					if (kind === "dictate") {
						handlers.current.onDictate(text);
						stop();
						setOpen(false);
					} else await handlers.current.onTurn(text);
				},
			});
			if (controller.signal.aborted) return;
			if (kind === "call" && !voice.data?.hostPlayback && !globalThis.speechSynthesis?.getVoices().length) {
				setError(t("No device voice detected. Replies may be text only."));
			}
			input.current = recording;
			setReady(true);
		} catch (e) {
			fail(
				e instanceof DOMException && e.name === "NotAllowedError"
					? t("Allow microphone access in your browser or use your keyboard’s dictation key.")
					: e instanceof Error
						? e.message
						: String(e),
			);
		}
	};
	useEffect(() => {
		if (!ready || mode !== "call" || !reply?.text || spoken.current === reply.id) return;
		spoken.current = reply.id;
		input.current?.speak(reply.text.slice(0, 3000).replace(/[\uD800-\uDBFF]$/u, ""));
	}, [ready, mode, reply?.id, reply?.text]);
	return (
		<Popover.Root open={open} onOpenChange={setOpen}>
			<Popover.Trigger
				aria-label={
					mode === "call"
						? t("Voice call controls")
						: mode === "dictate"
							? t("Dictation controls")
							: t("Voice input")
				}
				title={t("Voice input")}
				className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full px-2 text-xs text-muted-foreground hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
			>
				<HugeiconsIcon icon={Mic01Icon} size={18} />
				{mode && (
					<span className="hidden @min-[28rem]:inline">{mode === "call" ? t("In call") : t("Dictating")}</span>
				)}
			</Popover.Trigger>
			<Popover.Portal>
				<Popover.Positioner align="start" side="top" sideOffset={8} className="z-50">
					<Popover.Popup className="w-72 max-w-[calc(100vw-2rem)] space-y-3 rounded-xl border border-border bg-popover p-4 text-popover-foreground shadow-xl">
						<div className="font-medium text-sm">
							{mode === "call" ? t("Voice call") : mode === "dictate" ? t("Dictation") : t("Voice input")}
						</div>
						{!mode && (
							<>
								<p className="text-xs text-muted-foreground">
									{voice.isPending
										? t("Checking speech input…")
										: service
											? t(
													"Microphone audio goes to {service}. tome keeps the transcript in this chat when you send it.",
													{ service },
												)
											: hasBrowserRecognition()
												? t("Your browser’s speech service transcribes microphone audio.")
												: t(
														"Use the dictation key on your keyboard. To enable the microphone here, set up local Whisper or a transcription service on the host.",
													)}
								</p>
								<div className="flex flex-wrap gap-2">
									<Button
										size="sm"
										variant="outline"
										disabled={!voice.isSuccess || (!service && !hasBrowserRecognition())}
										onClick={() => void start("dictate")}
									>
										{t("Dictate a draft")}
									</Button>
									{canCall && (
										<Button
											size="sm"
											disabled={!voice.isSuccess || (!service && !hasBrowserRecognition())}
											onClick={() => void start("call")}
										>
											{t("Start voice call")}
										</Button>
									)}
								</div>
							</>
						)}
						{mode && (
							<>
								<p role="status" className="text-xs text-muted-foreground">
									{!ready
										? t("Waiting for microphone access…")
										: muted
											? t("Microphone muted.")
											: speaking
												? t("Reading the reply aloud.")
												: mode === "call"
													? t("Listening. Pause after each request to send it to this chat.")
													: t("Listening. Pause to add what you said to your draft.")}
								</p>
								<div className="flex flex-wrap gap-2">
									{ready && service && !muted && !speaking && (
										<Button size="sm" onClick={() => input.current?.finishUtterance()}>
											{mode === "call" ? t("Send now") : t("Finish dictation")}
										</Button>
									)}
									{ready && mode === "call" && (
										<Button
											size="sm"
											variant="outline"
											onClick={() => {
												setMuted(!muted);
												input.current?.setMuted(!muted);
											}}
										>
											{muted ? t("Unmute") : t("Mute")}
										</Button>
									)}
									{speaking && (
										<Button
											size="sm"
											variant="outline"
											onClick={() => {
												input.current?.interrupt();
											}}
										>
											{t("Interrupt reply")}
										</Button>
									)}
									<Button size="sm" variant="outline" onClick={stop}>
										{mode === "call" ? t("End call") : t("Cancel dictation")}
									</Button>
								</div>
							</>
						)}
						{(error || voice.isError) && (
							<p role="alert" className="text-xs text-destructive">
								{error ?? t("Could not load the voice configuration.")}
							</p>
						)}
					</Popover.Popup>
				</Popover.Positioner>
			</Popover.Portal>
		</Popover.Root>
	);
}
