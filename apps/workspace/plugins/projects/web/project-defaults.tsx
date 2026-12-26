import { useLabels } from "@/lib/language";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { Agent } from "@tome/shared";
import { Button } from "@/components/ui/primitives";
import { api } from "@/lib/workspace-api";
import { useLayout } from "../../workspace/web/layout";

export function ProjectDefaults({
	project,
	agents,
	editing,
	expanded,
}: {
	project: Agent;
	agents: readonly Agent[];
	editing?: boolean;
	expanded?: boolean;
}) {
	const t = useLabels();

	const cache = useQueryClient();
	const { disabled } = useLayout();
	const resume = useMutation({
		mutationFn: (resumeDefaults: "model" | "instructions") => api.updateAgent(project.id, { resumeDefaults }),
		onSuccess: async (saved) => {
			cache.setQueryData(["agent", project.id], saved);
			await Promise.all([
				cache.invalidateQueries({ queryKey: ["bootstrap"] }),
				cache.invalidateQueries({ queryKey: ["channel"] }),
			]);
		},
	});
	const defaults = project.defaults;
	if (!defaults) return null;
	const parent = agents.find((item) => item.id === defaults.parentId);
	const source = parent?.name ?? t("unavailable parent");
	const options = (["model", "instructions"] as const).filter(
		(field) => !defaults[field] && (field === "model" || parent?.kind === "project"),
	);
	return (
		<section className="mb-5 space-y-2 text-sm" aria-label={t("Project defaults")}>
			<details open={expanded || !parent || options.length > 0}>
				<summary className="cursor-pointer font-medium text-muted-foreground hover:text-foreground">
					{t("Project defaults")}
				</summary>
				<dl className="my-3 grid grid-cols-[auto_minmax(0,1fr)] gap-x-6 gap-y-1 text-muted-foreground [overflow-wrap:anywhere]">
					<dt>{t("Model and reasoning")}</dt>
					<dd>{defaults.model ? t("From {name}", { name: source }) : t("This project")}</dd>
					<dt>{t("Instructions")}</dt>
					<dd>{defaults.instructions ? t("From {name}", { name: source }) : t("This project")}</dd>
					<dt>{t("Tools")}</dt>
					<dd>
						{t("Restricted by")} {source}
					</dd>
				</dl>
				{parent && !disabled.includes("agents") && options.length > 0 && (
					<div className="flex flex-wrap gap-2">
						{options.map((field) => (
							<Button
								key={field}
								className="max-w-full"
								variant="outline"
								size="sm"
								disabled={editing || resume.isPending}
								onClick={() => resume.mutate(field)}
							>
								<span className="truncate">
									{field === "model"
										? t("Use {name} model", { name: parent.name })
										: t("Use {name} instructions", { name: parent.name })}
								</span>
							</Button>
						))}
					</div>
				)}
				{resume.error && (
					<p role="alert" className="text-destructive">
						{resume.error.message}
					</p>
				)}
			</details>
		</section>
	);
}
