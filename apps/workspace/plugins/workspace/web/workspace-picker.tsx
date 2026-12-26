import { useLabels } from "@/lib/language";
import { installedName, moduleName, workspaceLabel } from "@/extensions/workspace-files";
import { useRef, useState } from "react";
import {
	bundledWorkspaces,
	currentWorkspace,
	installedWorkspaces,
	installWorkspace,
	removeWorkspace,
	selectWorkspace,
	type WorkspaceTarget,
} from "@/extensions/workspace-registry";
import { Button } from "@/components/ui/primitives";

import { ProjectOptions, selectClass, useProjects } from "./project-workspace-settings";

type PendingModule = { name: string; source: string; replacing: boolean; target: WorkspaceTarget };
function readSelection() {
	return { id: currentWorkspace(), local: installedWorkspaces() };
}
const keep = "$keep";
export function WorkspacePicker() {
	const t = useLabels();

	const projects = useProjects();
	const [{ id, local }, refresh] = useState(readSelection);
	const [pending, setPending] = useState<PendingModule>();
	const [error, setError] = useState("");
	const input = useRef<HTMLInputElement>(null);
	const selection = useRef(0);
	const target = pending?.target;
	const unavailable = typeof target === "object" && !projects.some((p) => p.id === target.projectId);
	const hasChoices = bundledWorkspaces.size > 0 || local.length > 0;
	function change(action: () => void) {
		try {
			action();
			refresh(readSelection());
			setPending(undefined);
			setError("");
		} catch {
			setError(t("Could not save the workspace. Check available storage and site permissions."));
		}
	}
	async function choose(file: File) {
		const request = ++selection.current;
		setPending(undefined);
		setError("");
		const name = file.name.replace(/\.mjs$/, "");
		if (!file.name.endsWith(".mjs") || !moduleName.test(name) || !file.size || file.size > 256 * 1024) {
			setError(t("Choose a .mjs file up to 256 KB with a lowercase name like studio.mjs."));
			return;
		}
		try {
			const source = await file.text();
			const replacing = local.some((item) => installedName(item) === name);
			if (request === selection.current)
				setPending({ name, source, replacing, target: replacing ? "unchanged" : "device" });
		} catch {
			if (request === selection.current) setError(t("Could not read this file."));
		}
	}
	return (
		<section
			aria-label={t("Chat workspace settings")}
			className="space-y-3 rounded-2xl border border-border bg-card p-4"
		>
			<div className="flex flex-wrap items-center justify-between gap-3">
				<div className="min-w-40 flex-1">
					<h2 className="font-semibold" id="workspace-label">
						{t("Chat workspace")}
					</h2>
					<p className="text-sm text-muted-foreground">
						{t("Choose the layout, messages and message input for this device.")}
					</p>
				</div>
				{hasChoices && (
					<select
						aria-labelledby="workspace-label"
						className="max-w-full rounded-xl border border-border bg-background px-3 py-2 text-sm"
						value={id}
						onChange={(event) => change(() => selectWorkspace(event.target.value))}
					>
						{["", ...bundledWorkspaces.keys(), ...local].map((value) => (
							<option key={value} value={value}>
								{workspaceLabel(value, t)}
							</option>
						))}
					</select>
				)}
			</div>
			<input
				ref={input}
				hidden
				type="file"
				accept=".mjs"
				aria-label={t("Workspace module file")}
				onChange={(event) => {
					const file = event.target.files?.[0];
					event.target.value = "";
					if (file) void choose(file);
				}}
			/>
			{pending ? (
				<div className="space-y-2 rounded-xl border border-border bg-background p-3 text-sm">
					<h3 className="font-semibold break-all">
						{pending.replacing ? t("Replace") : t("Install")} {pending.name}
						.mjs?
					</h3>
					<p>
						{t(
							"This module can read private chats, send data and act as you, even when assigned to one project. Only install code you have reviewed and trust.",
						)}
					</p>
					<details>
						<summary className="cursor-pointer">{t("Review code")}</summary>
						<pre className="max-h-52 overflow-auto py-2 text-xs">{pending.source}</pre>
					</details>
					{pending.replacing && (
						<p className="text-muted-foreground">{t("All projects using this module will get the update.")}</p>
					)}
					{(pending.replacing || projects.length > 0 || unavailable) && (
						<label className="grid min-w-0 gap-1.5 py-2">
							{t("Apply workspace to")}
							<select
								className={selectClass}
								value={typeof target === "object" ? target.projectId : target === "unchanged" ? keep : ""}
								onChange={(event) => {
									const id = event.target.value;
									setPending({
										...pending,
										target: id === keep ? "unchanged" : id ? { projectId: id } : "device",
									});
								}}
							>
								{pending.replacing && <option value={keep}>{t("Keep current assignments")}</option>}
								<option value="">{t("Device default")}</option>
								{unavailable && (
									<option value={target.projectId} disabled>
										{t("Project unavailable")}
									</option>
								)}
								<ProjectOptions projects={projects} />
							</select>
						</label>
					)}
					<div className="flex flex-wrap gap-2">
						<Button variant="outline" size="sm" onClick={() => setPending(undefined)}>
							{t("Cancel installation")}
						</Button>
						<Button
							size="sm"
							disabled={unavailable}
							onClick={() => change(() => installWorkspace(pending.name, pending.source, pending.target))}
						>
							{t("Trust and install")}
						</Button>
					</div>
				</div>
			) : (
				<div className="flex flex-wrap gap-2">
					<Button size="sm" variant="outline" onClick={() => input.current?.click()}>
						{t("Load workspace module")}
					</Button>
					{local.map((item) => (
						<Button
							key={item}
							className="max-w-full"
							size="sm"
							variant="ghost"
							onClick={() => change(() => removeWorkspace(item))}
						>
							<span className="truncate">
								{item === id ? t("Remove workspace") : t("Remove {name}", { name: workspaceLabel(item, t) })}
							</span>
						</Button>
					))}
				</div>
			)}
			{error && (
				<p role="alert" className="text-sm text-destructive">
					{error}
				</p>
			)}
		</section>
	);
}
