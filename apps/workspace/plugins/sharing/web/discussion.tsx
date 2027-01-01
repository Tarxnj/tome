import { useLanguage, useLabels } from "@/lib/language";
import { useFollowLatest } from "@/lib/use-follow-latest";
import type { DiscussionPost, DiscussionReader, GuestDiscussion } from "@tome/shared";
import { useEffect, useRef, useState } from "react";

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

export type DiscussionDraft = { text: string; nonce?: string };
type ReportReadPosition = (through: number, signal: AbortSignal) => Promise<DiscussionReader[]>;
export function Discussion({
	report,
	visible = true,
	saved,
	posts,
	send,
	addToChat,
	answer,
}: {
	report: ReportReadPosition;
	visible?: boolean;
	saved?: DiscussionDraft;
	posts: DiscussionPost[];
	send?: (body: string, nonce: string) => Promise<void>;
	addToChat?: (text: string) => void;
	answer?: string;
}) {
	const { t, locale } = useLanguage();

	const [draft, setText] = useState(saved?.text ?? "");
	function setDraft(value: string) {
		if (saved) {
			saved.text = value;
			delete saved.nonce;
		}
		setText(value);
	}
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState("");
	const pending = useRef<{ body: string; nonce: string } | null>(null);
	const latest = posts.at(-1)?.id;
	const { contentRef, followLatest } = useFollowLatest({ resume: 50 });
	const bottom = useRef<HTMLDivElement>(null);
	const reportRef = useRef(report);
	reportRef.current = report;
	const [readers, setReaders] = useState<DiscussionReader[]>([]);
	useEffect(() => {
		const marker = bottom.current;
		if (!visible || !marker) return;
		let atEnd = false;
		let pending: AbortController | undefined;
		async function update() {
			pending?.abort();
			if (document.hidden) return;
			pending = new AbortController();
			const { signal } = pending;
			try {
				const rows = await reportRef.current(atEnd && latest ? latest : 0, signal);
				if (!signal.aborted) setReaders(rows);
			} catch {
				if (!signal.aborted) setReaders([]);
			}
		}
		const observer = new IntersectionObserver(([entry]) => {
			atEnd = !!entry?.isIntersecting;
			void update();
		});
		observer.observe(marker);
		const timer = setInterval(update, 10000);
		document.addEventListener("visibilitychange", update);
		return () => {
			pending?.abort();
			observer.disconnect();
			clearInterval(timer);
			document.removeEventListener("visibilitychange", update);
		};
	}, [latest, visible]);
	const here = readers.filter((r) => r.online).map((r) => r.name);
	async function publish() {
		const body = draft.trim();
		if (!send || !body || busy) return;
		setBusy(true);
		setError("");
		if (pending.current?.body !== body) pending.current = { body, nonce: saved?.nonce ?? crypto.randomUUID() };
		const { nonce } = pending.current;
		if (saved) saved.nonce = nonce;
		try {
			await send(body, nonce);
			if (saved && saved.nonce !== nonce) return;
			pending.current = null;
			followLatest();
			setDraft("");
		} catch (e) {
			setError(e instanceof Error ? e.message : t("Could not send. Try again."));
		} finally {
			setBusy(false);
		}
	}
	return (
		<>
			{here.length > 0 && (
				<p className="truncate px-5 pt-2 text-xs text-muted-foreground" title={here.join(", ")}>
					<span aria-hidden className="me-1 inline-block size-1.5 rounded-full bg-emerald-500" />
					{t("Here now ·")} {here.join(", ")}
				</p>
			)}
			<div
				role="log"
				aria-label={t("Shared messages")}
				className="scroll-feed min-h-24 flex-1 overflow-auto px-5 py-4"
			>
				<div ref={contentRef}>
					{posts.length === 0 && (
						<div className="mx-auto max-w-xs py-8 text-center text-sm text-muted-foreground">
							<h3 className="mb-1 font-semibold text-foreground">{t("A separate space to talk")}</h3>
							{t("Posts here go to everyone invited. They do not send instructions to the agent.")}
						</div>
					)}
					{posts.map((post) => (
						<article key={post.id} className="mb-5 flex items-start gap-3">
							<span
								aria-hidden
								className={
									"grid size-8 shrink-0 place-items-center rounded-full text-xs font-semibold " +
									(post.owner
										? "bg-violet-500/15 text-violet-600 dark:text-violet-300"
										: "bg-teal-500/15 text-teal-700 dark:text-teal-300")
								}
							>
								{[...post.author][0]?.toUpperCase()}
							</span>
							<div className="min-w-0 flex-1">
								<div className="flex items-baseline gap-2 text-xs">
									<b className="truncate">{post.author}</b>
									<time
										className="shrink-0 text-muted-foreground"
										dateTime={post.createdAt}
										title={new Date(post.createdAt).toLocaleString(locale)}
									>
										{new Date(post.createdAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}
									</time>
								</div>
								<p className="mt-1 whitespace-pre-wrap text-sm leading-relaxed wrap-anywhere" dir="auto">
									{post.body}
								</p>
								{readers.some((r) => r.through === post.id) && (
									<p className="mt-1 text-xs text-muted-foreground break-words">
										{t("Seen by")}{" "}
										{readers
											.filter((r) => r.through === post.id)
											.map((r) => r.name)
											.join(", ")}
									</p>
								)}
								{addToChat && !post.owner && (
									<button
										className="mt-1 py-1 text-xs font-semibold text-muted-foreground hover:text-foreground"
										type="button"
										onClick={() =>
											addToChat(
												`${t("Guest suggestion from {author} · shared message #{id}", { author: post.author, id: String(post.id) })}\n${post.body}`.replace(
													/^/gm,
													"> ",
												),
											)
										}
									>
										{t("Add to private draft")}
									</button>
								)}
							</div>
						</article>
					))}
					<div ref={bottom} aria-hidden className="h-px" />
				</div>
			</div>
			{send ? (
				<form
					className="m-3 rounded-2xl border border-border bg-background p-3 shadow-sm focus-within:border-ring"
					onSubmit={(e) => {
						e.preventDefault();
						void publish();
					}}
				>
					<textarea
						aria-label={t("Shared message")}
						className="block w-full resize-none bg-transparent text-base outline-none md:text-sm"
						placeholder={t("Message everyone…")}
						rows={3}
						maxLength={6000}
						value={draft}
						onChange={(e) => setDraft(e.target.value)}
						disabled={busy}
					/>
					{error && (
						<p role="alert" className="my-2 text-xs text-destructive">
							{error}
						</p>
					)}
					<div className="flex items-center justify-between gap-2">
						{answer && !draft ? (
							<button
								type="button"
								className="text-start text-xs font-medium text-muted-foreground hover:text-foreground"
								onClick={() => setDraft(answer)}
							>
								{t("Draft from last reply")}
							</button>
						) : (
							<span className="text-xs text-muted-foreground">{t("Shared with everyone here")}</span>
						)}
						<button
							type="submit"
							className="rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:opacity-45"
							disabled={!draft.trim() || busy || draft.length > 6000}
						>
							{t("Post")}
						</button>
					</div>
					{draft.length > 6000 && (
						<p role="alert" className="text-xs text-destructive">
							{t("Shorten the message to 6,000 characters.")}
						</p>
					)}
				</form>
			) : (
				<p className="border-t border-border p-4 text-center text-sm text-muted-foreground">
					{t("View only. Ask the owner to let you post.")}
				</p>
			)}
		</>
	);
}
