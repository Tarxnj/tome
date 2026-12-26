import { useLabels } from "@/lib/language";
import { useMachineList } from "../../execution/web/machine-list";
import { DeviceSettingsSchema } from "@tome/shared";
import type { Navigate } from "../../../web/src/lib/workspace-routes";
import type { Agent, ChannelSummary } from "@tome/shared";
import { useIsMutating, useQuery } from "@tanstack/react-query";
import { ComputerIcon, ArrowDown01Icon, SmartPhone01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useState } from "react";
import { Button, Modal } from "@/components/ui/primitives";
import { requestData } from "@/lib/http-client";
import { isPairedDevice } from "@/lib/session-token";
import { workLocationLabel } from "@/lib/display-format";
import { useLayout } from "../../workspace/web/layout";
import { useOwnerMachines } from "./machine-network";
import { MoveThread } from "./move-thread";
import { DeviceWorkAccess, useDeviceWork } from "./device-work";

export function WorkLocation({
	agent,
	chat,
	navigate,
	compact,
}: {
	agent?: Agent;
	chat?: ChannelSummary;
	navigate: Navigate;
	compact?: boolean;
}) {
	const t = useLabels();

	const [open, show] = useState(false);
	const paired = isPairedDevice();
	const machine = agent?.projectMachine;
	const label = workLocationLabel(t, paired, machine);
	const { disabled } = useLayout();
	const local =
		!paired &&
		!machine &&
		!disabled.includes("modules") &&
		chat?.startedBy === "user" &&
		!chat.parentChannelId &&
		!chat.movedTo &&
		!agent?.paused &&
		!agent?.hidden;
	const access = useDeviceWork(local ? chat.id : undefined);
	const title = access.data?.granted ? t("Work on this device is allowed") : label;
	return (
		<>
			<button
				type="button"
				aria-label={`${t("Work location")}, ${label}`}
				aria-haspopup="dialog"
				title={title}
				aria-description={access.data?.granted ? title : undefined}
				className="inline-flex h-9 min-w-0 max-w-full cursor-pointer items-center gap-1.5 rounded-lg px-2 text-[13px] max-[380px]:gap-1 max-[380px]:px-1 max-[380px]:text-xs text-muted-foreground hover:bg-accent hover:text-foreground"
				onClick={() => show(true)}
			>
				<span className="relative shrink-0">
					<HugeiconsIcon icon={ComputerIcon} size={15} />
					{access.data?.granted && (
						<span
							aria-hidden="true"
							className="absolute -right-0.5 -bottom-0.5 size-1.5 rounded-full bg-success ring-1 ring-background"
						/>
					)}
				</span>
				<span className={compact && !machine && !paired ? "truncate max-sm:sr-only" : "truncate"} title={title}>
					{label}
				</span>
				<HugeiconsIcon
					className={compact && !machine && !paired ? "shrink-0 max-sm:hidden" : "shrink-0"}
					icon={ArrowDown01Icon}
					size={13}
				/>
			</button>
			<Modal title={t("Work location")} open={open} onOpenChange={show} maxWidth="max-w-md">
				{open && (
					<LocationDetails
						{...(agent !== undefined && { agent })}
						{...(chat !== undefined && { chat })}
						label={label}
						paired={paired}
						{...(local && { access })}
						close={() => show(false)}
						navigate={navigate}
					/>
				)}
			</Modal>
		</>
	);
}

function LocationDetails({
	agent,
	chat,
	label,
	paired,
	access,
	close,
	navigate,
}: {
	agent?: Agent;
	chat?: ChannelSummary;
	label: string;
	paired: boolean;
	access?: ReturnType<typeof useDeviceWork>;
	close: () => void;
	navigate: Navigate;
}) {
	const t = useLabels();

	const { disabled } = useLayout();
	const machine = agent?.projectMachine;
	const devices = useQuery({
		queryKey: ["devices"],
		queryFn: () => requestData(DeviceSettingsSchema, "/api/devices"),
		enabled: !paired,
		retry: false,
	});
	const ssh = useMachineList(!paired && !!machine);
	const busy = chat?.busy || chat?.waitingApproval;
	const eligible =
		!paired && !machine && chat?.startedBy === "user" && !chat.movedTo && devices.data?.tunnel?.machines;
	return (
		<div className="space-y-4 text-sm">
			<div className="space-y-1">
				<p className="font-medium break-all">
					{label}
					{agent?.kind === "project" && ` · ${agent.name}`}
				</p>
				{machine ? (
					<p className="text-muted-foreground break-words">
						{disabled.includes("execution")
							? t("Remote commands are disabled.")
							: paired
								? t("The paired computer keeps your chat and connects to the remote project over SSH.")
								: ssh.isError
									? t("Could not check the SSH configuration.")
									: !ssh.data
										? t("Checking SSH configuration…")
										: !ssh.data.machines.includes(machine)
											? t(
													"{name} is not configured on this host. Check the SSH settings before starting work.",
													{ name: machine },
												)
											: ssh.data.workspaces.includes(machine)
												? t(
														"Project files and commands use the remote folder. Your conversation stays on this computer.",
													)
												: t("Commands run over SSH. This machine has no configured folder for file tools.")}
					</p>
				) : (
					<>
						<p className="text-muted-foreground">
							{paired
								? t(
										"Your paired computer runs tome and keeps the chat and its files. Keep it awake and online.",
									)
								: t("This computer runs tome and keeps the chat and its files.")}
						</p>
						{agent?.workspaceDir && (
							<p className="break-all font-mono text-xs text-muted-foreground">{agent.workspaceDir}</p>
						)}
					</>
				)}
			</div>
			{chat && access && <DeviceWorkAccess channel={chat.id} access={access} busy={!!busy} />}
			{eligible &&
				(busy ? (
					<p>{t("Finish the current work and any pending decisions before moving this chat.")}</p>
				) : (
					<TransferChat id={chat.id} close={close} />
				))}
			<Button variant="outline" size="sm" onClick={() => navigate("/settings/devices")}>
				<HugeiconsIcon icon={SmartPhone01Icon} size={15} />
				{paired ? t("Device settings") : t("Phone & devices")}
			</Button>
		</div>
	);
}

function TransferChat({ id, close }: { id: string; close: () => void }) {
	const t = useLabels();

	const directory = useOwnerMachines();
	const moving = useIsMutating({ mutationKey: ["move-thread", id] }) > 0;
	const [destination, select] = useState("");
	if (directory.isError) return <p role="alert">{t("Could not check linked computers. Reconnect in Devices.")}</p>;
	if (directory.data?.pending.some((p) => p.id === id))
		return <p role="status">{t("Open Devices to resume this transfer.")}</p>;
	const targets = directory.data?.machines.filter((m) => m.online && m.imports);
	if (!targets?.length) return null;
	const selected = targets.find((m) => m.id === destination);
	return (
		<div className="border-t border-border pt-3">
			<label>
				{t("Move this Git chat to")}
				<select
					className="mt-1.5 w-full rounded-lg border border-border bg-background p-2"
					value={selected?.id ?? ""}
					onChange={(event) => select(event.target.value)}
					disabled={moving}
				>
					<option value="">{t("Choose a linked computer")}</option>
					{targets.map((m) => (
						<option key={m.id} value={m.id}>
							{m.id}
						</option>
					))}
				</select>
			</label>
			{selected && <MoveThread key={selected.accessId} destination={selected} channel={id} opened={close} />}
		</div>
	);
}
