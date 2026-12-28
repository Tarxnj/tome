import { useLabels } from "@/lib/language";
import { useId, useLayoutEffect, useRef, useState } from "react";
import {
	captureShortcut,
	formatShortcut,
	shortcutActions,
	shortcutBindings,
	shortcutChange,
	shortcutConflict,
	shortcutDefinition,
	type ShortcutAction,
	type ShortcutProblem,
} from "@/lib/keyboard-shortcuts";
import { useShortcuts } from "@/lib/use-shortcuts";
import { Button, Input, Modal } from "./ui/primitives";

type Editing = { kind: "idle" } | { kind: "reset" } | { kind: "record"; id: ShortcutAction; binding?: string };
export function ShortcutsModal({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
	const t = useLabels();
	return (
		<Modal
			description={t("Quick keyboard shortcuts for navigating tome, searching history, and approving actions.")}
			onOpenChange={onOpenChange}
			open={open}
			title={t("Keyboard shortcuts")}
		>
			<ShortcutList />
		</Modal>
	);
}

function Recorder({
	editing,
	change,
	finish,
	error,
}: {
	editing: Extract<Editing, { kind: "record" }>;
	change: (value: Editing) => void;
	finish: (binding: string) => void;
	error: string | undefined;
}) {
	const t = useLabels();
	const shortcuts = useShortcuts();
	const input = useRef<HTMLInputElement>(null);
	const hint = useId();
	useLayoutEffect(() => {
		input.current?.focus();
	}, []);
	return (
		<div
			className="mt-3 flex w-full flex-wrap items-center gap-2"
			data-shortcut-recorder
			onKeyDownCapture={(event) => {
				if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) {
					event.stopPropagation();
					return;
				}
				if (event.key === "Escape") {
					event.preventDefault();
					event.stopPropagation();
					change({ kind: "idle" });
				}
			}}
		>
			<Input
				ref={input}
				aria-label={t("Record shortcut")}
				readOnly
				aria-invalid={!!error || undefined}
				aria-describedby={error ? `${hint} ${hint}-error` : hint}
				className="min-h-11 min-w-0 basis-32 flex-1 text-base sm:text-sm"
				placeholder={t("Press shortcut keys")}
				value={editing.binding ? formatShortcut(editing.binding, shortcuts.platform) : ""}
				onKeyDown={(event) => {
					if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
					if (event.key === "Tab") return;
					const binding = captureShortcut(event.nativeEvent, shortcuts.platform);
					event.preventDefault();
					event.stopPropagation();
					if (!binding) return;
					change({ kind: "record", id: editing.id, binding });
				}}
			/>
			<Button
				type="button"
				size="sm"
				className="min-h-11"
				disabled={!editing.binding || !!error}
				onClick={() => {
					if (editing.binding) finish(editing.binding);
				}}
			>
				{t("Save shortcut")}
			</Button>
			<Button type="button" size="sm" variant="ghost" className="min-h-11" onClick={() => change({ kind: "idle" })}>
				{t("Cancel")}
			</Button>
			<p className="w-full text-xs text-muted-foreground" id={hint}>
				{t("Press a shortcut. Escape cancels.")}
			</p>
			{error && (
				<p className="w-full text-xs text-destructive" role="alert" id={`${hint}-error`}>
					{error}
				</p>
			)}
		</div>
	);
}

export function ShortcutList() {
	const t = useLabels();
	const shortcuts = useShortcuts();
	const [editing, setEditing] = useState<Editing>({ kind: "idle" });
	const [status, setStatus] = useState("");
	const [failure, setFailure] = useState<{ id: ShortcutAction; problem: ShortcutProblem }>();
	const trigger = useRef<HTMLButtonElement>(null);
	const buttons = useRef(new Map<ShortcutAction, HTMLButtonElement>());
	function change(next: Editing) {
		setEditing(next);
		if (next.kind === "record") setFailure(undefined);
		if (next.kind === "idle") trigger.current?.focus();
	}
	function problemText(problem: ShortcutProblem) {
		return problem.kind === "conflict"
			? t("Already used by {action}. Change that shortcut first.", {
					action: t(shortcutDefinition(problem.action).label),
				})
			: t(
					problem.kind === "reserved"
						? "This key is reserved for text editing, your browser or system."
						: "Choose a shortcut with Ctrl, Cmd or Alt.",
				);
	}
	function save(id: ShortcutAction, binding: string | null | undefined) {
		trigger.current = buttons.current.get(id) ?? null;
		const result = shortcuts.change(id, binding);
		if (result.kind !== "valid") {
			setFailure({ id, problem: result });
			return;
		}
		setFailure(undefined);
		setStatus(
			result.persisted
				? t(binding === null ? "Shortcut disabled." : binding === undefined ? "Shortcut reset." : "Shortcut saved.")
				: t("Changes apply now, but this browser could not save them."),
		);
		change({ kind: "idle" });
	}
	return (
		<div className="min-w-0 space-y-5">
			<div className="flex flex-wrap items-start gap-3">
				<p className="min-w-0 basis-40 flex-1 text-sm text-muted-foreground">
					{t("Shortcuts apply on this device. Changes take effect when you save.")}
				</p>
				<Button
					type="button"
					variant="outline"
					size="sm"
					className="min-h-11"
					disabled={!Object.keys(shortcuts.overrides).length}
					onClick={(event) => {
						trigger.current = event.currentTarget;
						setEditing({ kind: "reset" });
					}}
				>
					{t("Restore default shortcuts")}
				</Button>
			</div>
			{editing.kind === "reset" && (
				<div className="space-y-3 rounded-lg border border-border p-3">
					<p className="text-sm">{t("Restore all default shortcuts on this device?")}</p>
					<div className="flex flex-wrap gap-2">
						<Button
							type="button"
							size="sm"
							className="min-h-11"
							onClick={() => {
								const saved = shortcuts.reset();
								trigger.current = buttons.current.get("palette") ?? null;
								setFailure(undefined);
								setStatus(
									t(
										saved
											? "Shortcuts restored."
											: "Changes apply now, but this browser could not save them.",
									),
								);
								change({ kind: "idle" });
							}}
						>
							{t("Restore shortcuts")}
						</Button>
						<Button
							type="button"
							variant="ghost"
							size="sm"
							className="min-h-11"
							onClick={() => change({ kind: "idle" })}
						>
							{t("Cancel")}
						</Button>
					</div>
				</div>
			)}
			<p role="status" className="text-xs text-muted-foreground empty:hidden">
				{status}
			</p>
			{[...new Set(shortcutActions.map((action) => action.group))].map((group) => (
				<section className="min-w-0 space-y-2" aria-label={t(group)} key={group}>
					<h2 className="text-xs font-semibold text-muted-foreground">{t(group)}</h2>
					<div className="divide-y divide-border rounded-xl border border-border bg-card">
						{shortcutActions
							.filter((action) => action.group === group)
							.map((action) => {
								const definition = shortcutDefinition(action.id);
								const binding = shortcutBindings(action.id, shortcuts.overrides);
								const conflict = binding
									.map((key) => shortcutConflict(action.id, key, shortcuts.overrides, shortcuts.platform))
									.find(Boolean);
								const recording = editing.kind === "record" && editing.id === action.id ? editing : undefined;
								const candidate = recording?.binding
									? shortcutChange(action.id, recording.binding, shortcuts.overrides, shortcuts.platform)
									: undefined;
								const issue =
									candidate && candidate.kind !== "valid"
										? candidate
										: failure?.id === action.id
											? failure.problem
											: conflict
												? { kind: "conflict" as const, action: conflict }
												: undefined;
								return (
									<div className="min-w-0 px-3.5 py-3 text-xs" key={action.id}>
										<div className="flex flex-wrap items-center gap-2">
											<span className="min-w-0 basis-36 flex-1 text-foreground">{t(action.label)}</span>
											<span className="flex min-w-0 flex-wrap gap-1">
												{binding.length ? (
													binding.map((key) => (
														<kbd
															className="rounded border border-border bg-secondary px-1.5 py-1 font-mono text-[.6875rem] text-foreground"
															key={key}
														>
															{formatShortcut(key, shortcuts.platform)}
														</kbd>
													))
												) : (
													<span className="text-muted-foreground">{t("Not assigned")}</span>
												)}
											</span>
											{definition.fixed ? (
												<span className="text-muted-foreground">{t("Built in")}</span>
											) : (
												<div className="ml-auto flex min-w-0 max-w-full flex-wrap items-center gap-1">
													<Button
														type="button"
														size="sm"
														variant="ghost"
														className="min-h-11 px-2"
														ref={(node) => {
															if (node) buttons.current.set(action.id, node);
															else buttons.current.delete(action.id);
														}}
														aria-label={t("Change {action} shortcut", { action: t(action.label) })}
														onClick={(event) => {
															trigger.current = event.currentTarget;
															setFailure(undefined);
															setStatus("");
															change({ kind: "record", id: action.id });
														}}
													>
														{t("Change")}
													</Button>
													{binding.length > 0 && (
														<Button
															type="button"
															size="sm"
															variant="ghost"
															className="min-h-11 px-2"
															aria-label={t("Disable {action} shortcut", { action: t(action.label) })}
															onClick={() => save(action.id, null)}
														>
															{t("Disable")}
														</Button>
													)}
													{Object.hasOwn(shortcuts.overrides, action.id) && (
														<Button
															type="button"
															size="sm"
															variant="ghost"
															className="min-h-11 px-2"
															aria-label={t("Reset {action} shortcut", { action: t(action.label) })}
															onClick={() => save(action.id, undefined)}
														>
															{t("Reset")}
														</Button>
													)}
												</div>
											)}
										</div>
										{recording && (
											<Recorder
												key={action.id}
												editing={recording}
												change={change}
												finish={(binding) => save(action.id, binding)}
												error={issue ? problemText(issue) : undefined}
											/>
										)}
										{issue && !recording && (
											<p role="alert" className="mt-2 text-xs text-destructive">
												{problemText(issue)}
											</p>
										)}
									</div>
								);
							})}
					</div>
					{group === "Approvals" && (
						<p className="text-xs text-muted-foreground">
							{t(
								"Approval keys apply to the first pending request outside text fields. Keys 2 and 3 require expanded approval options.",
							)}
						</p>
					)}
				</section>
			))}
			<p className="text-xs text-muted-foreground">
				{t("Conflicting shortcuts stay inactive until you change or reset them.")}
			</p>
		</div>
	);
}
