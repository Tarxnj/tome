import { useLabels } from "@/lib/language";
import { useMachineList } from "../../execution/web/machine-list";
import { AddSshMachine, SshDetails } from "../../execution/web/ssh-setup";
import { MachineWork } from "../../execution/web/machine-work";
import { OwnerMachines } from "./owner-machines";
import type { A2aPeerConfig } from "@tome/shared";
import { RemoteTask } from "../../a2a/web/remote-task";

export function MachineMap({
	devices,
	peers,
	network,
}: {
	devices: number;
	peers: A2aPeerConfig[];
	network?: boolean;
}) {
	const t = useLabels();

	const targets = useMachineList();
	const machines = targets.data?.machines ?? [];

	const rows: { key: string; name: string; description: string; ssh?: string; peer?: A2aPeerConfig }[] = [
		...(devices
			? [
					{
						key: "devices",
						name: devices === 1 ? t("1 paired device") : t("{count} paired devices", { count: devices }),
						description: t("Use this host’s chats and files"),
					},
				]
			: []),
		...machines.map((name) => ({
			key: `ssh:${name}`,
			ssh: name,
			name,
			description: targets.data?.workspaces.includes(name)
				? t("SSH · Run commands and edit project files")
				: t("SSH · Run commands"),
		})),
		...peers.map((peer) => ({
			key: `peer:${peer.id}`,
			name: peer.name,
			description:
				t("Remote agent ·") +
				" " +
				(!peer.enabled
					? t("Disabled")
					: peer.status === "connected"
						? t("Runs on its own host")
						: t("Check connection in Apps")),
			peer,
		})),
	];
	const unavailable = targets.isError;
	if (!rows.length && !network && !unavailable && !targets.data?.connections) return null;
	return (
		<section className="rounded-xl border border-border p-4 text-sm" aria-label={t("Machine map")}>
			<div className="mb-3 flex flex-wrap items-center justify-between gap-3">
				<span className="text-xs font-medium text-muted-foreground">{t("Machine map")}</span>
				{targets.data?.connections && <AddSshMachine />}
			</div>
			<h2 className="flex items-center gap-2 font-medium">
				<span className="size-2 rounded-full bg-primary" />
				{t("This host")}
			</h2>
			{network && <OwnerMachines />}
			<ul className="ms-1 border-s border-border ps-5">
				{rows.map((row) => (
					<li
						key={row.key}
						className="relative flex flex-wrap items-center justify-between gap-2 pt-3 before:absolute before:top-7 before:-start-5 before:w-3 before:border-t before:border-border"
					>
						<div className="min-w-0">
							<div className="break-all font-medium">{row.name}</div>
							<p className="text-xs text-muted-foreground">{row.description}</p>
							{row.ssh &&
								targets.data?.connections
									?.filter((target) => target.machine === row.ssh)
									.map((target) => <SshDetails key={target.id} target={target} />)}
							{row.ssh && targets.data && (
								<MachineWork
									key={targets.data.work[row.ssh]?.revision ?? 0}
									machine={row.ssh}
									workspace={targets.data.workspaces.includes(row.ssh)}
									rule={targets.data.work[row.ssh]}
									members={targets.data.members}
								/>
							)}
						</div>
						{row.peer?.enabled && row.peer.status === "connected" && <RemoteTask peer={row.peer} />}
					</li>
				))}
			</ul>
			{unavailable && (
				<p role="alert" className="mt-2 text-xs text-muted-foreground">
					{t("SSH targets unavailable.")}
				</p>
			)}
		</section>
	);
}
