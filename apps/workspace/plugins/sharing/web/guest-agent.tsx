import type { AgentRequest, GuestDiscussion } from "@tome/shared";
import { useState, useRef, useEffect } from "react";

export function SharedMessages({ messages }: Pick<GuestDiscussion, "messages">) {
	return (
		<>
			{messages?.map((message) => (
				<p key={message.id} className="mt-3 whitespace-pre-wrap break-words">
					<strong className="block mb-1 text-xs text-muted-foreground">
						{message.guest
							? message.guest.name + (message.guest.delivery === "steer" ? " · Steer" : " · Follow-up")
							: message.role === "user"
								? "Owner"
								: "Agent"}
					</strong>
					{message.content}
				</p>
			))}
			{!messages?.length && <p>No messages yet.</p>}
		</>
	);
}

export function GuestAgent({
	feed,
	submit,
}: {
	feed: GuestDiscussion;
	submit: (request: AgentRequest) => Promise<void>;
}) {
	const [draft, setDraft] = useState("");
	const [sending, setSending] = useState(false);
	const [notice, setNotice] = useState("");
	const request = useRef<AgentRequest | undefined>(undefined);
	const log = useRef<HTMLDivElement>(null);
	const follow = useRef(true);
	const latest = feed.messages?.at(-1)?.id;
	useEffect(() => {
		if (latest && log.current && follow.current) log.current.scrollTop = log.current.scrollHeight;
	}, [latest]);
	async function send(delivery: AgentRequest["delivery"]) {
		const body = draft.trim();
		if (!body || sending) return;
		if (request.current?.body !== body || request.current.delivery !== delivery)
			request.current = { body, delivery, nonce: crypto.randomUUID() };
		setSending(true);
		try {
			await submit(request.current);
			request.current = undefined;
			setDraft("");
			follow.current = true;
			setNotice(
				delivery === "steer" ? "Instruction sent." : feed.work?.active ? "Follow-up queued." : "Message sent.",
			);
		} catch (e) {
			setNotice(e instanceof Error ? e.message : "Could not send. Try again.");
		} finally {
			setSending(false);
		}
	}
	return (
		<section className="min-h-0 flex-1 flex flex-col" aria-label="Shared agent">
			<div
				className="min-h-24 flex-1 overflow-auto px-4 pb-4 text-sm"
				ref={log}
				role="log"
				onScroll={({ currentTarget: el }) => {
					follow.current = el.scrollHeight - el.clientHeight - el.scrollTop < 50;
				}}
			>
				<SharedMessages messages={feed.messages ?? []} />
			</div>
			<form
				className="m-3 rounded-2xl border border-border p-3"
				onSubmit={(event) => {
					event.preventDefault();
					void send("followUp");
				}}
			>
				<textarea
					className="block w-full resize-none bg-transparent text-base outline-none focus-visible:ring-1 rounded-md p-1"
					aria-label="Message the agent"
					placeholder="Message the agent…"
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
					{notice || "The owner can see your instructions."}
				</p>
				<div className="flex justify-end gap-2 text-sm">
					{feed.work?.active && (
						<button
							type="button"
							className="rounded-lg border px-3 py-2 disabled:opacity-50"
							disabled={!draft.trim() || sending}
							onClick={() => void send("steer")}
						>
							Steer now
						</button>
					)}
					<button
						type="submit"
						disabled={!draft.trim() || sending}
						className="rounded-lg bg-primary text-primary-foreground px-3 py-2 disabled:opacity-50"
					>
						{feed.work?.active ? "Queue" : "Send"}
					</button>
				</div>
			</form>
		</section>
	);
}
