import { useLabels } from "@/lib/language";
import { useMachineList } from "../../execution/web/machine-list";
import { AgentSchema, type Agent } from "@tome/shared";
import { FolderInput } from "../../workspace/web/folder-input";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Button, Input, Modal } from "@/components/ui/primitives";
import { requestData } from "@/lib/http-client";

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
	const t = useLabels();

	const active = agents.filter((agent) => !agent.paused && !agent.hidden);

	const [name, setName] = useState<string | null>(null);
	const [folder, setFolder] = useState("");
	const [machine, choose] = useState("");
	const [error, show] = useState("");
	const [saving, setSaving] = useState(false);
	const cache = useQueryClient();
	const targets = useMachineList();
	const base = active.find((a) => a.id === defaultAgentId) ?? active[0];
	if (!base) return null;
	const rule = targets.data?.work[machine];
	const folderName = folder.trim().split(/[\\/]/).filter(Boolean).at(-1) ?? "";
	const suggestedName = machine ? "" : folderName.slice(0, 80).replace(/\p{Surrogate}$/u, "");
	return (
		<Modal
			title={t("New project")}
			open
			onOpenChange={(open) => {
				if (!open && !saving) onClose();
			}}
			description={t("Chats in this project share a working folder.")}
		>
			<form
				onChange={() => show("")}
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
						show(e instanceof Error ? e.message : t("Could not create the project."));
					} finally {
						setSaving(false);
					}
				}}
			>
				<fieldset className="min-w-0 space-y-4" disabled={saving}>
					{!!targets.data?.machines.length && (
						<label className="block text-sm">
							{t("Machine")}
							<select
								className="mt-1 block w-full rounded-lg border border-border bg-background p-2"
								value={machine}
								onChange={(e) => choose(e.target.value)}
							>
								<option value="">{t("This computer")}</option>
								{targets.data.machines.map((id) => (
									<option key={id}>{id}</option>
								))}
							</select>
						</label>
					)}
					{!machine ? (
						<div className="space-y-1.5">
							<label className="block text-sm" htmlFor="project-folder">
								{t("Project folder")}
							</label>
							<FolderInput
								id="project-folder"
								value={folder}
								onChange={setFolder}
								name="folder"
								required
								placeholder={t("Full path on the host")}
							/>
						</div>
					) : (
						<p className="text-sm">
							{targets.data?.workspaces?.includes(machine)
								? t("File tools and shell commands run together in the configured remote folder.")
								: t("Commands run in the remote account. File tools and local terminals stay off.")}
						</p>
					)}
					{machine && rule && (rule.agents !== "all" || rule.projects) && (
						<p className="text-sm text-muted-foreground">
							{t(
								"After creating the project, check Agent access for this machine in Settings → Devices before starting a chat.",
							)}
						</p>
					)}
					{machine && base.id === defaultAgentId && !base.enabledTools.includes("remote_command") && (
						<p className="text-sm text-muted-foreground">
							{t("Enable Remote command for {name} to run commands on {machine}.", { name: base.name, machine })}
						</p>
					)}
					<label className="block text-sm" htmlFor="project-name">
						{t("Project name")}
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
						<summary className="cursor-pointer text-muted-foreground hover:text-foreground">
							{t("Advanced")}
						</summary>
						<div className="mt-3 space-y-3">
							{active.length > 1 ? (
								<label className="block text-sm">
									{t("Use settings from")}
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
								<span>
									{t("Follow model and tool restrictions. Inherit instructions from a project only.")}
								</span>
							</label>
							<p className="text-xs text-muted-foreground">
								{t(
									"Turn this off to start with a copy of the current settings. App connections are managed separately.",
								)}
							</p>
						</div>
					</details>
					{error && (
						<p className="text-sm text-destructive" role="alert">
							{error}
						</p>
					)}
					<Button type="submit">{saving ? t("Creating…") : t("Create project")}</Button>
				</fieldset>
			</form>
		</Modal>
	);
}
