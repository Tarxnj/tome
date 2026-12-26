import { useLabels } from "@/lib/language";
import { lazy, Suspense, useState } from "react";
import type { ChannelSummary } from "@tome/shared";
import { chatTitle } from "@/lib/display-format";
import { isPairedDevice } from "@/lib/session-token";
import { Button, Input, Modal } from "@/components/ui/primitives";
import { useWorkspaceScope } from "../../agents/web/workspace-scope";

export const Schedule = lazy(async () => ({ default: (await import("./schedule")).Schedule }));

function canReviewSchedule(channel: ChannelSummary) {
	return channel.startedBy === "user";
}

export function canSchedule(channel: ChannelSummary) {
	return canReviewSchedule(channel) && !channel.movedTo;
}

export function schedulingAvailable(disabled: readonly string[]) {
	return !disabled.includes("inbox") && !isPairedDevice();
}

export function Automations({ close, newChat }: { close: () => void; newChat: () => void }) {
	const t = useLabels();

	const { chats } = useWorkspaceScope();
	const [selected, select] = useState<string>();
	const [filter, setFilter] = useState("");
	const available = chats.filter(canReviewSchedule);
	const channel = available.find((chat) => chat.id === selected);
	if (channel)
		return (
			<Suspense fallback={null}>
				<Schedule
					key={channel.id}
					channelId={channel.id}
					title={chatTitle(channel, t("Untitled chat"))}
					cancelOnly={!canSchedule(channel)}
					close={close}
				/>
			</Suspense>
		);
	const canCreate = available.some(canSchedule);
	const term = filter.trim().toLowerCase();
	const matches = available.filter(
		(chat) =>
			chatTitle(chat, t("Untitled chat")).toLowerCase().includes(term) ||
			chat.agentName.toLowerCase().includes(term),
	);
	return (
		<Modal
			open
			title={t("Automations")}
			onOpenChange={(open) => {
				if (!open) close();
			}}
			description={
				canCreate
					? t("Choose a chat to schedule a task or review upcoming work.")
					: available.length
						? t("Choose a chat to review or cancel queued tasks. Start a new chat to schedule work.")
						: t("Start a chat to schedule a task with its tools and permissions.")
			}
		>
			{available.length > 0 && (
				<>
					<Input
						type="search"
						aria-label={t("Find a chat")}
						placeholder={t("Search chats or projects")}
						value={filter}
						onChange={(event) => setFilter(event.target.value)}
					/>
					<div className="mt-2 max-h-[45dvh] overflow-y-auto">
						{matches.map((chat) => (
							<button
								key={chat.id}
								type="button"
								onClick={() => select(chat.id)}
								className="flex w-full cursor-pointer items-center justify-between gap-3 rounded-lg px-3 py-2.5 text-left text-sm hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
							>
								<span className="min-w-0">
									<span className="block truncate">{chatTitle(chat, t("Untitled chat"))}</span>
									{chat.movedTo && (
										<span className="block truncate text-xs text-muted-foreground">
											{chat.movePending
												? t("Waiting for confirmation from {host}", { host: chat.movedTo })
												: t("Moved to {host}", { host: chat.movedTo })}
										</span>
									)}
								</span>
								<span className="max-w-[40%] truncate text-xs text-muted-foreground">{chat.agentName}</span>
							</button>
						))}
						{!matches.length && (
							<p role="status" className="px-3 py-5 text-sm text-muted-foreground">
								{t("No matching chats")}
							</p>
						)}
					</div>
				</>
			)}
			{!canCreate && (
				<Button
					className={available.length ? "mt-3" : ""}
					onClick={() => {
						close();
						newChat();
					}}
				>
					{t("New chat")}
				</Button>
			)}
		</Modal>
	);
}
