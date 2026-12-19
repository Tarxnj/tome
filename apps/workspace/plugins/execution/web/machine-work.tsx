import { ProjectRules } from "../../projects/web/project-access";
import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { AgentWork, BootstrapData, MachineList } from "@tome/shared";
import { Button } from "@/components/ui/primitives";
import { requestJson } from "@/lib/http-client";

export function MachineWork({ machine, rule }: { machine: string; rule: MachineList["work"][string] | undefined }) {
	const cache = useQueryClient();
	const [selected, setSelected] = useState<AgentWork>(rule?.agents ?? "all");
	const [projects, setProjects] = useState(rule?.projects);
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
					projects,
					revision: rule?.revision ?? 0,
				}),
			}),
		retry: false,
		onSettled: () => cache.invalidateQueries({ queryKey: ["machines"] }),
	});
	return (
		<details className="mt-1">
			<summary className="cursor-pointer font-medium">
				Agent access ·{" "}
				{rule?.projects
					? "Project rules"
					: rule?.agents === "all" || !rule
						? "All enabled"
						: rule.agents.length || "Off"}
			</summary>
			<fieldset className="mt-2 grid gap-2" disabled={save.isPending}>
				<p className="text-xs text-muted-foreground">
					Controls new agent work through tome SSH. Owners keep direct access. Shell commands can reach anything
					the SSH account can access.
				</p>
				<label>
					<input
						type="checkbox"
						checked={selected === "all"}
						onChange={(e) => setSelected(e.target.checked ? "all" : [])}
					/>{" "}
					All profiles and projects with enabled tools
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
							{agent.name} · {agent.projectMachine ? "Project" : "Agent"}
						</label>
					))}
				<ProjectRules label="SSH work" {...(projects !== undefined && { rules: projects })} change={setProjects} />
				<Button className="justify-self-start" onClick={() => save.mutate()}>
					Save agent access
				</Button>
				{save.error && <span role="alert">{save.error.message}</span>}
			</fieldset>
		</details>
	);
}
