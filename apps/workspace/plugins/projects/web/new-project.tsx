import { MachineListSchema, AgentSchema } from "@tome/shared";
import { FolderInput } from "../../workspace/web/folder-input";
import { useLayout } from "../../workspace/web/layout";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { Agent } from "@tome/shared";
import { useState } from "react";
import { Button, Input, Modal } from "@/components/ui/primitives";
import { requestData } from "@/lib/http-client";
import { isPairedDevice } from "@/lib/session-token";

export function NewProject({
	agents,
	defaultAgentId,
	onCreate,
	onClose,
}: {
	agents: Agent[];
	defaultAgentId: string;
	onCreate: (project: Agent) => void;
	onClose: () => void;
}) {
	const active = agents.filter((agent) => !agent.paused && !agent.hidden);

	const [name, setName] = useState<string | null>(null);
	const [folder, setFolder] = useState("");
	const [machine, choose] = useState("");
	const [error, show] = useState("");
	const [saving, setSaving] = useState(false);
	const cache = useQueryClient();
	const { disabled } = useLayout();
	const targets = useQuery({
		queryKey: ["machines"],
		queryFn: () => requestData(MachineListSchema, "/api/machines"),
		enabled: !isPairedDevice() && !disabled.includes("execution"),
	});
	const base = active.find((a) => a.id === defaultAgentId) ?? active[0];
	if (!base) return null;
	const suggestedName = machine ? "" : (folder.trim().split(/[\\/]/).filter(Boolean).at(-1)?.slice(0, 80) ?? "");
	return (
		<Modal
			title="New project"
			open
			onOpenChange={(open) => {
				if (!open && !saving) onClose();
			}}
			description="Chats in this project share a working folder."
		>
			<form
				className="space-y-4"
				onSubmit={async (e) => {
					e.preventDefault();
					if (saving) return;
					setSaving(true);
					show("");
					const data = new FormData(e.currentTarget);
					try {
						const agent = await requestData(AgentSchema, "/api/projects", {
							method: "POST",
							body: JSON.stringify({
								name: data.get("name"),
								base: data.get("base"),
								profileId: defaultAgentId,
								inherit: data.has("inherit"),
								...(machine ? { machine } : { directory: data.get("folder") }),
							}),
						});
						await cache.invalidateQueries({ queryKey: ["bootstrap"] });
						onClose();
						onCreate(agent);
					} catch (e) {
						show(e instanceof Error ? e.message : "Could not create the project.");
					} finally {
						setSaving(false);
					}
				}}
			>
				{!!targets.data?.machines.length && (
					<label className="block text-sm">
						Machine
						<select
							className="mt-1 block w-full rounded-lg border border-border bg-background p-2"
							value={machine}
							onChange={(e) => choose(e.target.value)}
						>
							<option value="">This computer</option>
							{targets.data.machines.map((id) => (
								<option key={id}>{id}</option>
							))}
						</select>
					</label>
				)}
				{!machine ? (
					<div className="space-y-1.5">
						<label className="block text-sm" htmlFor="project-folder">
							Project folder
						</label>
						<FolderInput
							id="project-folder"
							value={folder}
							onChange={setFolder}
							name="folder"
							required
							placeholder="Full path on the host"
						/>
					</div>
				) : (
					<p className="text-sm">
						{targets.data?.workspaces?.includes(machine)
							? "File tools and shell commands run together in the configured remote folder."
							: "Commands run in the remote account. File tools and local terminals stay off."}
					</p>
				)}
				{machine && base.id === defaultAgentId && !base.enabledTools.includes("remote_command") && (
					<p className="text-sm text-muted-foreground">
						Enable Remote command for {base.name} to run commands on {machine}.
					</p>
				)}
				<label className="block text-sm" htmlFor="project-name">
					Project name
					<Input
						id="project-name"
						name="name"
						required
						maxLength={80}
						value={name ?? suggestedName}
						onChange={(e) => setName(e.target.value)}
					/>
				</label>

				<details className="text-sm" open={base.id !== defaultAgentId}>
					<summary className="cursor-pointer text-muted-foreground hover:text-foreground">Advanced</summary>
					<div className="mt-3 space-y-3">
						{active.length > 1 ? (
							<label className="block text-sm">
								Use settings from
								<select
									defaultValue={base.id}
									name="base"
									className="mt-1 block w-full rounded-lg border border-border bg-background p-2"
								>
									{active.map((b) => (
										<option key={b.id} value={b.id}>
											{b.name}
										</option>
									))}
								</select>
							</label>
						) : (
							<input type="hidden" name="base" value={base.id} />
						)}
						<label className="flex items-start gap-2 text-sm">
							<input className="mt-1" type="checkbox" name="inherit" defaultChecked />
							<span>Follow model and tool restrictions. Inherit instructions from a project only.</span>
						</label>
						<p className="text-xs text-muted-foreground">
							Turn this off to start with a copy of the current settings. App connections are managed separately.
						</p>
					</div>
				</details>
				{error && (
					<p className="text-sm text-destructive" role="alert">
						{error}
					</p>
				)}
				<Button type="submit" disabled={saving}>
					{saving ? "Creating…" : "Create project"}
				</Button>
			</form>
		</Modal>
	);
}
