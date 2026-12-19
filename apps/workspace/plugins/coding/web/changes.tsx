import { CommandText, ToolText } from "../../tools/web/tool-text";
import { checkLabel } from "@tome/shared";
import { PencilEdit01Icon, CommandLineIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { lazy, Suspense, useRef, useLayoutEffect } from "react";
import { fileChanges, portablePatch } from "./patches";
import { CopyButton } from "@/components/copy-button";
import { Badge } from "@/components/ui/primitives";
import type { ConversationPanel } from "@/extensions/session-panes";

function CommandOutput({ text, live }: { text: string; live: boolean }) {
	const output = useRef<HTMLPreElement>(null);
	const following = useRef(true);
	useLayoutEffect(() => {
		const node = output.current;
		if (node && live && following.current && text) node.scrollTop = node.scrollHeight;
	}, [text, live]);
	return (
		<section className="file-preview" aria-label="Command output">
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

const FileDiff = lazy(() => import("./file-diff"));
export const changesView: ConversationPanel = {
	id: "changes",
	name: "Changes",
	title: "File changes",
	command: "changes",
	currentTurn: true,
	shortcut(calls) {
		const files = new Set(
			calls.flatMap((call) =>
				call.name !== "bash" && typeof call.arguments.path === "string" ? [call.arguments.path] : [],
			),
		);
		if (files.size) return files.size === 1 ? "1 file changed" : `${files.size} files changed`;
		return undefined;
	},
	icon: PencilEdit01Icon,
	tools: ["edit", "write", "bash"],
	includeInPane: (call) =>
		call.name === "bash"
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
		const isCommand = tool.name === "bash";
		const exitCode = isCommand && typeof tool.details?.exitCode === "number" ? tool.details.exitCode : undefined;
		const commandFailed = tool.isError || (exitCode !== undefined && exitCode !== 0);

		return {
			badge: changes && (
				<span className="inline-flex shrink-0 gap-1.5 font-mono text-xs font-medium tabular-nums">
					<span title={`${changes.added} lines added`} className="text-success">
						+{changes.added}
					</span>
					<span title={`${changes.removed} lines removed`} className="text-destructive">
						−{changes.removed}
					</span>
				</span>
			),
			status:
				exitCode !== undefined && (expanded || commandFailed) ? (
					<Badge variant={commandFailed ? "destructive" : "success"}>
						{commandFailed ? "Failed · " : ""}Exit {exitCode}
					</Badge>
				) : undefined,
			detail:
				file && changes ? (
					expanded && (
						<Suspense fallback="Loading changes…">
							<FileDiff path={file} changes={changes} />
						</Suspense>
					)
				) : file && (patch || (tool.name === "write" && typeof tool.arguments.content === "string")) ? (
					<>
						<div className="flex items-center justify-between">
							<span className="text-muted-foreground">{patch ? "Patch" : "Written content"}</span>
							<CopyButton
								compact
								text={patch ?? String(tool.arguments.content)}
								label={patch ? "Copy patch" : "Copy written content"}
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
									$ <ToolText path="run.sh" text={tool.arguments.command} live={tool.status === "preparing"} />
								</code>
							</span>
						</div>
						{tool.result && <CommandOutput text={tool.result} live={tool.status === "running"} />}
					</div>
				) : undefined,
		};
	},
	pane: (changes, renderRow) => {
		const edits = changes.filter((call) => call.name !== "bash");
		const files = new Set(edits.map((call) => call.arguments.path).filter((path) => typeof path === "string"));
		const checks = changes.filter((call) => call.name === "bash");
		const totals = { added: 0, removed: 0 };
		for (const edit of edits) {
			const patch = edit.details?.patch;
			const lines = typeof patch === "string" ? fileChanges(patch) : undefined;
			if (lines) {
				totals.added += lines.added;
				totals.removed += lines.removed;
			}
		}
		return (
			<div
				role="dialog"
				aria-label="File changes"
				className="mx-2 mb-2 min-h-0 flex-1 space-y-3 overflow-auto rounded-2xl border border-border bg-card/50 p-3 sm:p-4"
			>
				<header className="space-y-1">
					<h2 className="text-lg font-semibold tracking-[-0.025em]">Changes</h2>
					<div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground tabular-nums">
						{files.size === 1 ? "1 file changed" : `${files.size} files changed`}
						{totals.added + totals.removed > 0 && (
							<>
								<span className="text-success">+{totals.added}</span>
								<span className="text-destructive">−{totals.removed}</span>
							</>
						)}
					</div>
				</header>
				{checks.length > 0 && (
					<section aria-label="Checks this turn" className="rounded-xl border border-border bg-background/60">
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
											? "Failed"
											: passed
												? "Passed"
												: check.status === "done"
													? "No result"
													: check.status.replaceAll("_", " ")}
									</Badge>
								</div>
							);
						})}
					</section>
				)}
				{edits.map(renderRow)}
			</div>
		);
	},
};
