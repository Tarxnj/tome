import { useLabels } from "@/lib/language";
import { CommandSource, CommandText, ToolText } from "../../tools/web/tool-text";
import { checkLabel, commandTools, isCommandTool, type TranscriptToolCall } from "@tome/shared";
import { PencilEdit01Icon, CommandLineIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { lazy, Suspense, useRef, useLayoutEffect } from "react";
import { fileChanges, isCompactDiff, portablePatch } from "./patches";
import { CopyButton } from "@/components/copy-button";
import { Badge } from "@/components/ui/primitives";
import type { ConversationPanel } from "@/extensions/session-panes";

function CommandOutput({ text, live }: { text: string; live: boolean }) {
	const t = useLabels();

	const output = useRef<HTMLPreElement>(null);
	const following = useRef(true);
	useLayoutEffect(() => {
		const node = output.current;
		if (node && live && following.current && text) node.scrollTop = node.scrollHeight;
	}, [text, live]);
	return (
		<section className="file-preview" aria-label={t("Command output")}>
			<pre
				ref={output}
				onScroll={(event) => {
					const node = event.currentTarget;
					following.current = node.scrollHeight - node.scrollTop - node.clientHeight <= 12;
				}}
				className="max-h-56 overflow-auto p-3 font-mono text-xs leading-relaxed text-foreground whitespace-pre-wrap break-all"
			>
				<CommandText text={text} live={live} />
			</pre>
		</section>
	);
}

function changedFiles(t: ReturnType<typeof useLabels>, calls: readonly TranscriptToolCall[]) {
	const files = new Set<string>();
	for (const call of calls)
		if (!isCommandTool(call.name) && typeof call.arguments.path === "string") files.add(call.arguments.path);
	if (files.size) return files.size === 1 ? t("1 file changed") : t("{count} files changed", { count: files.size });
	return undefined;
}

function editSummary(edits: readonly TranscriptToolCall[]) {
	const totals = { added: 0, removed: 0 };
	let openSingleEdit = false;
	for (const edit of edits) {
		const patch = edit.details?.patch;
		const lines = typeof patch === "string" ? fileChanges(patch) : undefined;
		if (lines) {
			openSingleEdit = edits.length === 1 && isCompactDiff(lines);
			totals.added += lines.added;
			totals.removed += lines.removed;
		}
	}
	return { totals, openSingleEdit };
}

function LineCounts({ added, removed }: { added: number; removed: number }) {
	const t = useLabels();
	return (
		<span className="inline-flex shrink-0 gap-1.5 text-xs tabular-nums">
			<span title={t("{count} lines added", { count: added })} className="text-success">
				+{added}
			</span>
			<span title={t("{count} lines removed", { count: removed })} className="text-destructive">
				−{removed}
			</span>
		</span>
	);
}

const FileDiff = lazy(() => import("./file-diff"));
export function changesView(t: ReturnType<typeof useLabels>): ConversationPanel {
	return {
		id: "changes",
		name: t("Changes"),
		title: t("File changes"),
		command: "changes",
		currentTurn: true,
		shortcut(calls) {
			const label = changedFiles(t, calls);
			if (!label) return;
			const { totals } = editSummary(calls.filter((call) => !isCommandTool(call.name)));
			if (!totals.added && !totals.removed) return { label };
			return {
				label,
				detail: <LineCounts {...totals} />,
				description: t("{added} lines added, {removed} removed", totals),
			};
		},
		icon: PencilEdit01Icon,
		tools: ["edit", "write", ...commandTools],
		includeInPane: (call) =>
			isCommandTool(call.name)
				? typeof call.arguments.command === "string" && !!checkLabel(call.arguments.command)
				: call.status === "done" && !call.isError,
		card(tool, expanded) {
			const file =
				(tool.name === "edit" || tool.name === "write") &&
				tool.status === "done" &&
				!tool.isError &&
				typeof tool.arguments.path === "string"
					? tool.arguments.path
					: undefined;
			const rawPatch = tool.details?.patch;
			const patch = file && typeof rawPatch === "string" ? portablePatch(rawPatch, file) : undefined;
			const changes = patch ? fileChanges(patch) : undefined;
			const isCommand = isCommandTool(tool.name);
			const exitCode = isCommand && typeof tool.details?.exitCode === "number" ? tool.details.exitCode : undefined;
			const commandFailed = tool.isError || (exitCode !== undefined && exitCode !== 0);

			return {
				badge: changes && <LineCounts {...changes} />,
				status:
					exitCode !== undefined && (expanded || commandFailed) ? (
						<Badge variant={commandFailed ? "destructive" : "success"}>
							{commandFailed ? `${t("Failed ·")} ` : ""}
							{t("Exit")} {exitCode}
						</Badge>
					) : undefined,
				detail:
					file && changes ? (
						expanded && (
							<Suspense fallback={t("Loading changes…")}>
								<FileDiff path={file} changes={changes} />
							</Suspense>
						)
					) : file && (patch || (tool.name === "write" && typeof tool.arguments.content === "string")) ? (
						<>
							<div className="flex items-center justify-between">
								<span className="text-muted-foreground">{t(patch ? "Patch" : "Written content")}</span>
								<CopyButton
									compact
									text={patch ?? String(tool.arguments.content)}
									label={t(patch ? "Copy patch" : "Copy written content")}
								/>
							</div>
							<pre className="file-preview max-h-60 overflow-auto whitespace-pre-wrap [overflow-wrap:anywhere] font-mono">
								<ToolText path={patch ? "changes.diff" : file} text={patch ?? String(tool.arguments.content)} />
							</pre>
						</>
					) : isCommand && typeof tool.arguments.command === "string" ? (
						<div className="overflow-hidden rounded-lg border border-border bg-background">
							<div className="flex items-center gap-1.5 border-b border-border px-3 py-2 text-xs text-muted-foreground">
								<HugeiconsIcon icon={CommandLineIcon} size={12} />
								<span className="min-w-0 font-mono whitespace-pre-wrap [overflow-wrap:anywhere]">
									<code className="file-preview">
										{tool.name === "powershell" ? "PS>" : "$"}{" "}
										<CommandSource
											name={tool.name}
											text={tool.arguments.command}
											live={tool.status === "preparing"}
										/>
									</code>
								</span>
							</div>
							{tool.result && <CommandOutput text={tool.result} live={tool.status === "running"} />}
						</div>
					) : undefined,
			};
		},
		pane: (changes, renderRow) => {
			const edits = changes.filter((call) => !isCommandTool(call.name));
			const checks = changes.filter((call) => isCommandTool(call.name));
			const { totals, openSingleEdit } = editSummary(edits);
			return (
				<div
					role="dialog"
					aria-label={t("File changes")}
					className="changes-panel min-h-0 flex-1 space-y-3 overflow-auto p-3 sm:p-4"
				>
					<header className="space-y-1">
						<h2 className="text-lg font-semibold tracking-[-0.025em]">{t("Changes")}</h2>
						<div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground tabular-nums">
							{changedFiles(t, edits) ?? t("{count} files changed", { count: 0 })}
							{totals.added + totals.removed > 0 && <LineCounts {...totals} />}
						</div>
					</header>
					{checks.length > 0 && (
						<section aria-label={t("Checks this turn")} className="space-y-1.5">
							<h3 className="text-xs font-medium text-muted-foreground">{t("Checks this turn")}</h3>
							<div className="divide-y divide-border rounded-xl border border-border bg-card/60">
								{checks.map((check) => {
									const command = String(check.arguments.command);
									const exit = check.details?.exitCode;
									const failed =
										check.isError || check.status === "error" || (typeof exit === "number" && exit !== 0);
									const passed = check.status === "done" && !failed && exit === 0;
									return (
										<div key={check.id} className="flex items-center justify-between gap-2 px-3 py-2 text-xs">
											<code className="truncate" title={command}>
												{checkLabel(command)}
											</code>
											<Badge variant={failed ? "destructive" : passed ? "success" : "warning"}>
												{failed
													? t("Failed")
													: passed
														? t("Passed")
														: check.status === "done"
															? t("No result")
															: t(
																	check.status === "waiting_approval"
																		? "waiting approval"
																		: check.status,
																)}
											</Badge>
										</div>
									);
								})}
							</div>
						</section>
					)}
					{edits.map((edit) => renderRow(edit, openSingleEdit))}
				</div>
			);
		},
	};
}
