import { useLabels } from "@/lib/language";
import { Alert02Icon, ArrowDown01Icon, ArrowTurnForwardIcon, Clock01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import type { AgentRequest, ChannelDetail } from "@tome/shared";
import { useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { sendingDraft, type useConversationDraft } from "./conversation-draft";
import { Button } from "@/components/ui/primitives";
import { CopyButton } from "@/components/copy-button";
import { WorkspaceOutlet } from "@/extensions/workspace-parts";

type Pending = NonNullable<ChannelDetail["messageQueue"]>;
export type QueuedInput = Pending[number];
export type MessageQueues = ReadonlyMap<string, Pending>;

export function groupMessages(messages: ChannelDetail["messageQueue"]): MessageQueues {
	const byThread = new Map<string, Pending>();
	for (const message of messages ?? []) {
		const pending = byThread.get(message.channelId);
		if (pending) pending.push(message);
		else byThread.set(message.channelId, [message]);
	}
	return byThread;
}

export function SendingMessage({
	editor,
	waiting,
}: {
	editor: ReturnType<typeof useConversationDraft>;
	waiting: ChannelDetail["messageQueue"];
}) {
	const t = useLabels();
	const draft = useSyncExternalStore(editor.input.subscribe, () => sendingDraft(editor, waiting));
	if (!draft) return null;
	return (
		<div role="status" className="flex gap-2 py-1.5 px-2 text-xs text-muted-foreground">
			<span className="shrink-0">
				{draft.delivery === "followUp" ? t("Sending follow-up…") : t("Sending correction…")}
			</span>
			<span className="truncate text-foreground">
				{draft.text.trim() || (draft.skillSlug ? `/${draft.skillSlug}` : draft.attachments[0]?.filename)}
			</span>
		</div>
	);
}

function queueKey(message: QueuedInput | AgentRequest) {
	return "nonce" in message ? message.nonce : message.submissionId;
}

export function MessageQueue<T extends QueuedInput | AgentRequest>({
	messages,
	role,
	onWithdraw,
}: {
	messages: T[] | undefined;
	role?: string;
	onWithdraw?: (message: T, edit: boolean) => Promise<void>;
}) {
	const t = useLabels();

	const scroll = useRef<HTMLElement>(null);
	const following = useRef(true);
	const tail = messages?.at(-1);
	const latest = tail && queueKey(tail);
	useLayoutEffect(() => {
		const node = scroll.current;
		if (latest === undefined) {
			following.current = true;
			return;
		}
		if (node && following.current && !node.querySelector("details[open]")) node.scrollTop = node.scrollHeight;
	}, [latest]);
	if (!messages?.length) return null;
	const name = messages.every((message) => "status" in message && message.status === "unanswered")
		? t("Unsent messages")
		: t("Waiting messages");
	return (
		<section
			aria-label={role ? t("{queue} for {role}", { queue: name, role }) : name}
			aria-live="polite"
			ref={scroll}
			onScroll={({ currentTarget: node }) => {
				following.current = node.scrollHeight - node.scrollTop - node.clientHeight < 2;
			}}
			className="my-1.5 max-h-[min(22dvh,10rem)] overflow-y-auto overscroll-contain rounded-xl border border-border/70 bg-secondary/45 px-3 text-[13px]"
		>
			<ol className="divide-y divide-border/60">
				{messages.map((message) => (
					<li key={queueKey(message)}>
						<QueueItem
							message={message}
							withdraw={
								onWithdraw && ("nonce" in message || message.fromOwner)
									? (edit) => onWithdraw(message, edit)
									: undefined
							}
						/>
					</li>
				))}
			</ol>
		</section>
	);
}

function QueueItem({
	message,
	withdraw,
}: {
	message: QueuedInput | AgentRequest;
	withdraw: ((edit: boolean) => Promise<void>) | undefined;
}) {
	const t = useLabels();

	const [saving, setSaving] = useState(false);
	const [error, setError] = useState("");
	const { delivery } = message;
	const content = "nonce" in message ? message.body : message.content;
	const { guestName, skillSlug, attachments, status } = "nonce" in message ? {} : message;
	const filename = attachments?.[0]?.filename;
	async function takeBack(edit: boolean) {
		if (!withdraw || saving) return;
		setSaving(true);
		setError("");
		try {
			await withdraw(edit);
		} catch (e) {
			setError(e instanceof Error ? e.message : t("Could not withdraw this message."));
		} finally {
			setSaving(false);
		}
	}
	const stopped = status === "unanswered";
	const steering = delivery === "steer";
	return (
		<details className="group/queue">
			<summary className="flex cursor-pointer list-none items-start gap-2 rounded py-2 leading-5 focus-visible:outline-offset-[-2px] [&::-webkit-details-marker]:hidden">
				<span className="flex w-20 shrink-0 items-center gap-1.5 text-xs leading-5 text-muted-foreground">
					<HugeiconsIcon icon={stopped ? Alert02Icon : steering ? ArrowTurnForwardIcon : Clock01Icon} size={14} />
					{stopped ? t("Not sent") : steering ? t("Steering") : t("Queued")}
				</span>
				<span className="min-w-0 flex-1 truncate group-open/queue:whitespace-pre-wrap [overflow-wrap:anywhere]">
					{guestName && <span className="text-muted-foreground">{guestName} · </span>}
					{skillSlug && <span className="mr-1 font-medium">/{skillSlug}</span>}
					{content || (filename ? t("Attached {file}", { file: filename }) : !skillSlug && t("Message"))}
				</span>
				<HugeiconsIcon
					icon={ArrowDown01Icon}
					size={14}
					className="mt-0.5 shrink-0 text-muted-foreground group-open/queue:rotate-180"
				/>
			</summary>
			{attachments && (content || attachments.length > 1) && (
				<ul
					aria-label={t("Attached files")}
					className="mb-2 space-y-0.5 text-xs text-muted-foreground [overflow-wrap:anywhere]"
				>
					{attachments.map((file) => (
						<li key={file.id}>{file.filename}</li>
					))}
				</ul>
			)}
			<div className="flex flex-wrap items-center gap-2 pb-2 text-xs text-muted-foreground">
				<span className="min-w-[min(100%,12rem)] flex-1">
					{stopped
						? t("The run ended before delivery. Save anything you need before sending another message.")
						: steering
							? t("The agent will read this at the next break between steps.")
							: t("The agent will read this after the current reply.")}
				</span>
				{withdraw && !stopped && (
					<div className="ml-auto flex gap-1">
						<Button type="button" size="sm" variant="ghost" disabled={saving} onClick={() => void takeBack(true)}>
							{t("Edit")}
						</Button>
						<Button
							type="button"
							size="sm"
							variant="ghost"
							disabled={saving}
							onClick={() => void takeBack(false)}
						>
							{t("Cancel")}
						</Button>
					</div>
				)}
				{error && (
					<p role="alert" className="w-full text-destructive">
						{error}
					</p>
				)}
				{stopped && withdraw && (
					<Button size="sm" variant="ghost" disabled={saving} type="button" onClick={() => void takeBack(true)}>
						{t("Add to draft")}
					</Button>
				)}
				{stopped && content && <CopyButton text={content} label={t("Copy unsent message")} />}
				<div className="flex w-full min-w-0 flex-wrap items-center gap-2 empty:hidden">
					<WorkspaceOutlet
						slot="Queue"
						value={{
							channelId: "nonce" in message ? null : message.channelId,
							message,
							delivery,
							status: status ?? "queued",
						}}
					/>
				</div>
			</div>
		</details>
	);
}
