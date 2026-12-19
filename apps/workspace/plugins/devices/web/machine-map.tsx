import { MachineListSchema } from "@tome/shared";
import { MachineWork } from "../../execution/web/machine-work";
import { OwnerMachines } from "./owner-machines";
import type { A2aPeerConfig } from "@tome/shared";
import { useQuery } from "@tanstack/react-query";
import { requestData } from "@/lib/http-client";
import { RemoteTask } from "../../a2a/web/remote-task";
import { useLayout } from "../../workspace/web/layout";

export function MachineMap({
	devices,
	peers,
	network,
}: {
	devices: number;
	peers: A2aPeerConfig[];
	network?: boolean;
}) {
	const { disabled } = useLayout();
	const execution = !disabled.includes("execution");
	const targets = useQuery({
		queryKey: ["machines"],
		queryFn: () => requestData(MachineListSchema, "/api/machines"),
		enabled: execution,
	});
	const machines = execution ? (targets.data?.machines ?? []) : [];

	const rows: { key: string; name: string; description: string; ssh?: string; peer?: A2aPeerConfig }[] = [
		...(devices
			? [
					{
						key: "devices",
						name: devices === 1 ? "1 paired device" : `${devices} paired devices`,
						description: "Use this host’s chats and files",
					},
				]
			: []),
		...machines.map((name) => ({
			key: `ssh:${name}`,
			ssh: name,
			name,
			description: targets.data?.workspaces.includes(name)
				? "SSH · Run commands and edit project files"
				: "SSH · Run commands",
		})),
		...peers.map((peer) => ({
			key: `peer:${peer.id}`,
			name: peer.name,
			description:
				"Remote agent · " +
				(!peer.enabled
					? "Disabled"
					: peer.status === "connected"
						? "Runs on its own host"
						: "Check connection in Apps"),
			peer,
		})),
	];
	const unavailable = execution && targets.isError;
	if (!rows.length && !network && !unavailable) return null;
	return (
		<section className="rounded-xl border border-border p-4 text-sm" aria-label="Machine map">
			<div className="mb-3 text-xs font-medium text-muted-foreground">Machine map</div>
			<h2 className="flex items-center gap-2 font-medium">
				<span className="size-2 rounded-full bg-primary" />
				This host
			</h2>
			{network && <OwnerMachines />}
			<ul className="ml-1 border-l border-border pl-5">
				{rows.map((row) => (
					<li
						key={row.key}
						className="relative flex flex-wrap items-center justify-between gap-2 pt-3 before:absolute before:top-7 before:-left-5 before:w-3 before:border-t before:border-border"
					>
						<div className="min-w-0">
							<div className="break-all font-medium">{row.name}</div>
							<p className="text-xs text-muted-foreground">{row.description}</p>
							{row.ssh && targets.data && (
								<MachineWork
									key={targets.data.work[row.ssh]?.revision ?? 0}
									machine={row.ssh}
									rule={targets.data.work[row.ssh]}
								/>
							)}
						</div>
						{row.peer?.enabled && row.peer.status === "connected" && <RemoteTask peer={row.peer} />}
					</li>
				))}
			</ul>
			{unavailable && (
				<p role="alert" className="mt-2 text-xs text-muted-foreground">
					SSH targets unavailable.
				</p>
			)}
		</section>
	);
}
