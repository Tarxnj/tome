import { LinkedChat, SyncChats } from "./sync-chats";
import { useLabels } from "@/lib/language";
import { MachineThreadSchema, MachineReceiptSchema, type MachineReceipt } from "@tome/shared";
import { Type } from "typebox";
import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { type Directory, request, useOwnerMachines } from "./machine-network";
import { Button } from "@/components/ui/primitives";
import { MachineAccess } from "./machine-access";
import { MoveThread } from "./move-thread";

const RemoteChatSchema = Type.Object({
	before: Type.Optional(Type.String()),
	busy: Type.Boolean(),
	waiting: Type.Boolean(),
	movedTo: Type.Optional(Type.String()),
	movePending: Type.Optional(Type.Boolean()),
	messages: Type.Array(Type.Object({ id: Type.String(), role: Type.String(), content: Type.String() })),
	stream: Type.String(),
});
const field = "min-w-0 max-w-full rounded-lg border border-border bg-background px-2.5 py-2 text-sm";
export function OwnerMachines() {
	const t = useLabels();

	const client = useQueryClient();
	const [selection, select] = useState("");
	const [thread, inspect] = useState("");
	const [drafts, setDrafts] = useState(() => new Map<string, { content: string; requestId: string }>());
	const [before, page] = useState<string>();
	const directory = useOwnerMachines();
	const machines = directory.data?.machines ?? [];
	const machine = machines.find((m) => m.id === selection);
	const draftId = JSON.stringify([selection, machine?.accessId, thread]);
	const draft = drafts.get(draftId);
	const content = draft?.content ?? "";
	function write(id: string, text: string) {
		const edited = text && { content: text, requestId: crypto.randomUUID() };
		setDrafts((current) => {
			const next = new Map(current);
			if (edited) next.set(id, edited);
			else next.delete(id);
			return next;
		});
	}
	const tasks = useQuery({
		queryKey: ["machine-chats", selection, machine?.accessId, machine?.read],
		queryFn: () =>
			request(Type.Object({ threads: Type.Array(MachineThreadSchema) }), {
				action: "browse",
				machine: selection,
				accessId: machine?.accessId,
			}),
		enabled: !!machine?.online && machine.read,
		refetchInterval: 8000,
		retry: false,
		gcTime: 0,
	});
	const detail = useQuery({
		queryKey: ["machine-thread", selection, thread, before, machine?.accessId, machine?.read],
		queryFn: () =>
			request(RemoteChatSchema, {
				action: "read",
				machine: selection,
				accessId: machine?.accessId,
				id: thread,
				before,
			}),
		enabled: !!thread && !!machine?.online && machine.read,
		refetchInterval: (q) => (before ? false : q.state.data?.busy ? 1500 : 6000),
		retry: false,
		gcTime: 0,
	});
	function opened(result: MachineReceipt) {
		page(undefined);
		select(result.machine);
		inspect(result.id);
		void client.invalidateQueries({ queryKey: ["owner-machines"] });
		void client.invalidateQueries({ queryKey: ["machine-chats", result.machine] });
		void client.invalidateQueries({ queryKey: ["machine-thread", result.machine, result.id] });
		void client.invalidateQueries({ queryKey: ["bootstrap"] });
	}
	const submit = useMutation({
		mutationFn: async () => ({
			draftId,
			receipt: await request(MachineReceiptSchema, {
				action: thread ? "reply" : "run",
				machine: selection || "auto",
				accessId: machine?.accessId,
				id: thread || undefined,
				...draft,
			}),
		}),
		onSuccess: ({ draftId, receipt }) => {
			write(draftId, "");
			opened(receipt);
		},
		retry: false,
	});
	if (directory.isPending) return <p role="status">{t("Finding your computers…")}</p>;
	if (directory.error)
		return (
			<Button variant="outline" onClick={() => void directory.refetch()}>
				{t("Reconnect to machine group")}
			</Button>
		);
	const detached = (directory.data.history ?? [])
		.filter((link) => !machines.some((m) => m.accessId === link.accessId))
		.map((link) => <LinkedChat key={link.id} link={link} online={false} />);
	if (!machines.length)
		return (
			<>
				<p className="mt-2 text-xs text-muted-foreground">{t("No other computers enrolled in this group.")}</p>
				{detached}
			</>
		);
	const chat = thread && machine?.online && machine.read && !detail.error ? detail.data : undefined;
	const canRun = thread
		? !!chat && !chat.movedTo && machine?.reply
		: selection
			? machine?.available
			: machines.some((m) => m.available);
	function change(id: string, threadId = "") {
		page(undefined);
		select(id);
		inspect(threadId);
		submit.reset();
	}
	return (
		<div className="mt-3 min-w-0 space-y-3">
			<div className="relative ms-1 grid grid-cols-[repeat(auto-fit,minmax(min(100%,12rem),1fr))] gap-2 border-s border-border ps-4 before:absolute before:top-5 before:start-0 before:w-4 before:border-t before:border-border">
				{machines.map((m) => (
					<button
						type="button"
						key={m.id}
						disabled={submit.isPending}
						aria-pressed={selection === m.id}
						className="min-w-0 rounded-xl border border-border p-3 text-start transition-colors hover:bg-muted aria-pressed:border-primary/60 aria-pressed:bg-primary/5"
						onClick={() => change(m.id)}
					>
						<span className="flex items-center gap-2 font-medium">
							<span
								className={`size-2 shrink-0 rounded-full ${m.online ? "bg-emerald-500" : "bg-muted-foreground/50"}`}
							/>
							<span className="truncate" title={m.id}>
								{m.id}
							</span>
						</span>
						<span className="mt-1 block text-xs text-muted-foreground">
							{m.online
								? !m.read
									? t("Status only")
									: m.available
										? `${m.busy ? t("{count} active", { count: m.busy }) : t("Ready")} · ${t("Browse chats")}`
										: m.reply
											? t("Browse and reply")
											: t("Browse chats")
								: t("Offline")}
						</span>
					</button>
				))}
			</div>
			{detached}
			{machine && <MachineAccess key={`access:${machine.accessId}`} machine={machine} />}
			<div className="space-y-2 rounded-xl bg-muted/40 p-3">
				<div className="grid gap-2 sm:grid-cols-2">
					<select
						className={field}
						value={selection}
						aria-label={t("Run on")}
						disabled={submit.isPending}
						onChange={(e) => change(e.target.value)}
					>
						<option value="">{t("Auto · Least busy computer")}</option>
						{machines.map((m) => (
							<option key={m.id} value={m.id}>
								{m.id}
							</option>
						))}
					</select>
					{machine?.online && machine.read && (
						<select
							aria-label={t("Remote chat")}
							className={`${field} flex-1`}
							value={thread}
							onChange={(e) => change(selection, e.target.value)}
							disabled={submit.isPending}
						>
							<option value="">{t("New chat")}</option>
							{!tasks.error &&
								tasks.data?.threads.map((c) => (
									<option key={c.id} value={c.id}>
										{c.busy ? "● " : ""}
										{c.title}
									</option>
								))}
						</select>
					)}
				</div>
				{before && (
					<Button variant="outline" onClick={() => page(undefined)}>
						{t("Latest messages")}
					</Button>
				)}
				{(tasks.error || detail.error) && (
					<p role="alert" className="text-xs text-destructive">
						{t("Couldn’t refresh this chat. Check the connection.")}
					</p>
				)}
				{chat && (
					<section
						className="max-h-72 space-y-2 overflow-auto rounded-lg bg-background p-3 text-sm"
						aria-label={t("Remote conversation")}
					>
						<p className="text-xs text-muted-foreground">
							{before ? t("Earlier messages") : t("Recent messages")} ·{" "}
							{chat.waiting
								? t("Waiting for a decision on the host")
								: chat.busy
									? t("Working…")
									: chat.movePending
										? chat.movedTo
											? t("Waiting for confirmation from {host}", { host: chat.movedTo })
											: t("Waiting for transfer confirmation")
										: chat.movedTo
											? t("Moved to {host}", { host: chat.movedTo })
											: t("Up to date")}
						</p>
						{chat.before && (
							<Button variant="ghost" onClick={() => page(chat.before)}>
								{t("Older messages")}
							</Button>
						)}
						{chat.messages.map((m) => (
							<p key={m.id} className="whitespace-pre-wrap break-words">
								<span className="block text-xs font-medium text-muted-foreground">
									{m.role === "user" ? t("You") : "tome"}
								</span>
								{m.content}
							</p>
						))}
						{chat.stream && <p className="whitespace-pre-wrap break-words">{chat.stream}</p>}
					</section>
				)}
				{(thread ? machine?.reply : machine ? machine.available : machines.some((m) => m.available)) && (
					<form
						className="flex flex-wrap items-center gap-2"
						onSubmit={(e) => {
							e.preventDefault();
							if (content.trim() && canRun && !submit.isPending) submit.mutate();
						}}
					>
						<input
							className={`${field} flex-1`}
							aria-label={t("Remote message")}
							placeholder={thread ? t("Reply to this chat") : t("Start a task on another computer")}
							disabled={submit.isPending}
							value={content}
							onChange={(e) => write(draftId, e.target.value)}
							maxLength={16000}
						/>
						<Button type="submit" disabled={!content.trim() || !canRun || submit.isPending}>
							{thread ? t("Send reply") : t("Run task")}
						</Button>
					</form>
				)}
				{submit.error && <p role="alert">{submit.error.message}</p>}
				{machine?.online && !machine.read && (
					<p className="text-xs text-muted-foreground">
						{t("Open Devices on {machine} to grant this computer access.", { machine: machine.id })}
					</p>
				)}
				{!selection && (
					<p className="text-xs text-muted-foreground">
						{t("Only your message is sent. The selected computer uses its own files and tools.")}
					</p>
				)}
			</div>
			{machine && directory.data.history && (
				<SyncChats
					key={`sync:${machine.accessId}`}
					machine={machine}
					links={directory.data.history}
					threads={machine.online && machine.read && !tasks.error ? (tasks.data?.threads ?? []) : []}
				/>
			)}
			{machine?.imports && (
				<MoveThread
					key={`move:${machine.accessId}`}
					destination={machine}
					pending={directory.data.pending}
					opened={opened}
				/>
			)}
			{directory.data.pending.map((p) => (
				<Retry key={p.id} pending={p} opened={opened} />
			))}
		</div>
	);
}

function Retry({
	pending,
	opened,
}: {
	pending: Directory["pending"][number];
	opened: (result: MachineReceipt) => void;
}) {
	const t = useLabels();

	const retry = useMutation({
		mutationFn: () => request(MachineReceiptSchema, { action: "move", ...pending }),
		onSuccess: opened,
		retry: false,
	});
	return (
		<div>
			<Button variant="outline" disabled={retry.isPending} onClick={() => retry.mutate()}>
				{t("Resume transfer to {machine}", { machine: pending.machine })}
			</Button>
			{retry.error && <p role="alert">{retry.error.message}</p>}
		</div>
	);
}
