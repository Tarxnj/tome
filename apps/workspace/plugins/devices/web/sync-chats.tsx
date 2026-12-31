import { useState } from "react";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Type, type Static } from "typebox";
import {
	ChatVersionsSchema,
	type ChatLink,
	type ChatSyncAction,
	type MachineStatus,
	type MachineThreadSchema,
} from "@tome/shared";
import { Button } from "@/components/ui/primitives";
import { useLabels } from "@/lib/language";
import { api } from "@/lib/workspace-api";
import { successResponse } from "@/lib/http-client";
import { request } from "./machine-network";

const receipt = Type.Object({ id: Type.String() });
const field = "w-full min-w-0 rounded-lg border border-border bg-background p-2 text-sm";
function payload(target: { machine: string; accessId: string }, op: ChatSyncAction) {
	return { action: "history", machine: target.machine, accessId: target.accessId, op };
}

export function SyncChats({
	machine,
	links,
	threads,
}: {
	machine: MachineStatus;
	links: ChatLink[];
	threads: Static<typeof MachineThreadSchema>[];
}) {
	const t = useLabels();
	const cache = useQueryClient();
	const [open, expand] = useState(false);
	const [local, select] = useState("");
	const [offer, pick] = useState("");
	const [requestId, newRequest] = useState(() => crypto.randomUUID());
	const channels = useQuery({
		queryKey: ["transfer-chats"],
		queryFn: api.listChannels,
		enabled: open,
		gcTime: 0,
		refetchInterval: 10000,
	});
	const choices = channels.data?.filter(
		(c) =>
			c.startedBy === "user" &&
			!c.busy &&
			!c.waitingApproval &&
			!c.movedTo &&
			!c.movePending &&
			!links.some((l) => l.channel === c.id),
	);
	const id = choices?.some((c) => c.id === local) ? local : "";
	const existing = links.filter((l) => l.accessId === machine.accessId);
	const offers = threads.filter((c) => c.historyOffer && !c.busy && !c.movedTo && !c.movePending);
	const remote = offers.find((c) => c.historyOffer === offer);
	const create = useMutation({
		mutationFn: (op: ChatSyncAction) =>
			request(receipt, payload({ machine: machine.id, accessId: machine.accessId }, op)),
		onSuccess: (result, op) => {
			select(op.kind === "empty" ? result.id : "");
			if (op.kind === "empty") newRequest(crypto.randomUUID());
			else pick("");
		},
		onSettled: () =>
			Promise.all(
				["transfer-chats", "owner-machines", "machine-chats", "bootstrap"].map((key) =>
					cache.invalidateQueries({ queryKey: [key] }),
				),
			),
		retry: false,
	});
	return (
		<details
			className="min-w-0 rounded-xl border border-border px-3 py-2"
			onToggle={(e) => expand(e.currentTarget.open)}
		>
			<summary className="cursor-pointer font-medium">
				{t("Sync idle chats")}
				{existing.some((link) => link.conflict) && (
					<span className="ms-2 text-xs text-primary">{t("Review versions")}</span>
				)}
			</summary>
			{open && (
				<div className="mt-3 space-y-3 text-sm">
					<p className="text-xs text-muted-foreground">
						{t(
							"Allow the chat and replies on both computers. Only saved message text syncs. Files, tools and running tasks stay here.",
						)}
					</p>
					{existing.map((link) => (
						<LinkedChat key={link.id} link={link} online={machine.online} />
					))}
					<fieldset disabled={create.isPending} className="grid min-w-0 gap-2">
						{channels.error && <p role="alert">{t("Could not load local chats.")}</p>}
						<label>
							{t("Local conversation")}
							<select
								className={field}
								value={id}
								aria-label={t("Local conversation")}
								onChange={(e) => {
									select(e.target.value);
									create.reset();
								}}
							>
								<option value="">{t("Select an idle chat")}</option>
								{choices?.map((c) => (
									<option key={c.id} value={c.id}>
										{c.summary || c.opening || c.name}
									</option>
								))}
							</select>
						</label>
						{offers.length > 0 && (
							<label>
								{t("Offered chats")}
								<select
									className={field}
									value={remote?.historyOffer ?? ""}
									aria-label={t("Offered chats")}
									onChange={(e) => pick(e.target.value)}
								>
									<option value="">{t("Choose a chat to link")}</option>
									{offers.map((c) => (
										<option key={c.id} value={c.historyOffer}>
											{c.title}
										</option>
									))}
								</select>
							</label>
						)}
						<div className="flex flex-wrap gap-2">
							<Button
								variant="outline"
								onClick={() => create.mutate({ kind: "empty", requestId, title: t("Chat copy") })}
							>
								{t("New empty chat")}
							</Button>
							{remote?.historyOffer ? (
								<Button
									disabled={!id}
									onClick={() => create.mutate({ kind: "link", id, remote: remote.id, offer })}
								>
									{t("Link chats")}
								</Button>
							) : (
								<Button disabled={!id} onClick={() => create.mutate({ kind: "offer", id })}>
									{t("Offer chat")}
								</Button>
							)}
						</div>
						{create.error && <p role="alert">{create.error.message}</p>}
					</fieldset>
				</div>
			)}
		</details>
	);
}
export function LinkedChat({ link, online }: { link: ChatLink; online: boolean }) {
	const t = useLabels();
	const cache = useQueryClient();
	const [review, show] = useState(false);
	const id = link.id;
	const change = useMutation({
		mutationFn: (op: ChatSyncAction) => request(successResponse, payload(link, op)),
		onSettled: () =>
			Promise.all(
				["owner-machines", "machine-chats", "chat-versions", "transfer-chats"].map((key) =>
					cache.invalidateQueries({ queryKey: [key] }),
				),
			),
		retry: false,
	});
	return (
		<fieldset disabled={change.isPending} className="min-w-0 space-y-2 border-b border-border pb-3">
			<legend className="break-words font-medium">{link.title}</legend>
			<p role="status" className="text-xs text-muted-foreground">
				{!link.remote
					? t("Accept this chat on {machine}.", { machine: link.machine })
					: link.paused || !online
						? t("Sync paused. Check access and wait for both chats to be idle.")
						: link.conflict
							? t("Both chats changed. Choose which version to continue. Both stay saved.")
							: t("Linked to {machine}", { machine: link.machine })}
			</p>
			<div className="flex flex-wrap gap-2">
				{link.remote && (
					<>
						<Button variant="outline" disabled={!online} onClick={() => change.mutate({ kind: "sync", id })}>
							{t("Sync now")}
						</Button>
						<Button
							variant={link.conflict ? "default" : "outline"}
							aria-expanded={review}
							onClick={() => show(!review)}
						>
							{t("Review versions")}
						</Button>
					</>
				)}
				<Button
					variant="ghost"
					onClick={() => {
						if (
							link.remote &&
							!window.confirm(
								t("Stop syncing? Both chats stay saved. This removes the other versions from this computer."),
							)
						)
							return;
						change.mutate({ kind: "stop", id });
					}}
				>
					{link.remote ? t("Stop syncing") : t("Cancel offer")}
				</Button>
			</div>
			{change.error && <p role="alert">{change.error.message}</p>}
			{review && link.remote && (
				<ChatVersions
					link={link}
					online={online}
					choose={(expected, keep) => change.mutate({ kind: "choose", id, expected, keep })}
				/>
			)}
		</fieldset>
	);
}

function ChatVersions({
	link,
	online,
	choose,
}: {
	link: ChatLink;
	online: boolean;
	choose: (expected: string[], keep: string) => void;
}) {
	const t = useLabels();
	const [earlier, expand] = useState("");
	const id = link.id;
	const versions = useQuery({
		queryKey: ["chat-versions", link.accessId, id, earlier],
		queryFn: () => request(ChatVersionsSchema, payload(link, { kind: "inspect", id, ...(earlier && { earlier }) })),
		placeholderData: keepPreviousData,
		retry: false,
		gcTime: 0,
	});
	if (versions.error) return <p role="alert">{versions.error.message}</p>;
	if (versions.isPending) return <p role="status">{t("Working…")}</p>;
	const expected = versions.data.versions.filter((v) => v.current).map((v) => v.id);
	return (
		<div className="grid min-w-0 gap-3 sm:grid-cols-2">
			{versions.data.versions.map((v) => (
				<section key={v.id} className="min-w-0 space-y-2">
					<h4 id={`version-${v.id}`} className="break-words text-xs font-medium">
						{v.local ? t("This computer") : link.machine} · {new Date(v.at).toLocaleString()}
					</h4>
					{!v.current && (
						<Button
							variant="outline"
							aria-describedby={`version-${v.id}`}
							aria-expanded={earlier === v.id}
							onClick={() => expand(earlier === v.id ? "" : v.id)}
						>
							{t("Earlier version")}
						</Button>
					)}
					{(v.current || earlier === v.id) &&
						(v.turns ? (
							<textarea
								readOnly
								rows={9}
								aria-labelledby={`version-${v.id}`}
								className="w-full resize-y rounded-lg bg-muted/40 p-2 text-sm"
								value={v.turns
									.map((turn) => `${turn.role === "user" ? t("You") : "tome"}\n${turn.content}`)
									.join("\n\n")}
							/>
						) : (
							<p role="status">{t("Working…")}</p>
						))}
					{v.current && expected.length > 1 && (
						<Button
							aria-describedby={`version-${v.id}`}
							disabled={!online || versions.isPlaceholderData}
							onClick={() => choose(expected, v.id)}
						>
							{t("Continue this version")}
						</Button>
					)}
				</section>
			))}
		</div>
	);
}
