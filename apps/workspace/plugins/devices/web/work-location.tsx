import { DeviceSettingsSchema, MachineListSchema } from "@tome/shared";
import type { Navigate } from "../../../web/src/lib/workspace-routes";
import type { Agent, ChannelSummary } from "@tome/shared";
import { useIsMutating, useQuery } from "@tanstack/react-query";
import { ComputerIcon, ArrowDown01Icon, SmartPhone01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useState } from "react";
import { Button, Modal } from "@/components/ui/primitives";
import { requestData } from "@/lib/http-client";
import { isPairedDevice } from "@/lib/session-token";
import { useLayout } from "../../workspace/web/layout";
import { useOwnerMachines } from "./machine-network";
import { MoveThread } from "./move-thread";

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
	const [open, show] = useState(false);
	const paired = isPairedDevice();
	const machine = agent?.projectMachine;
	const label = machine ? `SSH · ${machine}` : paired ? "Paired host" : "This computer";
	return (
		<>
			<button
				type="button"
				aria-label={`Work location, ${label}`}
				aria-haspopup="dialog"
				title={label}
				className="inline-flex h-9 min-w-0 max-w-full cursor-pointer items-center gap-1.5 rounded-lg px-2 text-[13px] max-[380px]:gap-1 max-[380px]:px-1 max-[380px]:text-xs text-muted-foreground hover:bg-accent hover:text-foreground"
				onClick={() => show(true)}
			>
				<HugeiconsIcon className="shrink-0" icon={ComputerIcon} size={15} />
				<span className={compact && !machine && !paired ? "truncate max-sm:sr-only" : "truncate"} title={label}>
					{label}
				</span>
				<HugeiconsIcon
					className={compact && !machine && !paired ? "shrink-0 max-sm:hidden" : "shrink-0"}
					icon={ArrowDown01Icon}
					size={13}
				/>
			</button>
			<Modal title="Work location" open={open} onOpenChange={show} maxWidth="max-w-md">
				{open && (
					<LocationDetails
						{...(agent !== undefined && { agent })}
						{...(chat !== undefined && { chat })}
						label={label}
						paired={paired}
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
	close,
	navigate,
}: {
	agent?: Agent;
	chat?: ChannelSummary;
	label: string;
	paired: boolean;
	close: () => void;
	navigate: Navigate;
}) {
	const { disabled } = useLayout();
	const machine = agent?.projectMachine;
	const devices = useQuery({
		queryKey: ["devices"],
		queryFn: () => requestData(DeviceSettingsSchema, "/api/devices"),
		enabled: !paired,
		retry: false,
	});
	const ssh = useQuery({
		queryKey: ["machines"],
		queryFn: () => requestData(MachineListSchema, "/api/machines"),
		enabled: !paired && !!machine && !disabled.includes("execution"),
		retry: false,
	});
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
							? "Remote commands are disabled."
							: paired
								? "The paired computer keeps your chat and connects to the remote project over SSH."
								: ssh.isError
									? "Could not check the SSH configuration."
									: !ssh.data
										? "Checking SSH configuration…"
										: !ssh.data.machines.includes(machine)
											? machine +
												" is not configured on this host. Check the SSH settings before starting work."
											: ssh.data.workspaces.includes(machine)
												? "Project files and commands use the remote folder. Your conversation stays on this computer."
												: "Commands run over SSH. This machine has no configured folder for file tools."}
					</p>
				) : (
					<>
						<p className="text-muted-foreground">
							{paired
								? "Your paired computer runs tome and keeps the chat and its files. Keep it awake and online."
								: "This computer runs tome and keeps the chat and its files."}
						</p>
						{agent?.workspaceDir && (
							<p className="break-all font-mono text-xs text-muted-foreground">{agent.workspaceDir}</p>
						)}
					</>
				)}
			</div>
			{eligible &&
				(busy ? (
					<p>Finish the current work and any pending decisions before moving this chat.</p>
				) : (
					<TransferChat id={chat.id} close={close} />
				))}
			<Button variant="outline" size="sm" onClick={() => navigate("/settings/devices")}>
				<HugeiconsIcon icon={SmartPhone01Icon} size={15} />
				{paired ? "Device settings" : "Phone & devices"}
			</Button>
		</div>
	);
}

function TransferChat({ id, close }: { id: string; close: () => void }) {
	const directory = useOwnerMachines();
	const moving = useIsMutating({ mutationKey: ["move-thread", id] }) > 0;
	const [destination, select] = useState("");
	if (directory.isError) return <p role="alert">Could not check linked computers. Reconnect in Devices.</p>;
	const targets = directory.data?.machines.filter((m) => m.online && m.imports);
	if (!targets?.length) return null;
	const selected = targets.find((m) => m.id === destination);
	return (
		<div className="border-t border-border pt-3">
			<label>
				Move this Git chat to
				<select
					className="mt-1.5 w-full rounded-lg border border-border bg-background p-2"
					value={selected?.id ?? ""}
					onChange={(event) => select(event.target.value)}
					disabled={moving}
				>
					<option value="">Choose a linked computer</option>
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
