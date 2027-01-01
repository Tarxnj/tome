import { useLabels } from "@/lib/language";
import { ToolText } from "./tool-text";
import { builtinName, builtins, isCommandTool, type Builtin, readToolName, type SavedTool } from "@tome/shared";
import {
	PaintBrush01Icon,
	Folder01Icon,
	Globe02Icon,
	Plug01Icon,
	RoboticIcon,
	Search01Icon,
} from "@hugeicons/core-free-icons";
import { type IconSvgElement, HugeiconsIcon } from "@hugeicons/react";
import { useId, useState } from "react";
import { Input, PageCard, Switch } from "@/components/ui/primitives";

const codingTools = [
	["read", "Read files"],
	["git_review", "Git review"],
	["write", "Write files"],
	["edit", "Edit files"],
	["bash", "Run commands"],
	["powershell", "Run PowerShell"],
	["preview_app", "Run apps in Live Preview"],
] as const;
const coding = new Map<string, (typeof codingTools)[number][1]>(codingTools);
export function toolPermissionLabel(tool: string, t: ReturnType<typeof useLabels>) {
	const item = coding.get(tool);
	if (item) return t(item);
	return readToolName(tool, false, t).attemptLabel.replace(/^./, (value) => value.toUpperCase());
}
const groupLabels = {
	files: ["Search and share files", Folder01Icon],
	shell: ["Shell", Folder01Icon],
	terminals: ["Persistent terminals", Folder01Icon],
	machines: ["Remote machines", Globe02Icon],
	codemode: ["Code Mode", Folder01Icon],
	browser: ["Browser", Globe02Icon],
	web: ["Web access", Globe02Icon],
	delegation: ["Agents and delegation", RoboticIcon],
	connections: ["Connected apps and agents", Globe02Icon],
	history: ["Chat history", Search01Icon],
	manuals: ["tome guides", Search01Icon],
	documents: ["Documents and boards", Folder01Icon],
	widgets: ["Interactive widgets", Plug01Icon],
	models: ["Specialist models", RoboticIcon],
	skills: ["Skill tools", Plug01Icon],
	tools: ["Tool builder", Plug01Icon],
	appearance: ["Theme suggestions", PaintBrush01Icon],
} as const satisfies Record<Builtin, readonly [string, IconSvgElement]>;

type ToolSources = {
	shellTools: readonly string[];
	disabledExtensions: readonly Builtin[];
	extensions: readonly string[];
	savedTools?: readonly SavedTool[];
};

export function toolGroups({ shellTools, disabledExtensions, extensions, savedTools = [] }: ToolSources) {
	const available = Object.keys(groupLabels)
		.map(builtinName)
		.filter((id) => !disabledExtensions.includes(id));
	const groupTools = (id: Builtin): readonly string[] => (id === "shell" ? shellTools : builtins[id]);
	return [
		{
			group: "Coding tools" as const,
			icon: Folder01Icon,
			tools: available.flatMap((id) => groupTools(id).filter((name) => coding.has(name))),
		},
		...available.map((id) => ({
			group: groupLabels[id][0],
			icon: groupLabels[id][1],
			tools: groupTools(id).filter((name) => !coding.has(name)),
		})),
		...(savedTools.length
			? [{ group: "Created by this agent" as const, icon: Plug01Icon, tools: savedTools.map((t) => t.name) }]
			: []),
		...(extensions.length ? [{ group: "Host plugins" as const, icon: Plug01Icon, tools: extensions }] : []),
	].filter((entry) => entry.tools.length);
}

export type ToolGroupName = ReturnType<typeof toolGroups>[number]["group"];

export function ToolPermissions({
	category,
	enabled,
	shellTools,
	disabledExtensions,
	extensions,
	savedTools = [],
	canEnable,
	onChange,
	onRemove,
}: ToolSources & {
	category?: ToolGroupName;
	enabled: readonly string[];
	canEnable: (name: string) => boolean;
	onRemove: (name: string) => void;
	onChange: (tool: string, enabled: boolean) => void;
}) {
	const t = useLabels();

	const formId = useId();
	const commandHint = `${formId}-commands`;

	const [query, setQuery] = useState("");
	const [filter, setFilter] = useState<"all" | "enabled">("all");
	const groups = toolGroups({ shellTools, disabledExtensions, extensions, savedTools }).filter(
		(entry) => !category || category === entry.group,
	);
	const term = query.trim().toLowerCase();
	const visible = groups
		.map((group) => ({
			...group,
			tools: group.tools.filter((tool) => {
				const name = toolPermissionLabel(tool, t);
				return (
					(filter === "all" || enabled.includes(tool)) &&
					(!term || [tool, name, group.group, t(group.group)].some((value) => value.toLowerCase().includes(term)))
				);
			}),
		}))
		.filter((group) => group.tools.length);
	return (
		<PageCard className="overflow-hidden">
			<div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-3">
				<div className="relative min-w-32 flex-1">
					<HugeiconsIcon
						icon={Search01Icon}
						size={15}
						className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-muted-foreground"
					/>
					<Input
						aria-label={t("Find a tool")}
						placeholder={t("Find a tool…")}
						value={query}
						onChange={(event) => setQuery(event.target.value)}
						className="w-full ps-9"
					/>
				</div>
				<select
					aria-label={t("Filter tools")}
					className="h-9 rounded-md border border-border bg-card px-2 text-xs"
					value={filter}
					onChange={(event) => setFilter(event.target.value === "enabled" ? "enabled" : "all")}
				>
					<option value="all">{t("All tools")}</option>
					<option value="enabled">
						{t("Enabled only ({count})", {
							count: groups.reduce(
								(count, group) => count + group.tools.filter((name) => enabled.includes(name)).length,
								0,
							),
						})}
					</option>
				</select>
			</div>
			<div className="max-h-[min(49dvh,28rem)] overflow-y-auto overscroll-contain">
				{!visible.length && (
					<p role="status" className="p-4 text-sm text-muted-foreground">
						{t("No matching tools.")}
					</p>
				)}
				{visible.map((group) => (
					<details
						key={group.group}
						open={!!category || !!term || group.group === "Coding tools" || filter === "enabled"}
						className="border-b border-border/60 px-4 last:border-0"
					>
						<summary className="cursor-pointer py-3 text-sm font-medium">
							<HugeiconsIcon icon={group.icon} size={15} className="mx-2 inline text-muted-foreground" />
							{t(group.group)}{" "}
							<span className="ms-1 text-xs font-normal tabular-nums text-muted-foreground">
								{group.tools.filter((name) => enabled.includes(name)).length}/{group.tools.length}
							</span>
						</summary>
						{group.tools.some(isCommandTool) && (
							<p id={commandHint} className="px-1 pb-2 text-xs text-muted-foreground">
								{t("Commands can read and change files even when file tools are off.")}
							</p>
						)}
						<div className="divide-y divide-border/60">
							{group.tools.map((tool) => {
								const locked = !canEnable(tool);
								const saved = savedTools.find((t) => t.name === tool);
								const label = toolPermissionLabel(tool, t);
								return (
									<div key={tool}>
										<label
											htmlFor={formId + tool}
											className="flex min-h-10 cursor-pointer items-center justify-between gap-3 rounded-sm px-1 text-foreground hover:bg-accent/50"
										>
											<span className="min-w-0 wrap-anywhere py-1 text-sm text-foreground" title={tool}>
												{label}
												{locked && (
													<span className="ms-2 text-xs text-muted-foreground">{t("Restricted")}</span>
												)}
											</span>
											<Switch
												id={formId + tool}
												ariaLabel={label}
												{...(isCommandTool(tool) ? { ariaDescribedBy: commandHint } : {})}
												disabled={locked}
												checked={enabled.includes(tool)}
												onCheckedChange={(value) => onChange(tool, value)}
											/>
										</label>
										{tool === "preview_app" && (
											<p className="px-1 pb-2 text-xs text-muted-foreground">
												{t("Requires Run commands. A project can run its development script on the host.")}
											</p>
										)}
										{saved && (
											<details className="pb-2 text-xs text-muted-foreground">
												<summary className="cursor-pointer">{t("View definition")}</summary>
												<p className="mt-2">{saved.description}</p>
												<pre className="file-preview my-2 overflow-auto whitespace-pre-wrap">
													<ToolText path="tool.js" text={saved.code} />
												</pre>
												<button
													type="button"
													className="text-destructive"
													onClick={() => {
														if (window.confirm(t("Remove {name} from this agent?", { name: saved.name })))
															onRemove(saved.name);
													}}
												>
													{t("Remove tool")}
												</button>
											</details>
										)}
									</div>
								);
							})}
						</div>
					</details>
				))}
			</div>
		</PageCard>
	);
}
