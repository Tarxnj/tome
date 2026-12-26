import { useState } from "react";
import { Button } from "@/components/ui/primitives";
import { workspaceLabel } from "@/extensions/workspace-files";
import { bundledWorkspaces, currentWorkspace, installedWorkspaces } from "@/extensions/workspace-registry";
import { useLabels } from "@/lib/language";
import { useWorkspaceScope } from "../../agents/web/workspace-scope";
import { useLayout } from "./layout";
import { availablePanels, type ProjectView, useProjectView, writeProjectView } from "./project-view";

export const selectClass =
	"min-h-10 min-w-0 w-full truncate rounded-lg border border-border bg-background px-2.5 text-sm focus-visible:outline-ring";
const row = "grid min-w-0 items-center gap-1.5 py-3 text-sm @sm:grid-cols-[minmax(0,1fr)_minmax(0,53%)]";
const labels = { preview: "Preview", activity: "Activity", files: "Files", notes: "Notes" } as const;
const inherit = "$device";

export function useProjects() {
	const { projects } = useWorkspaceScope();
	const { disabled } = useLayout();
	return disabled.includes("projects") ? [] : projects;
}

export function ProjectOptions({ projects }: { projects: ReturnType<typeof useProjects> }) {
	return projects.map((project) => (
		<option key={project.id} value={project.id}>
			{project.name}
			{project.projectMachine ? ` · ${project.projectMachine}` : ""}
		</option>
	));
}

function ProjectChoices({ id }: { id: string }) {
	const t = useLabels();
	const { saved, disabled } = useLayout();
	const view = useProjectView(id);
	const [error, setError] = useState(false);
	const workspaces = [...bundledWorkspaces.keys(), ...installedWorkspaces()];
	const panels = availablePanels(disabled);
	function change(next: ProjectView) {
		try {
			writeProjectView(id, next);
			setError(false);
		} catch {
			setError(true);
		}
	}
	return (
		<>
			{(workspaces.length > 0 || view.workspace !== undefined) && (
				<label className={row}>
					{t("Workspace")}
					<select
						className={selectClass}
						value={view.workspace === undefined ? inherit : currentWorkspace(view.workspace)}
						onChange={(event) => {
							const next = { ...view };
							if (event.target.value === inherit) delete next.workspace;
							else next.workspace = event.target.value;
							change(next);
						}}
					>
						<option value={inherit}>{t("Device default")}</option>
						<option value="">{t("Standard")}</option>
						{workspaces.map((name) => (
							<option key={name} value={name}>
								{workspaceLabel(name, t)}
							</option>
						))}
					</select>
				</label>
			)}
			{saved.length > 0 && (
				<label className={row}>
					{t("Saved layout")}
					<select
						className={selectClass}
						value={view.layout ?? ""}
						onChange={(event) => {
							const next = { ...view };
							delete next.adjustments;
							if (event.target.value) next.layout = event.target.value;
							else delete next.layout;
							change(next);
						}}
					>
						<option value="">{t("Device default")}</option>
						{saved.map(({ name }) => (
							<option key={name}>{name}</option>
						))}
					</select>
				</label>
			)}
			{panels.length > 0 && (
				<label className={row}>
					{t("Open beside chat")}
					<select
						className={selectClass}
						value={view.panel ?? ""}
						onChange={(event) => {
							const next = { ...view };
							const panel = panels.find((p) => p === event.target.value);
							if (panel) next.panel = panel;
							else delete next.panel;
							change(next);
						}}
					>
						<option value="">{t("Chat only")}</option>
						{panels.map((p) => (
							<option key={p} value={p}>
								{t(labels[p])}
							</option>
						))}
					</select>
				</label>
			)}
			{(error || Object.keys(view).length > 0) && (
				<div className="flex flex-wrap items-center justify-end gap-2 py-2">
					{error && (
						<p className="flex-1 text-sm text-destructive" role="alert">
							{t("Could not save the workspace. Check available storage and site permissions.")}
						</p>
					)}
					<Button type="button" variant="ghost" size="sm" onClick={() => change({})}>
						{t("Use device defaults")}
					</Button>
				</div>
			)}
		</>
	);
}

export function ProjectWorkspaceSettings() {
	const t = useLabels();
	const projects = useProjects();
	const { projectId } = useLayout();
	const [selected, choose] = useState(projectId);
	if (!projects.length) return null;
	const id = projects.find((project) => project.id === selected)?.id;
	return (
		<fieldset className="min-w-0 space-y-2 @container">
			<legend className="text-sm font-semibold">{t("Project workspace")}</legend>
			<p className="text-sm text-muted-foreground">
				{t("Choose how each project opens on this device. Phones start in chat.")}
			</p>
			<div className="divide-y divide-border rounded-2xl border border-border bg-card px-4">
				<label className={row}>
					{t("Project")}
					<select className={selectClass} value={id ?? ""} onChange={(event) => choose(event.target.value)}>
						<option value="">{t("Choose project")}</option>
						<ProjectOptions projects={projects} />
					</select>
				</label>
				{id && <ProjectChoices key={id} id={id} />}
			</div>
		</fieldset>
	);
}
