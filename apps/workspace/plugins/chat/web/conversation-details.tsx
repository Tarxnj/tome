import type { ChannelDetail } from "@tome/shared";
import { Calendar03Icon, MoreHorizontalIcon, UserGroupIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { lazy, Suspense, useState } from "react";
import { Button, Modal } from "@/components/ui/primitives";

const Usage = lazy(async () => ({ default: (await import("./usage")).Usage }));

export function ConversationDetails({
	triggerRef,
	detail,
	openAgents,
	openSchedule,
}: {
	triggerRef?: React.Ref<HTMLButtonElement>;
	detail: ChannelDetail;
	openAgents?: () => void;
	openSchedule?: () => void;
}) {
	const [open, setOpen] = useState(false);
	const { agent, channel } = detail;
	return (
		<>
			<Button
				ref={triggerRef}
				aria-label="Conversation details"
				title="Conversation details"
				aria-haspopup="dialog"
				size="icon"
				variant="ghost"
				onClick={() => setOpen(true)}
			>
				<HugeiconsIcon icon={MoreHorizontalIcon} size={19} />
			</Button>
			<Modal open={open} onOpenChange={setOpen} title="Conversation details" description={agent.name}>
				{(openAgents || openSchedule) && (
					<div className="mb-4 flex flex-wrap gap-2">
						{openSchedule && (
							<Button
								size="sm"
								variant="secondary"
								aria-haspopup="dialog"
								onClick={() => {
									setOpen(false);
									openSchedule();
								}}
							>
								<HugeiconsIcon icon={Calendar03Icon} size={15} />
								Scheduled work
							</Button>
						)}
						{openAgents && (
							<Button
								size="sm"
								variant="secondary"
								onClick={() => {
									setOpen(false);
									openAgents();
								}}
							>
								<HugeiconsIcon icon={UserGroupIcon} size={15} />
								Show subagents
							</Button>
						)}
					</div>
				)}
				<section aria-label="Conversation settings" className="mb-4 text-sm">
					<h3 className="mb-1 font-medium">Conversation settings</h3>
					<dl className="grid grid-cols-[auto_1fr] gap-x-5 gap-y-1 text-xs text-muted-foreground">
						<dt>Model</dt>
						<dd>
							{channel.modelId
								? `This chat · ${channel.modelId}`
								: agent.modelId
									? `${agent.name} · ${agent.modelId}`
									: "Global default"}
						</dd>
						<dt>Reasoning</dt>
						<dd>
							{channel.thinkingLevel
								? `This chat · ${channel.thinkingLevel}`
								: agent.thinkingLevel
									? `${agent.name} · ${agent.thinkingLevel}`
									: "Global default"}
						</dd>
						<dt>Approvals</dt>
						<dd>
							{channel.approvalMode ? "This chat" : agent.name} ·{" "}
							{!channel.approvalMode && agent.toolPolicy === "ask_destructive"
								? "Workspace setting"
								: (channel.approvalMode ?? agent.toolPolicy).replaceAll("_", " ")}
						</dd>
						<dt>Instructions</dt>
						<dd>{agent.defaults?.instructions ? `Inherited by ${agent.name}` : agent.name}</dd>
					</dl>
				</section>
				<Suspense
					fallback={
						<span role="status" className="text-sm text-muted-foreground">
							Loading usage…
						</span>
					}
				>
					<Usage {...detail} />
				</Suspense>
			</Modal>
		</>
	);
}
