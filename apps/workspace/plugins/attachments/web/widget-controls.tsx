import { useContext, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { Check } from "typebox/value";
import { isRecord } from "@tome/kit/json";
import {
	WidgetActionReplySchema,
	WidgetActionsSchema,
	WidgetValueSchema,
	WidgetDisplaySchema,
	widgetReviewText,
	type WidgetAction,
	type WidgetActionPacket,
	type WidgetActionReply,
} from "@tome/shared";
import { Button } from "@/components/ui/primitives";
import { downloadBlob } from "@/lib/downloads";
import { requestData } from "@/lib/http-client";
import { useLabels } from "@/lib/language";
import { isPairedDevice } from "@/lib/session-token";
import { formatBytes } from "@/lib/display-format";
import { widgetDownload, type WidgetDownload } from "./widget-download";
import { WidgetToolsEnabled } from "./document-preview";
import { WidgetReview } from "./widget-review";

type Prompt = NonNullable<WidgetActionReply["request"]>;
type Interaction = {
	decide: (request: Prompt, allow: boolean) => void;
	reply: (message: Record<string, unknown>) => void;
};

export function WidgetControls({
	attachment,
	port,
	writable,
	busy,
	reviewing,
}: {
	attachment: string;
	port: MessagePort;
	writable: boolean;
	busy: boolean;
	reviewing: RefObject<boolean>;
}) {
	const t = useLabels();
	const [download, setDownload] = useState<WidgetDownload>();
	const [actions, setActions] = useState<WidgetAction[]>([]);
	const [session, enable] = useState<string>();
	const [prompt, show] = useState<Prompt>();
	const [error, fail] = useState(false);
	const interaction = useRef<Interaction>(undefined);
	const pending = useRef<WidgetDownload>(undefined);
	const generation = useRef(0);
	const muted = useRef(false);
	const tools = useContext(WidgetToolsEnabled);
	const host = writable && !isPairedDevice() && (tools || actions.length > 0);
	useLayoutEffect(() => {
		reviewing.current = !!download || (!!prompt && !prompt.running);
		return () => {
			reviewing.current = false;
		};
	}, [download, prompt, reviewing]);

	function finishDownload(offer: WidgetDownload, save: boolean) {
		if (pending.current !== offer) return;
		pending.current = undefined;
		setDownload(undefined);
		if (save) downloadBlob(offer.blob, offer.name);
		else muted.current = true;
		port.postMessage({ kind: "download", ok: save });
	}
	useLayoutEffect(() => {
		port.onmessage = ({ data }: MessageEvent<unknown>) => {
			if (!isRecord(data)) return;
			if (data.kind === "actions") {
				enable(undefined);
				generation.current =
					typeof data.generation === "number" && Number.isSafeInteger(data.generation) ? data.generation : 0;
				setActions(generation.current && Check(WidgetActionsSchema, data.actions) ? data.actions : []);
			} else if (data.kind === "download") {
				if (pending.current) return;
				const offer = widgetDownload(data);
				if (!offer || muted.current || reviewing.current) return port.postMessage({ kind: "download", ok: false });
				pending.current = offer;
				setDownload(offer);
			} else interaction.current?.reply(data);
		};
		return () => {
			pending.current = undefined;
			port.onmessage = null;
		};
	}, [port, reviewing]);

	useLayoutEffect(() => {
		if (!session || !host) {
			show(undefined);
			enable(undefined);
			return;
		}
		const path = `/api/attachments/${encodeURIComponent(attachment)}/widget/actions`;
		const lifetime = new AbortController();
		let timer: ReturnType<typeof setTimeout> | undefined;
		let sequence = 0;
		let current: Prompt | undefined;
		const key = session;
		const registered = generation.current;
		const send = (packet: WidgetActionPacket, signal: AbortSignal) =>
			requestData(WidgetActionReplySchema, path, {
				method: "POST",
				signal,
				body: JSON.stringify(packet),
			});
		async function exchange(packet: WidgetActionPacket) {
			const counter = ++sequence;
			clearTimeout(timer);
			try {
				const reply = await send(packet, AbortSignal.any([lifetime.signal, AbortSignal.timeout(5000)]));
				if (lifetime.signal.aborted || counter !== sequence) return;
				const next = reply.request;
				if (next && "review" in next && next.review === "display") {
					// Freeze the local report for this request. Polling cannot replace a reviewed value.
					if (current?.id !== next.id) {
						current = next;
						show(undefined);
						port.postMessage({ kind: "display", id: next.id });
					}
				} else {
					current = next;
					show(current);
				}
				if (packet.action === "run" && current?.running && "name" in current && current.id === packet.id)
					port.postMessage({
						kind: "run",
						generation: registered,
						id: current.id,
						name: current.name,
						value: current.value,
					});
				timer = setTimeout(() => void exchange({ session: key, action: "poll" }), 1000);
			} catch {
				if (lifetime.signal.aborted || counter !== sequence) return;
				enable(undefined);
				fail(true);
			}
		}
		interaction.current = {
			decide(request, allow) {
				if (!current || current.running || current.id !== request.id) return;
				current = undefined;
				show(undefined);
				if (allow && "review" in request && request.review === "display")
					void exchange({ session, action: "display", id: request.id, text: request.text });
				else void exchange({ session, action: allow ? "run" : "decline", id: request.id });
			},
			reply(data) {
				if (!current || data.id !== current.id) return;
				if ("review" in current) {
					if (
						current.review === "display" &&
						!current.text &&
						data.kind === "display" &&
						Check(WidgetDisplaySchema, data.info)
					) {
						const text = widgetReviewText(data.info);
						current = { ...current, text };
						show(current);
					}
					return;
				}
				if (!current.running) return;
				const id = current.id;
				current = undefined;
				void exchange(
					data.kind === "result" && Check(WidgetValueSchema, data.value)
						? { session, action: "result", id, value: data.value }
						: { session, action: "failed", id },
				);
			},
		};
		void exchange({ session, action: "enable", actions });
		return () => {
			interaction.current = undefined;
			lifetime.abort();
			clearTimeout(timer);
			void send({ session, action: "stop" }, AbortSignal.timeout(3000)).catch(() => undefined);
		};
	}, [session, host, actions, port, attachment]);

	if (busy) return null;
	if (prompt && !prompt.running && !download) {
		const review = "review" in prompt ? prompt.review : undefined;
		const changes = review === "changes";
		return (
			<WidgetReview
				key={prompt.id}
				text={"review" in prompt ? prompt.text : JSON.stringify({ name: prompt.name, value: prompt.value })}
				prompt={{
					title: t("Widget action"),
					label: t("Requested widget input"),
					detail: changes
						? t("This will update the saved data for everyone using this widget.")
						: review === "display"
							? t("Share this view’s size and recent errors with the agent?")
							: review === "state"
								? t("Share this saved widget data with the agent?")
								: review === "source"
									? t("Share this widget source with the agent?")
									: t("This can change shared data. Running the action sends its result to the agent."),
					confirm: changes ? t("Save changes") : review ? t("Send to agent") : t("Run action"),
					cancel: t("Decline action"),
				}}
				add={() => interaction.current?.decide(prompt, true)}
				dismiss={() => interaction.current?.decide(prompt, false)}
			/>
		);
	}
	if (download)
		return (
			<WidgetReview
				key={download.name}
				text={download.json}
				prompt={{
					title: t("Widget download"),
					label: t("JSON to download"),
					detail: (
						<>
							<bdi>{download.name}</bdi> · <bdi dir="ltr">{formatBytes(download.blob.size)}</bdi>
							{download.json === undefined && (
								<span className="mt-1 block text-muted-foreground">
									{t("Only open this file if you trust the widget.")}
								</span>
							)}
						</>
					),
					confirm: download.json === undefined ? t("Download file") : t("Download JSON"),
					cancel: t("Dismiss download"),
				}}
				add={() => finishDownload(download, true)}
				dismiss={() => finishDownload(download, false)}
			/>
		);
	if (!host) return null;
	return (
		<div className="relative z-20 mt-2 flex shrink-0 flex-wrap items-center gap-2 border-t border-border bg-card pt-2 text-xs">
			<Button
				size="sm"
				variant="outline"
				onClick={() => {
					fail(false);
					enable(session ? undefined : crypto.randomUUID());
				}}
			>
				{session ? t("Disable widget actions") : t("Enable widget actions")}
			</Button>
			<span className="min-w-0 flex-1 wrap-anywhere text-muted-foreground" role="status">
				{prompt?.running
					? t("Waiting for the widget…")
					: actions.length
						? actions.map((a) => a.name).join(" · ")
						: t("Review agent requests to inspect or edit this widget.")}
			</span>
			{error && (
				<p role="alert">
					{t(
						"Widget actions stopped. Check Interactive widgets for the profile and project, then close any other tab using actions.",
					)}
				</p>
			)}
		</div>
	);
}
