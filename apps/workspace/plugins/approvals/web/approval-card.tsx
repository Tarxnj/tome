import { useLabels } from "@/lib/language";
import {
	APP_SIGN_IN_SCOPE,
	type ApprovalDecision,
	type ApprovalRequest,
	approvalDetails,
	approvalPhrase,
	requiresSingleApproval,
} from "@tome/shared";
import { ToolText } from "../../tools/web/tool-text";
import { Shield01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { cn } from "@/lib/class-names";
import { Button } from "@/components/ui/primitives";

const fileActions = new Map<string, "save" | "edit" | "send">([
	["write", "save"],
	["edit", "edit"],
	["send_file", "send"],
]);

const DECISIONS: ReadonlyArray<{
	key: string;
	decision: ApprovalDecision;
	label: "Allow once" | "Allow in this chat" | "Always allow for this agent" | "Decline";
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

const AppRequest = lazy(() => import("../../connections/web/app-request"));

export function ApprovalCard(props: ApprovalProps) {
	const t = useLabels();

	if (props.approval.scope === APP_SIGN_IN_SCOPE)
		return (
			<Suspense fallback={<p role="status">{t("Checking app access…")}</p>}>
				<AppRequest {...props} />
			</Suspense>
		);
	return <ToolApproval {...props} />;
}

export type ApprovalProps = {
	approval: ApprovalRequest;
	onDecide: (approvalId: string, decision: ApprovalDecision) => Promise<void> | void;
	enableShortcuts?: boolean;
	className?: string;
};

function ToolApproval({ approval, onDecide, enableShortcuts = false, className }: ApprovalProps) {
	const t = useLabels();

	const [expanded, setExpanded] = useState(false);
	const [busy, setBusy] = useState<ApprovalDecision | null>(null);
	const [error, setError] = useState<string | null>(null);
	const scopeDetails = useRef<HTMLDetailsElement>(null);
	const busyRef = useRef(false);
	const onDecideRef = useRef(onDecide);
	onDecideRef.current = onDecide;

	const once = requiresSingleApproval(approval.scope);
	const action = fileActions.get(approval.toolName);
	const fileScope = !once && action && approval.scope !== "*" ? approval.scope : undefined;
	const previewArgs = Object.fromEntries(
		Object.entries(approval.args)
			.filter(([key]) => !key.startsWith("__"))
			.map(([key, value]) => [key, fileScope && (key === "path" || key === "file_path") ? fileScope : value]),
	);
	const path = typeof previewArgs.path === "string" ? previewArgs.path : "";
	const codeFields: Record<string, string> = { Command: "command.sh", Content: path, Code: "script.js" };
	const edits = approval.toolName === "edit" ? proposedEdits(previewArgs.edits) : undefined;
	const target = action && path.trim() ? path : undefined;
	const details = approvalDetails({
		...previewArgs,
		...(edits && { edits: undefined }),
		...(target && { path: undefined }),
	});
	const fullDetails = Object.entries(approval.args).filter(([key]) => !key.startsWith("__"));
	const showFull =
		Boolean(edits) ||
		Boolean(fileScope) ||
		fullDetails.some(([, value]) => String(typeof value === "string" ? value : JSON.stringify(value)).length > 260);
	const phrase =
		target && action ? t(action) : approvalPhrase(approval.toolName, once ? "*" : approval.scope, previewArgs, t);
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
			const target = e.target;
			if (
				!(target instanceof Element) ||
				target.closest("input, textarea, select, canvas, .xterm") ||
				(target instanceof HTMLElement && target.isContentEditable)
			)
				return;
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
				aria-keyshortcuts={enableShortcuts ? item.key : undefined}
				className="max-md:min-h-10"
				key={item.decision}
				onClick={() => void submit(item.decision)}
				size="sm"
				variant={item.variant}
			>
				<span>{busy === item.decision ? t("Working…") : t(item.label)}</span>
				{enableShortcuts && (
					<span
						aria-hidden="true"
						className="hidden md:inline ml-1 rounded bg-black/10 dark:bg-white/10 px-1 py-0.5 text-[10px] font-mono opacity-75"
					>
						{item.key}
					</span>
				)}
			</Button>
		);
	}
	return (
		<div
			className={cn("rounded-2xl border border-border bg-card p-3 shadow-xs space-y-2", className)}
			data-slot="approval-card"
		>
			<div className="flex items-start gap-2">
				<HugeiconsIcon icon={Shield01Icon} size={16} className="mt-0.5 shrink-0 text-warning" />
				<div className="min-w-0 flex-1 space-y-0.5">
					<h3 className="text-sm font-medium text-foreground [overflow-wrap:anywhere]">
						{t("{agent} wants to {action}", { agent: approval.agentName, action: phrase })}
						{target && (
							<>
								{" "}
								<bdi className="font-mono text-[13px] whitespace-pre-wrap">{target}</bdi>
							</>
						)}
					</h3>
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
				<section aria-label={t("Proposed replacements")} className="file-preview space-y-1.5">
					<div className="text-xs font-medium text-muted-foreground">{t("Proposed replacements")}</div>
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
					<summary className="w-fit cursor-pointer font-medium">{t("Full arguments")}</summary>
					<pre className="mt-2 max-h-52 overflow-auto whitespace-pre-wrap rounded-md bg-secondary p-2 text-[11px] [overflow-wrap:anywhere]">
						{expanded && (
							<ToolText path="args.json" text={JSON.stringify(Object.fromEntries(fullDetails), null, 2)} />
						)}
					</pre>
				</details>
			)}
			{!once && (
				<details ref={scopeDetails} className="text-xs text-muted-foreground">
					<summary className="w-fit cursor-pointer font-medium">{t("What will my approval cover?")}</summary>
					<p className="mt-1.5">
						{t("Allow once approves this request. A chat or standing approval covers")}{" "}
						<strong>{approval.toolName}</strong> {t("for")} {approval.agentName} {t("within")}{" "}
						<code className="break-all">
							{approval.scope.startsWith("bash:sha256:") || approval.scope.startsWith("powershell:sha256:")
								? t("this exact command")
								: approval.scope.startsWith("codemode:sha256:")
									? t("this exact script")
									: approval.scope === "*"
										? t("any request to this tool")
										: approval.scope}
						</code>
						{t(". You can remove saved rules in Approvals.")}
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

			<div className="sticky bottom-0 flex flex-wrap items-center justify-end gap-2 bg-card py-1">
				{ONE_TIME_DECISIONS.toReversed().map(choice)}
			</div>
		</div>
	);
}
