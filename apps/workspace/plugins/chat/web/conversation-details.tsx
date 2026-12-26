import { useLabels } from "@/lib/language";
import { isPairedDevice } from "@/lib/session-token";
import { useLayout } from "../../workspace/web/layout";
import { Usage } from "./usage";
import { RecordedInstructions } from "./recorded-instructions";
import type { ChannelDetail } from "@tome/shared";
import {
	Settings01Icon,
	Calendar03Icon,
	Plug01Icon,
	MoreHorizontalIcon,
	UserGroupIcon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { lazy, Suspense, useState } from "react";
import { Button, Modal } from "@/components/ui/primitives";

const TraceViewer = lazy(async () => ({
	default: (await import("../../workspace/web/diagnostics-settings")).TraceViewer,
}));

export function ConversationDetails({
	triggerRef,
	detail,
	openSettings,
	openAgents,
	openContext,
	openSchedule,
}: {
	triggerRef?: React.Ref<HTMLButtonElement>;
	detail: ChannelDetail;
	openSettings: () => void;
	openAgents?: () => void;
	openSchedule?: () => void;
	openContext?: () => void;
}) {
	const t = useLabels();

	const [open, setOpen] = useState(false);
	const { disabled } = useLayout();
	const { agent } = detail;
	return (
		<>
			<Button
				ref={triggerRef}
				aria-label={t("Conversation details")}
				title={t("Conversation details")}
				aria-haspopup="dialog"
				size="icon"
				variant="ghost"
				onClick={() => setOpen(true)}
			>
				<HugeiconsIcon icon={MoreHorizontalIcon} size={19} />
			</Button>
			<Modal open={open} onOpenChange={setOpen} title={t("Conversation details")} description={agent.name}>
				<div className="mb-4 flex flex-wrap gap-2">
					{[
						{ label: t("Chat settings"), icon: Settings01Icon, run: openSettings },
						{ label: t("Add from an app"), icon: Plug01Icon, run: openContext, dialog: true },
						{ label: t("Scheduled work"), icon: Calendar03Icon, run: openSchedule, dialog: true },
						{ label: t("Show subagents"), icon: UserGroupIcon, run: openAgents },
					].map(
						({ label, icon, run, dialog }) =>
							run && (
								<Button
									key={label}
									size="sm"
									variant="secondary"
									aria-haspopup={dialog ? "dialog" : undefined}
									onClick={() => {
										setOpen(false);
										run();
									}}
								>
									<HugeiconsIcon icon={icon} size={15} /> {label}
								</Button>
							),
					)}
				</div>
				<Usage {...detail} />
				<RecordedInstructions channelId={detail.channel.id} />
				{!isPairedDevice() && !disabled.includes("workspace") && (
					<ConversationTimings key={detail.channel.id} channelId={detail.channel.id} />
				)}
			</Modal>
		</>
	);
}

function ConversationTimings({ channelId }: { channelId: string }) {
	const t = useLabels();

	const [open, setOpen] = useState(false);
	return (
		<details
			className="mt-2 space-y-3 rounded-xl bg-secondary/60 px-4 py-3 text-sm"
			onToggle={(event) => setOpen(event.currentTarget.open)}
		>
			<summary className="cursor-pointer font-medium">
				<span>{t("Run timings")}</span>
				<span className="float-right text-xs font-normal text-muted-foreground">{t("Local")}</span>
			</summary>
			{open && (
				<Suspense fallback={<p role="status">{t("Loading timings…")}</p>}>
					<TraceViewer channelId={channelId} />
				</Suspense>
			)}
		</details>
	);
}
