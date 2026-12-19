import { ToolText } from "./tool-text";
import { builtinName, builtins, type Builtin, readToolName, type SavedTool } from "@tome/shared";
import {
	PaintBrush01Icon,
	Folder01Icon,
	Globe02Icon,
	Plug01Icon,
	RoboticIcon,
	Search01Icon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/workspace-api";
import { useId, useState } from "react";
import { Input, PageCard, Switch } from "@/components/ui/primitives";

const coding = new Map([
	["read", "Read files"],
	["write", "Write files"],
	["edit", "Edit files"],
	["bash", "Run commands"],
	["preview_app", "Run apps in Live Preview"],
]);
const groupLabels = {
	files: ["Search and share files", Folder01Icon],
	shell: ["Shell", Folder01Icon],
	terminals: ["Persistent terminals", Folder01Icon],
	machines: ["Remote machines", Globe02Icon],
	codemode: ["Code Mode", Folder01Icon],
	browser: ["Browser", Globe02Icon],
	web: ["Web access", Globe02Icon],
	delegation: ["Agents and delegation", RoboticIcon],
	connections: ["Remote agents", Globe02Icon],
	history: ["Chat history", Search01Icon],
	skills: ["Skills", Plug01Icon],
	tools: ["Tool builder", Plug01Icon],
	appearance: ["Appearance", PaintBrush01Icon],
} satisfies Record<Builtin, [string, typeof Folder01Icon]>;

export function ToolPermissions({
	enabled,
	canPreview,
	disabledExtensions,
	extensions,
	savedTools = [],
	canEnable,
	onChange,
}: {
	enabled: readonly string[];
	canPreview: boolean;
	disabledExtensions: readonly Builtin[];
	extensions: readonly string[];
	savedTools?: readonly SavedTool[];
	canEnable: (name: string) => boolean;
	onChange: (tool: string, enabled: boolean) => void;
}) {
	const formId = useId();
	const cache = useQueryClient();
	const [removeError, setRemoveError] = useState("");
	const [query, setQuery] = useState("");
	const [filter, setFilter] = useState<"all" | "enabled">("all");
	const available = Object.keys(groupLabels)
		.map(builtinName)
		.filter((id) => !disabledExtensions.includes(id));
	const groups = [
		{
			group: "Coding tools",
			icon: Folder01Icon,
			tools: available.flatMap((id) => [...builtins[id]].filter((name) => coding.has(name))),
		},
		...available.map((id) => ({
			group: groupLabels[id][0],
			icon: groupLabels[id][1],
			tools: [...builtins[id]].filter((name) => !coding.has(name)),
		})),
		...(savedTools.length
			? [{ group: "Created by this agent", icon: Plug01Icon, tools: savedTools.map((t) => t.name) }]
			: []),
		...(extensions.length ? [{ group: "Host plugins", icon: Plug01Icon, tools: extensions }] : []),
	];
	const term = query.trim().toLowerCase();
	const visible = groups
		.map((group) => ({
			...group,
			tools: group.tools.filter((tool) => {
				if (tool === "preview_app" && !canPreview) return false;
				const name = coding.get(tool) ?? readToolName(tool).attemptLabel;
				return (
					(filter === "all" || enabled.includes(tool)) &&
					(!term || [tool, name, group.group].some((value) => value.toLowerCase().includes(term)))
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
						className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground"
					/>
					<Input
						aria-label="Find a tool"
						placeholder="Find a tool…"
						value={query}
						onChange={(event) => setQuery(event.target.value)}
						className="w-full pl-9"
					/>
				</div>
				<select
					aria-label="Filter tools"
					className="h-9 rounded-md border border-border bg-card px-2 text-xs"
					value={filter}
					onChange={(event) => setFilter(event.target.value === "enabled" ? "enabled" : "all")}
				>
					<option value="all">All tools</option>
					<option value="enabled">
						Enabled only (
						{groups.reduce(
							(count, group) => count + group.tools.filter((name) => enabled.includes(name)).length,
							0,
						)}
						)
					</option>
				</select>
			</div>
			{removeError && (
				<p role="alert" className="p-2 text-xs text-destructive">
					{removeError}
				</p>
			)}
			<div className="max-h-[min(49dvh,28rem)] overflow-y-auto overscroll-contain">
				{!visible.length && (
					<p role="status" className="p-4 text-sm text-muted-foreground">
						No matching tools.
					</p>
				)}
				{visible.map((group) => (
					<details
						key={group.group}
						open={!!term || group.group === "Coding tools" || filter === "enabled"}
						className="border-b border-border/60 px-4 last:border-0"
					>
						<summary className="cursor-pointer py-3 text-sm font-medium">
							<HugeiconsIcon icon={group.icon} size={15} className="mx-2 inline text-muted-foreground" />
							{group.group}{" "}
							<span className="ml-1 text-xs font-normal tabular-nums text-muted-foreground">
								{group.tools.filter((name) => enabled.includes(name)).length}/{group.tools.length}
							</span>
						</summary>
						<div className="divide-y divide-border/60">
							{group.tools.map((tool) => {
								const locked = !canEnable(tool);
								const saved = savedTools.find((t) => t.name === tool);
								const label =
									coding.get(tool) ??
									readToolName(tool).attemptLabel.replace(/^./, (value) => value.toUpperCase());
								return (
									<div key={tool}>
										<label
											htmlFor={formId + tool}
											className="flex min-h-10 cursor-pointer items-center justify-between gap-3 rounded-sm px-1 text-foreground hover:bg-accent/50"
										>
											<span className="truncate text-sm text-foreground" title={tool}>
												{label}
												{locked && <span className="ml-2 text-xs text-muted-foreground">Restricted</span>}
											</span>
											<Switch
												id={formId + tool}
												ariaLabel={label}
												disabled={locked}
												checked={enabled.includes(tool)}
												onCheckedChange={(value) => onChange(tool, value)}
											/>
										</label>
										{tool === "bash" && (
											<p className="px-1 pb-2 text-xs text-muted-foreground">
												Commands can read and change files even when file tools are off.
											</p>
										)}
										{tool === "preview_app" && (
											<p className="px-1 pb-2 text-xs text-muted-foreground">
												Requires Run commands. A project can run its development script on the host.
											</p>
										)}
										{saved && (
											<details className="pb-2 text-xs text-muted-foreground">
												<summary className="cursor-pointer">View definition</summary>
												<p className="mt-2">{saved.description}</p>
												<pre className="file-preview my-2 overflow-auto whitespace-pre-wrap">
													<ToolText path="tool.js" text={saved.code} />
												</pre>
												<button
													type="button"
													className="text-destructive"
													onClick={async () => {
														if (!window.confirm(`Remove ${saved.name} from this agent?`)) return;
														try {
															await api.deleteSavedTool(saved.agentId, saved.name);
															setRemoveError("");
															await cache.invalidateQueries({ queryKey: ["bootstrap"] });
															await cache.invalidateQueries({ queryKey: ["agent", saved.agentId] });
														} catch (error) {
															setRemoveError(
																error instanceof Error ? error.message : "Could not remove tool.",
															);
														}
													}}
												>
													Remove tool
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
