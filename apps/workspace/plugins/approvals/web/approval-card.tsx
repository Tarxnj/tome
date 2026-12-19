import {
	type ApprovalDecision,
	type ApprovalRequest,
	approvalDetails,
	approvalPhrase,
	requiresSingleApproval,
} from "@tome/shared";
import { ToolText } from "../../tools/web/tool-text";
import { Shield01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useCallback, useEffect, useRef, useState } from "react";
import { cn } from "@/lib/class-names";
import { Button } from "@/components/ui/primitives";

const DECISIONS: ReadonlyArray<{
	key: string;
	decision: ApprovalDecision;
	label: string;
	variant: "default" | "outline" | "destructive";
}> = [
	{ key: "1", decision: "allow_once", label: "Allow once", variant: "default" },
	{ key: "2", decision: "allow_conversation", label: "Allow in this chat", variant: "outline" },
	{ key: "3", decision: "allow_always", label: "Always allow for this agent", variant: "outline" },
	{ key: "4", decision: "deny", label: "Decline", variant: "destructive" },
];
const ONE_TIME_DECISIONS = DECISIONS.filter((item) => item.decision === "allow_once" || item.decision === "deny");

function proposedEdits(value: unknown) {
	if (!Array.isArray(value) || !value.length) return;
	const edits: { oldText: string; newText: string }[] = [];
	for (const edit of value) {
		if (typeof edit?.oldText !== "string" || typeof edit.newText !== "string") return;
		edits.push({ oldText: edit.oldText, newText: edit.newText });
	}
	return edits;
}

export function ApprovalCard({
	approval,
	onDecide,
	enableShortcuts = false,
	className,
}: {
	approval: ApprovalRequest;
	onDecide: (approvalId: string, decision: ApprovalDecision) => Promise<void> | void;
	enableShortcuts?: boolean;
	className?: string;
}) {
	const [expanded, setExpanded] = useState(false);
	const [busy, setBusy] = useState<ApprovalDecision | null>(null);
	const [error, setError] = useState<string | null>(null);
	const scopeDetails = useRef<HTMLDetailsElement>(null);
	const busyRef = useRef(false);
	const onDecideRef = useRef(onDecide);
	onDecideRef.current = onDecide;

	const once = requiresSingleApproval(approval.scope);
	const fileScope =
		!once && ["write", "edit", "send_file"].includes(approval.toolName) && approval.scope !== "*"
			? approval.scope
			: undefined;
	const previewArgs = Object.fromEntries(
		Object.entries(approval.args)
			.filter(([key]) => !key.startsWith("__"))
			.map(([key, value]) => [key, fileScope && (key === "path" || key === "file_path") ? fileScope : value]),
	);
	const path = typeof previewArgs.path === "string" ? previewArgs.path : "";
	const codeFields: Record<string, string> = { Command: "command.sh", Content: path, Code: "script.js" };
	const edits = approval.toolName === "edit" ? proposedEdits(previewArgs.edits) : undefined;
	const details = approvalDetails(edits ? { ...previewArgs, edits: undefined } : previewArgs);
	const fullDetails = Object.entries(approval.args).filter(([key]) => !key.startsWith("__"));
	const showFull =
		Boolean(edits) ||
		Boolean(fileScope) ||
		fullDetails.some(([, value]) => String(typeof value === "string" ? value : JSON.stringify(value)).length > 260);
	const phrase = approvalPhrase(approval.toolName, once ? "*" : approval.scope, previewArgs);
	const decisions = once ? ONE_TIME_DECISIONS : DECISIONS;

	const submit = useCallback(
		async (decision: ApprovalDecision) => {
			if (busyRef.current) return;
			busyRef.current = true;
			setBusy(decision);
			setError(null);
			try {
				await onDecideRef.current(approval.id, decision);
			} catch (err) {
				setError(err instanceof Error ? err.message : String(err));
			} finally {
				busyRef.current = false;
				setBusy(null);
			}
		},
		[approval.id],
	);

	useEffect(() => {
		if (!enableShortcuts) return;
		const onKey = (e: KeyboardEvent) => {
			if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || e.repeat) return;
			const target = e.target as HTMLElement | null;
			const tag = target?.tagName;
			if (
				tag === "INPUT" ||
				tag === "TEXTAREA" ||
				tag === "SELECT" ||
				tag === "CANVAS" ||
				target?.isContentEditable ||
				target?.closest(".xterm")
			) {
				return;
			}
			if (document.querySelector('[role="dialog"]')) return;
			const found = decisions.find((d) => d.key === e.key);
			if (found && (ONE_TIME_DECISIONS.includes(found) || scopeDetails.current?.open)) {
				e.preventDefault();
				void submit(found.decision);
			}
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [enableShortcuts, submit, decisions]);

	function choice(item: (typeof DECISIONS)[number]) {
		return (
			<Button
				disabled={busy !== null}
				key={item.decision}
				onClick={() => void submit(item.decision)}
				size="sm"
				variant={item.variant}
			>
				<span>{busy === item.decision ? "Working…" : item.label}</span>
				{enableShortcuts && (
					<kbd className="hidden md:inline ml-1 rounded bg-black/10 dark:bg-white/10 px-1 py-0.5 text-[10px] font-mono opacity-75">
						{item.key}
					</kbd>
				)}
			</Button>
		);
	}
	return (
		<div
			className={cn("rounded-xl border border-warning/40 bg-card p-3 shadow-xs space-y-2", className)}
			data-slot="approval-card"
		>
			<div className="flex items-start gap-3">
				<div className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg bg-warning/14 text-warning">
					<HugeiconsIcon icon={Shield01Icon} size={16} />
				</div>
				<div className="min-w-0 flex-1 space-y-0.5">
					{enableShortcuts && <h3 className="text-xs font-semibold text-warning">Needs you</h3>}
					<div className="text-sm font-medium text-foreground [overflow-wrap:anywhere]">
						{approval.agentName} wants to {phrase}
					</div>
					<div className="whitespace-pre-wrap break-words text-xs text-muted-foreground">{approval.reason}</div>
				</div>
			</div>

			{details.length > 0 && (
				<div className="rounded-lg border border-border bg-secondary/40 px-3 py-2 space-y-1.5 text-xs">
					{details.map((row) => (
						<div className="grid grid-cols-[minmax(55px,90px)_minmax(0,1fr)] gap-2" key={row.label}>
							<span className="font-medium text-muted-foreground">{row.label}</span>
							<span className="file-preview font-mono text-[11px] text-foreground break-all whitespace-pre-wrap">
								<ToolText text={row.value} path={codeFields[row.label] ?? ""} />
							</span>
						</div>
					))}
				</div>
			)}

			{edits && (
				<section aria-label="Proposed replacements" className="file-preview space-y-1.5">
					<div className="text-xs font-medium text-muted-foreground">Proposed replacements</div>
					<div className="max-h-52 overflow-auto rounded-lg border border-border divide-y divide-border">
						{edits.map(({ oldText, newText }) => (
							<div key={oldText} className="font-mono text-xs">
								<div className="flex gap-2 bg-destructive/10 px-2 py-1">
									<span className="select-none text-destructive">−</span>
									<code className="whitespace-pre-wrap [overflow-wrap:anywhere]">
										<ToolText text={oldText} path={path} />
									</code>
								</div>
								<div className="flex gap-2 bg-success/10 px-2 py-1">
									<span className="select-none text-success">+</span>
									<code className="whitespace-pre-wrap [overflow-wrap:anywhere]">
										<ToolText text={newText} path={path} />
									</code>
								</div>
							</div>
						))}
					</div>
				</section>
			)}
			{showFull && (
				<details
					className="file-preview text-xs text-muted-foreground"
					onToggle={(event) => setExpanded(event.currentTarget.open)}
				>
					<summary className="w-fit cursor-pointer font-medium">Full arguments</summary>
					<pre className="mt-2 max-h-52 overflow-auto whitespace-pre-wrap rounded-md bg-secondary p-2 text-[11px] [overflow-wrap:anywhere]">
						{expanded && (
							<ToolText path="args.json" text={JSON.stringify(Object.fromEntries(fullDetails), null, 2)} />
						)}
					</pre>
				</details>
			)}
			{!once && (
				<details ref={scopeDetails} className="text-xs text-muted-foreground">
					<summary className="w-fit cursor-pointer font-medium">What will my approval cover?</summary>
					<p className="mt-1.5">
						Allow once approves this request. A chat or standing approval covers{" "}
						<strong>{approval.toolName}</strong> for {approval.agentName} within{" "}
						<code className="break-all">
							{approval.scope.startsWith("bash:sha256:")
								? "this exact command"
								: approval.scope.startsWith("codemode:sha256:")
									? "this exact script"
									: approval.scope === "*"
										? "any request to this tool"
										: approval.scope}
						</code>
						. You can remove saved rules in Approvals.
					</p>
					<div className="mt-3 flex flex-wrap gap-2">
						{decisions.filter((item) => !ONE_TIME_DECISIONS.includes(item)).map(choice)}
					</div>
				</details>
			)}
			{error && (
				<div role="alert" className="text-xs text-destructive">
					{error}
				</div>
			)}

			<div className="sticky -bottom-3 flex flex-wrap items-center justify-end gap-2 bg-card py-1">
				{ONE_TIME_DECISIONS.toReversed().map(choice)}
			</div>
		</div>
	);
}
