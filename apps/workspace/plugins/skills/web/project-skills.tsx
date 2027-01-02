import { RichLabel, useLabels } from "@/lib/language";
import { ProjectSkillSchema, type Agent, type ProjectSkill } from "@tome/shared";
import { Type } from "typebox";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "@/components/ui/primitives";
import { requestJson, requestData } from "@/lib/http-client";

export function ProjectSkills({ agents }: { agents: Agent[] }) {
	const t = useLabels();

	const projects = agents.filter((a) => !a.hidden);
	const [open, setOpen] = useState(false);
	const [chosen, select] = useState("");
	const project = projects.find((p) => p.id === chosen) ?? projects[0];
	const path = `/api/skills/project/${encodeURIComponent(project?.id ?? "")}`;
	const skills = useQuery({
		queryKey: ["project-skills", path],
		enabled: open && !!project,
		refetchOnWindowFocus: false,
		queryFn: ({ signal }) => requestData(Type.Array(ProjectSkillSchema), path, { signal }),
	});
	const change = useMutation({
		mutationFn: ({ slug, revision, enabled }: ProjectSkill) =>
			requestJson(path, { method: "PUT", body: JSON.stringify({ slug, revision, enabled: !enabled }) }),
		onSuccess: () => skills.refetch(),
	});
	const error = change.error ?? skills.error;
	if (!project) return null;
	return (
		<details className="rounded-xl border border-border p-4 text-sm" onToggle={(e) => setOpen(e.currentTarget.open)}>
			<summary className="cursor-pointer font-medium">{t("Project skills")}</summary>
			<p className="my-3 text-muted-foreground">
				<RichLabel
					message="Review {path} files before the agent can find them. Changes need a fresh review."
					parts={{ path: <code dir="ltr">.agents/skills</code> }}
				/>
			</p>
			<div className="flex items-center gap-2">
				<select
					aria-label={t("Project for skills")}
					className="min-w-0 flex-1 rounded-lg border border-border bg-background px-2 py-1.5"
					disabled={change.isPending}
					value={project.id}
					onChange={(e) => {
						select(e.target.value);
						change.reset();
					}}
				>
					{projects.map((p) => (
						<option key={p.id} value={p.id}>
							{p.name}
							{p.projectMachine && ` · ${p.projectMachine}`}
						</option>
					))}
				</select>
				<Button
					size="sm"
					variant="outline"
					disabled={skills.isFetching || change.isPending}
					onClick={() => {
						change.reset();
						void skills.refetch();
					}}
				>
					{t("Refresh")}
				</Button>
			</div>
			<p dir="ltr" className="my-2 break-all font-mono text-xs text-muted-foreground">
				{project.projectMachine ? `${project.projectMachine} · .agents/skills` : project.workspaceDir}
			</p>
			{error && (
				<p role="alert" className="text-destructive">
					{error.message}
				</p>
			)}
			{skills.data?.length === 0 && (
				<p>{t("No eligible skills found. Add a folder with a SKILL.md file and check Read access.")}</p>
			)}
			{skills.data?.map((skill) => (
				<details key={project.id + skill.revision} className="border-t border-border py-3">
					<summary className="cursor-pointer break-words">
						<b>/{skill.slug}</b> · {skill.enabled ? t("Enabled") : t("Review")}
						<span className="mt-1 block text-muted-foreground">{skill.summary}</span>
						{skill.manual && <span className="mt-1 block text-xs text-muted-foreground">{t("Manual only")}</span>}
					</summary>
					<p dir="ltr" className="mt-2 font-mono text-xs break-all text-muted-foreground">
						.agents/skills/{skill.slug}/SKILL.md
					</p>
					<pre className="my-3 max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-muted p-3 text-xs">
						<span dir="ltr" className="text-muted-foreground">{`---\n${skill.frontmatter}\n---\n`}</span>
						<span dir="auto">{skill.instructions}</span>
					</pre>
					<Button size="sm" disabled={change.isPending} onClick={() => change.mutate(skill)}>
						{skill.enabled ? t("Disable") : t("Enable this version")}
					</Button>
				</details>
			))}
		</details>
	);
}
