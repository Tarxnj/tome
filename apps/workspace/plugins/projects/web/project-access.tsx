import { useLabels } from "@/lib/language";
import type { ProjectAccess } from "@tome/shared";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/workspace-api";

export function ProjectRules({
	label,
	rules = {},
	change,
}: {
	label: string;
	rules?: ProjectAccess;
	change: (next: ProjectAccess) => void;
}) {
	const t = useLabels();

	const { data } = useQuery({ queryKey: ["bootstrap"], queryFn: api.bootstrap, enabled: false });
	const projects = new Map(data?.agents.filter((a) => !a.hidden).map((a) => [a.id, a.name]));
	for (const id of Object.keys(rules)) if (!projects.has(id)) projects.set(id, id);
	const count = Object.keys(rules).length;
	return (
		<details className="min-w-0 text-xs">
			<summary className="cursor-pointer font-medium">
				{label} {t("by project")}
				{count ? ` · ${count}` : ""}
			</summary>
			<p className="mt-2 text-muted-foreground">
				{t(
					"This rule applies to the workspace and its current and future subprojects. A block overrides any allow rule.",
				)}
			</p>
			<div className="mt-2 grid max-h-48 gap-1 overflow-y-auto">
				{Array.from(projects, ([id, name]) => (
					<label key={id} className="flex items-center justify-between gap-2">
						<span className="truncate">{name}</span>
						<select
							className="rounded-md bg-muted px-2 py-1.5"
							aria-label={t("{label} for {name}", { name, label })}
							value={rules[id] ?? ""}
							onChange={(event) => {
								const value = event.currentTarget.value;
								const next = { ...rules };
								if (value === "allow" || value === "block") next[id] = value;
								else delete next[id];
								change(next);
							}}
						>
							<option value="">{t("Inherit")}</option>
							<option value="allow">{t("Allow")}</option>
							<option value="block">{t("Block")}</option>
						</select>
					</label>
				))}
			</div>
		</details>
	);
}
