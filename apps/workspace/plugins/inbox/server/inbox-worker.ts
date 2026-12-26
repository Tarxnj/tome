import { randomUUID } from "node:crypto";
import { submissionId } from "@tome/agent";
import type { AppContext } from "../../../src/extensions/v1.js";
import { settledMessage } from "../../chat/server/message-receipts.js";
import { deliver, type destinations } from "./delivery.js";

type InboxItem = {
	id: string;
	channel: string;
	content: string;
	key: string;
	status: "queued" | "admitting" | "running" | "delivering";
	submission: number | null;
	result: string | null;
	target: string | null;
	dueAt: number;
	everyMinutes: number | null;
	checkAt: number;
	attempts: number;
};

export function startInboxWorker({ db, runtime }: AppContext, targets: ReturnType<typeof destinations>) {
	const { sqlite } = db;
	const stop = new AbortController();
	let timer: ReturnType<typeof setTimeout> | undefined;
	let active: Promise<void> | undefined;
	let requested = false;

	async function finish(item: InboxItem, result: string) {
		const period = (item.everyMinutes ?? 0) * 60000;
		const due = period ? item.dueAt + (1 + Math.floor(Math.max(0, Date.now() - item.dueAt) / period)) * period : null;
		await sqlite.run(
			`UPDATE tome_app_inbox SET status=?,result=?,checkAt=?,dueAt=coalesce(?,dueAt),
			key=?,submission=NULL,attempts=0 WHERE key=?`,
			due ? "queued" : item.target ? "sent" : "done",
			result,
			due,
			due,
			due ? randomUUID() : item.key,
			item.key,
		);
	}
	async function advance(item: InboxItem) {
		const wait = (delay = 500) =>
			sqlite.run(
				"UPDATE tome_app_inbox SET checkAt=?,status=?,attempts=0 WHERE key=? AND status=?",
				Date.now() + delay,
				item.submission === null ? "queued" : "running",
				item.key,
				item.status,
			);
		if (item.status === "delivering") {
			await deliver(targets, item, stop.signal);
			return finish(item, item.result ?? "");
		}
		if (item.submission === null) {
			const chat = await db.getChannel(item.channel);
			if (!chat) return;
			const request = `inbox:${item.key}`;
			// A committed turn can outlive the agent settings that allowed it to start.
			const saved =
				item.status === "admitting"
					? await sqlite.get<{ id: number }>(
							"SELECT id FROM tome_submissions WHERE conversation_id=? AND request_id=?",
							chat.runtimeConversationId,
							request,
						)
					: undefined;
			if (!saved) {
				if (await runtime.isChannelRunning(item.channel)) return wait();
				if (chat.movedTo || (await db.getAgent(chat.agentId, chat.id))?.paused) return wait(5000);
				stop.signal.throwIfAborted();
				if (
					item.status === "queued" &&
					!(await sqlite.runCounted(
						"UPDATE tome_app_inbox SET status='admitting' WHERE key=? AND status='queued'",
						item.key,
					))
				)
					return;
			}
			stop.signal.throwIfAborted();
			const id = saved?.id ?? (await runtime.submitEvent(item.channel, item.content, request));
			return sqlite.run(
				"UPDATE tome_app_inbox SET status='running',submission=?,checkAt=?,attempts=0 WHERE key=?",
				id,
				Date.now(),
				item.key,
			);
		}
		const record = await runtime.store.getSubmission(submissionId(item.submission));
		if (!record || record.requestId !== `inbox:${item.key}`) throw new Error("Missing inbox submission.");
		const settled = record.settlement;
		if (!settled) return wait(Date.now() - record.createdAt > 30_000 ? 10_000 : 500);
		const reply = await settledMessage(runtime.store, record.conversationId, settled);
		if (reply.status !== "done") {
			return sqlite.run(
				"UPDATE tome_app_inbox SET status='failed',result=?,checkAt=NULL,attempts=0 WHERE key=?",
				reply.content,
				item.key,
			);
		}
		const result = reply.content;
		if (!item.target) return finish(item, result);
		return sqlite.run(
			"UPDATE tome_app_inbox SET status='delivering',result=?,checkAt=?,attempts=0 WHERE key=?",
			result,
			Date.now(),
			item.key,
		);
	}
	async function tick() {
		const item = await sqlite.get<InboxItem>(
			"SELECT * FROM tome_app_inbox WHERE checkAt IS NOT NULL ORDER BY checkAt,rowid LIMIT 1",
		);
		if (!item || stop.signal.aborted) return;
		if (item.checkAt > Date.now()) return item.checkAt - Date.now();
		try {
			await advance(item);
		} catch {
			if (stop.signal.aborted) return;
			if (item.attempts === 7)
				process.emitWarning(
					"Inbox retries paused. Check the provider or delivery destination, then open Scheduled work to retry.",
				);
			const retry = item.attempts >= 7 ? null : Date.now() + 1000 * 2 ** item.attempts;
			await sqlite.run(
				"UPDATE tome_app_inbox SET attempts=attempts+1,checkAt=? WHERE key=? AND checkAt IS NOT NULL",
				retry,
				item.key,
			);
		}
		return 0;
	}

	function wake(delay = 0) {
		if (stop.signal.aborted) return;
		if (active) {
			requested = true;
			return;
		}
		clearTimeout(timer);
		timer = setTimeout(
			() => {
				active = tick()
					.catch(() => {
						process.emitWarning("Could not read the inbox. Retrying in five seconds.");
						return 5000;
					})
					.then((next) => {
						active = undefined;
						if (requested || next !== undefined) wake(requested ? 0 : next);
						requested = false;
					});
			},
			Math.min(60_000, Math.max(0, delay)),
		);
		timer.unref();
	}
	wake();
	return {
		wake,
		async close() {
			stop.abort();
			clearTimeout(timer);
			await active;
		},
	};
}
