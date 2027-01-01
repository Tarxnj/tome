import { useLabels } from "@/lib/language";
import { ProjectRules } from "../../projects/web/project-access";
import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
	defaultMachineAccess,
	hasMemberRules,
	type AgentWork,
	type BootstrapData,
	type MachineList,
	type MachineAccess,
} from "@tome/shared";
import { Button } from "@/components/ui/primitives";
import { requestJson } from "@/lib/http-client";

function MemberLimits({
	members,
	selected,
	onChange,
}: {
	members: NonNullable<MachineList["members"]>;
	selected: string[] | undefined;
	onChange: (next: string[] | undefined) => void;
}) {
	const t = useLabels();
	const choices = new Map(members.map(({ id, name }) => [id, name]));
	for (const id of selected ?? []) if (!choices.has(id)) choices.set(id, t("No longer connected"));
	return (
		<>
			<label className="flex min-h-7 items-center gap-2 max-md:min-h-11 max-md:text-sm">
				<input
					type="checkbox"
					checked={!!selected}
					onChange={(event) => onChange(event.target.checked ? [] : undefined)}
				/>
				{t("Limit by person or device")}
			</label>
			{selected && (
				<div className="ps-4">
					<p className="mb-1 max-w-sm text-xs text-muted-foreground">
						{t(
							"Only this computer and your selections can use this action. Project and administrator rules still apply.",
						)}
					</p>
					{(["owner", "device"] as const).map((kind) => {
						const entries = [...choices].filter(([id]) => id.startsWith(`${kind}:`));
						return (
							entries.length > 0 && (
								<fieldset key={kind} className="mb-1 min-w-0">
									<legend className="font-medium">
										{kind === "owner" ? t("Workspace owners") : t("Paired devices")}
									</legend>
									{entries.map(([id, name]) => (
										<label
											key={id}
											className="flex min-h-7 items-center gap-2 max-md:min-h-11 max-md:text-sm"
										>
											<input
												type="checkbox"
												checked={selected.includes(id)}
												onChange={(event) =>
													onChange(
														event.target.checked
															? [...selected, id]
															: selected.filter((item) => item !== id),
													)
												}
											/>
											<bdi className="break-all">{name}</bdi>
											{entries.some(([other, label]) => id !== other && name === label) && (
												<code className="text-muted-foreground">{id.slice(-6)}</code>
											)}
										</label>
									))}
								</fieldset>
							)
						);
					})}
				</div>
			)}
		</>
	);
}

export function MachineWork({
	machine,
	workspace,
	members,
	rule,
}: {
	machine: string;
	workspace: boolean;
	members: MachineList["members"];
	rule: MachineList["work"][string] | undefined;
}) {
	const t = useLabels();

	const cache = useQueryClient();
	const [selected, setSelected] = useState<AgentWork>(rule?.agents ?? "all");
	const [projects, setProjects] = useState(rule?.projects);
	const [access, setAccess] = useState<MachineAccess>(rule?.access ?? defaultMachineAccess);
	const changed = access !== (rule?.access ?? defaultMachineAccess);
	const permissions = {
		read: t("Browse files"),
		upload: t("Upload"),
		write: t("Edit files"),
		terminal: t("Terminal"),
	};
	const agents = cache
		.getQueryData<BootstrapData>(["bootstrap"])
		?.agents.filter((agent) => !agent.hidden && (agent.kind === "profile" || agent.projectMachine === machine));
	const save = useMutation({
		mutationFn: () =>
			requestJson("/api/machines/work", {
				method: "PUT",
				body: JSON.stringify({
					machine,
					agents: selected,
					...(changed && { access }),
					projects,
					revision: rule?.revision ?? 0,
				}),
			}),
		retry: false,
		onSuccess: () =>
			Promise.all(
				["machines", "workspace-file", "workspace-files"].map((key) =>
					cache.invalidateQueries({ queryKey: [key] }),
				),
			),
	});
	const locked = !members && hasMemberRules(access);
	return (
		<fieldset className="mt-1 grid min-w-0 gap-1" disabled={save.isPending || locked}>
			{locked && <p className="text-xs text-muted-foreground">{t("Manage these SSH permissions on the host.")}</p>}
			{workspace && (
				<details
					onToggle={(event) => {
						if (event.currentTarget.open && members) void cache.invalidateQueries({ queryKey: ["machines"] });
					}}
				>
					<summary className="cursor-pointer font-medium">{t("Files and terminal")}</summary>
					<p className="my-2 max-w-md text-xs text-muted-foreground">
						{t("Editing requires file access. A terminal can reach anything the SSH account can access.")}
					</p>
					{(["read", "upload", "write", "terminal"] as const).map((operation) => {
						const policy = access[operation];
						const label = permissions[operation];
						const update = (next: Partial<typeof policy>) =>
							setAccess({ ...access, [operation]: { ...policy, ...next } });
						return (
							<details key={operation} className="ms-2">
								<summary className="cursor-pointer py-1 max-md:py-3">
									{label} ·{" "}
									{policy.members
										? policy.members.length
											? t("Selected people")
											: t("This computer")
										: policy.projects && Object.keys(policy.projects).length
											? t("Project rules")
											: !policy.all
												? t("Off")
												: policy.adminsOnly
													? t("Administrators only")
													: t("All enabled")}
								</summary>
								<fieldset className="mb-2 grid min-w-0 gap-2 ps-3 text-xs" aria-label={label}>
									<label className="flex min-h-7 items-center gap-2 max-md:min-h-11 max-md:text-sm">
										<input
											type="checkbox"
											checked={policy.all}
											onChange={(event) => update({ all: event.target.checked })}
										/>{" "}
										{t("All projects")}
									</label>
									<label className="flex min-h-7 items-center gap-2 max-md:min-h-11 max-md:text-sm">
										<input
											type="checkbox"
											checked={policy.adminsOnly}
											onChange={(event) => update({ adminsOnly: event.target.checked })}
										/>{" "}
										{t("Administrators only")}
									</label>
									{members && (
										<MemberLimits
											members={members}
											selected={policy.members}
											onChange={(next) => {
												const copy = { ...policy };
												if (next) copy.members = next;
												else delete copy.members;
												setAccess({ ...access, [operation]: copy });
											}}
										/>
									)}
									<ProjectRules
										label={label}
										{...(policy.projects && { rules: policy.projects })}
										change={(projects) => update({ projects })}
									/>
								</fieldset>
							</details>
						);
					})}
				</details>
			)}
			<details>
				<summary className="cursor-pointer font-medium">
					{t("Agent access ·")}{" "}
					{rule?.projects
						? t("Project rules")
						: rule?.agents === "all" || !rule
							? t("All enabled")
							: rule.agents.length || t("Off")}
				</summary>
				<div className="mt-2 grid gap-2">
					<p className="text-xs text-muted-foreground">
						{t("Controls agent work through SSH. Shell commands can reach anything the SSH account can access.")}
					</p>
					<label>
						<input
							type="checkbox"
							checked={selected === "all"}
							onChange={(e) => setSelected(e.target.checked ? "all" : [])}
						/>{" "}
						{t("All profiles and projects with enabled tools")}
					</label>
					{selected !== "all" &&
						agents?.map((agent) => (
							<label key={agent.id} className="break-words">
								<input
									type="checkbox"
									checked={selected.includes(agent.id)}
									onChange={(e) =>
										setSelected(
											e.target.checked ? [...selected, agent.id] : selected.filter((id) => id !== agent.id),
										)
									}
								/>{" "}
								{agent.name} · {agent.projectMachine ? t("Project") : "Agent"}
							</label>
						))}
					<ProjectRules
						label={t("SSH work")}
						{...(projects !== undefined && { rules: projects })}
						change={setProjects}
					/>
				</div>
			</details>
			{(changed || projects !== rule?.projects || selected !== (rule?.agents ?? "all")) && (
				<Button className="mt-2 justify-self-start" onClick={() => save.mutate()}>
					{changed ? t("Save SSH access") : t("Save agent access")}
				</Button>
			)}
			{save.error && <span role="alert">{save.error.message}</span>}
		</fieldset>
	);
}
