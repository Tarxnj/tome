import { useLabels } from "@/lib/language";
import { MessageQueue } from "../../chat/web/message-queue";
import { useFollowLatest } from "@/lib/use-follow-latest";
import type { AgentRequest, GuestDiscussion } from "@tome/shared";
import { useState, useRef } from "react";

export function SharedMessages({ messages }: Pick<GuestDiscussion, "messages">) {
	const t = useLabels();

	return (
		<>
			{messages?.map((message) => (
				<p key={message.id} className="mt-3 whitespace-pre-wrap break-words">
					<strong className="block mb-1 text-xs text-muted-foreground">
						{message.guest
							? `${message.guest.name} ${t(message.guest.delivery === "steer" ? "· Steer" : "· Follow-up")}`
							: message.role === "user"
								? t("Owner")
								: "Agent"}
					</strong>
					{message.content}
				</p>
			))}
			{!messages?.length && <p>{t("No messages yet.")}</p>}
		</>
	);
}

function restoreDraft(draft: string, message: string) {
	return draft.trim() === message ? draft : [draft, message].filter(Boolean).join("\n\n");
}

export function GuestAgent({
	feed,
	submit,
	withdraw,
}: {
	feed: GuestDiscussion;
	withdraw: (nonce: string) => Promise<void>;
	submit: (request: AgentRequest) => Promise<void>;
}) {
	const t = useLabels();

	const [draft, setDraft] = useState("");
	const [sending, setSending] = useState(false);
	const [notice, setNotice] = useState("");
	const request = useRef<AgentRequest | undefined>(undefined);
	const { contentRef, followLatest } = useFollowLatest({ resume: 50 });
	async function send(delivery: AgentRequest["delivery"]) {
		const body = draft.trim();
		if (!body || sending) return;
		if (request.current?.body !== body || request.current.delivery !== delivery)
			request.current = { body, delivery, nonce: crypto.randomUUID() };
		const pending = request.current;
		setSending(true);
		setDraft("");
		try {
			await submit(pending);
			if (request.current !== pending) return;
			request.current = undefined;
			followLatest();
			setNotice(
				delivery === "steer"
					? t("Instruction sent.")
					: feed.work?.active
						? t("Follow-up queued.")
						: t("Message sent."),
			);
		} catch (e) {
			if (request.current !== pending) return;
			setDraft((current) => restoreDraft(draft, current));
			setNotice(e instanceof Error ? e.message : t("Could not send. Try again."));
		} finally {
			setSending(false);
		}
	}
	return (
		<section className="min-h-0 flex-1 flex flex-col" aria-label={t("Shared agent")}>
			<div className="[overflow-anchor:none] min-h-24 flex-1 overflow-auto px-4 pb-4 text-sm" role="log">
				<div ref={contentRef}>
					<SharedMessages messages={feed.messages ?? []} />
				</div>
			</div>
			{feed.messageQueue && (
				<div className="px-3">
					<MessageQueue
						messages={feed.messageQueue}
						onWithdraw={async (message, edit) => {
							await withdraw(message.nonce);
							if (request.current?.nonce === message.nonce) request.current = undefined;
							if (edit) setDraft((current) => restoreDraft(current, message.body));
							setNotice(edit ? t("Returned to your draft.") : t("Message cancelled."));
						}}
					/>
				</div>
			)}
			<form
				className="m-3 rounded-2xl border border-border p-3"
				onSubmit={(event) => {
					event.preventDefault();
					void send("followUp");
				}}
			>
				<textarea
					className="block w-full resize-none bg-transparent text-base outline-none focus-visible:ring-1 rounded-md p-1"
					aria-label={t("Message the agent")}
					placeholder={t("Message the agent…")}
					maxLength={6000}
					rows={3}
					disabled={sending}
					value={draft}
					onChange={(e) => {
						setDraft(e.target.value);
						setNotice("");
					}}
				/>
				<p role="status" className="text-xs text-muted-foreground py-2">
					{notice || t("The owner can see your instructions.")}
				</p>
				<div className="flex justify-end gap-2 text-sm">
					{feed.work?.active && (
						<button
							type="button"
							className="rounded-lg border px-3 py-2 disabled:opacity-50"
							disabled={!draft.trim() || sending}
							onClick={() => void send("steer")}
						>
							{t("Steer now")}
						</button>
					)}
					<button
						type="submit"
						disabled={!draft.trim() || sending}
						className="rounded-lg bg-primary text-primary-foreground px-3 py-2 disabled:opacity-50"
					>
						{feed.work?.active ? t("Queue") : t("Send")}
					</button>
				</div>
			</form>
		</section>
	);
}
