import { ShortcutFiles } from "./shortcut-files";
import { useLabels } from "@/lib/language";
import { useId, useLayoutEffect, useRef, useState } from "react";
import { Cancel01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import {
	isCompositionKey,
	captureShortcut,
	formatShortcut,
	maxShortcutBindings,
	shortcutActions,
	shortcutBindings,
	shortcutDefinition,
	type ShortcutAction,
	type ShortcutBinding,
	type ShortcutPlatform,
	type ShortcutProblem,
} from "@tome/shared";
import { useShortcuts } from "@/lib/use-shortcuts";
import { Button, Input, Modal } from "./ui/primitives";

type Editing =
	| { kind: "idle" }
	| { kind: "reset" }
	| {
			kind: "record";
			id: ShortcutAction;
			add: boolean;
			first?: string;
			binding?: string;
	  };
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
	platform,
	change,
	finish,
	error,
}: {
	editing: Extract<Editing, { kind: "record" }>;
	platform: ShortcutPlatform;
	change: (value: Editing) => void;
	finish: (binding: string) => void;
	error: string | undefined;
}) {
	const t = useLabels();
	const input = useRef<HTMLInputElement>(null);
	const [physical, setPhysical] = useState(false);
	const hint = useId();
	useLayoutEffect(() => {
		input.current?.focus();
	}, []);
	return (
		<div
			className="mt-3 flex w-full flex-wrap items-center gap-1.5"
			data-shortcut-recorder
			onKeyDownCapture={(event) => {
				if (isCompositionKey(event.nativeEvent)) {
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
				className="min-h-11 min-w-0 flex-[1_1_16rem] text-base sm:text-sm"
				dir="ltr"
				placeholder={t("Press shortcut keys")}
				value={
					editing.binding
						? formatShortcut(editing.binding, platform)
						: editing.first
							? `${formatShortcut(editing.first, platform)} → …`
							: ""
				}
				onKeyDown={(event) => {
					if (isCompositionKey(event.nativeEvent)) return;
					if (event.key === "Tab") return;
					const binding = captureShortcut(event.nativeEvent, platform, false, physical ? "physical" : "character");
					event.preventDefault();
					event.stopPropagation();
					if (!binding) return;
					change({ ...editing, binding: editing.first ? `${editing.first} ${binding}` : binding });
				}}
			/>
			<Button
				size="sm"
				className="min-h-11"
				variant="outline"
				disabled={!editing.first && !editing.binding}
				onClick={() => {
					const { id, add, first, binding } = editing;
					if (first) change({ kind: "record", id, add, binding: first });
					else if (binding) change({ kind: "record", id, add, first: binding });
					input.current?.focus();
				}}
			>
				{t(editing.first ? "Remove step" : "Add step")}
			</Button>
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
			<label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm">
				<input
					type="checkbox"
					checked={physical}
					onChange={() => {
						setPhysical(!physical);
						change({ kind: "record", id: editing.id, add: editing.add });
						input.current?.focus();
					}}
					className="size-4 accent-primary"
				/>
				{t("Use physical keys")}
			</label>
			<p className="w-full text-xs text-muted-foreground" id={hint}>
				{t(editing.first ? "Press the second step. Escape cancels." : "Press a shortcut. Escape cancels.")}
			</p>
			{error && (
				<p className="w-full text-xs text-destructive" role="alert" id={`${hint}-error`}>
					{error}
				</p>
			)}
		</div>
	);
}

function searchable(text: string) {
	return text
		.trim()
		.toLowerCase()
		.replace(/\s*\+\s*/g, "+")
		.replace(/\s*→\s*/g, " ");
}

export function ShortcutList() {
	const t = useLabels();
	const shortcuts = useShortcuts();
	const [editing, setEditing] = useState<Editing>({ kind: "idle" });
	const [query, setQuery] = useState("");
	const search = useRef<HTMLInputElement>(null);
	const [status, setStatus] = useState("");
	const [failure, setFailure] = useState<{ id: ShortcutAction; problem: ShortcutProblem }>();
	const trigger = useRef<HTMLButtonElement>(null);
	const buttons = useRef(new Map<ShortcutAction, HTMLButtonElement>());
	function choices(id: ShortcutAction) {
		return shortcutBindings(
			id,
			shortcuts.fields[id]?.source === "personal" ? shortcuts.portable : shortcuts.overrides,
		);
	}
	const term = searchable(query);
	const visible = shortcutActions.filter(({ id, label, group }) => {
		if (!term || (editing.kind === "record" && editing.id === id)) return true;
		const names = [id, label, t(label), group, t(group)].join(" ").toLowerCase();
		return (
			term.split(/\s+/).every((word) => names.includes(word)) ||
			choices(id).some(
				(key) =>
					searchable(key).includes(term) || searchable(formatShortcut(key, shortcuts.platform)).includes(term),
			)
		);
	});
	useLayoutEffect(() => {
		if (editing.kind === "record" && shortcuts.fields[editing.id]?.locked) {
			setEditing({ kind: "idle" });
			setFailure(undefined);
		}
	}, [editing, shortcuts.fields]);
	function change(next: Editing) {
		setEditing(next);
		if (next.kind === "record") setFailure(undefined);
		if (next.kind === "idle") (term ? search.current : trigger.current)?.focus();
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
	function save(id: ShortcutAction, binding: ShortcutBinding | undefined) {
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
	function row({ id }: (typeof shortcutActions)[number]) {
		const action = shortcutDefinition(id);
		const label = t(action.label);
		const field = shortcuts.fields[id];
		const keys = choices(id);
		const active = shortcuts.bindings(id);
		const recording = !field?.locked && editing.kind === "record" && editing.id === id ? editing : undefined;
		const choice = (key: string) => (recording?.add ? [...keys, key] : key);
		let issue = failure?.id === id ? failure.problem : undefined;
		if (recording?.binding) {
			const candidate = shortcuts.preview(id, choice(recording.binding));
			if (candidate.kind !== "valid") issue = candidate;
		} else if (!recording && field?.conflict) {
			issue ??= { kind: "conflict", action: field.conflict };
		}
		function recordButton(add: boolean) {
			return (
				<Button
					size="sm"
					variant="ghost"
					className="min-h-11 px-2"
					ref={
						add
							? undefined
							: (node) => {
									if (node) buttons.current.set(id, node);
									else buttons.current.delete(id);
								}
					}
					aria-label={t(add ? "Add {action} shortcut" : "Change {action} shortcut", { action: label })}
					onClick={(event) => {
						trigger.current = event.currentTarget;
						setStatus("");
						change({ kind: "record", id, add });
					}}
				>
					{t(add ? "Add" : "Change")}
				</Button>
			);
		}
		return (
			<div className="min-w-0 px-3.5 py-3 text-xs" key={id}>
				<div className="flex flex-wrap items-center gap-2">
					<span className="min-w-0 basis-36 flex-1 text-foreground">{label}</span>
					<span className="flex min-w-0 max-w-full flex-wrap items-center gap-1">
						{keys.length ? (
							keys.map((key) => {
								const text = formatShortcut(key, shortcuts.platform);
								return (
									<span
										key={key}
										className="inline-flex max-w-full items-center rounded border border-border bg-secondary"
									>
										<kbd
											dir="ltr"
											data-inactive={!active.includes(key) || undefined}
											className="min-w-0 px-1.5 py-1 font-mono text-[.6875rem] [overflow-wrap:anywhere] data-[inactive]:text-muted-foreground data-[inactive]:line-through"
										>
											{text}
										</kbd>
										{keys.length > 1 && !field?.locked && !action.fixed && (
											<Button
												size="icon-sm"
												className="size-11 text-muted-foreground sm:pointer-fine:size-7"
												variant="ghost"
												aria-label={t("Remove {shortcut} from {action}", { shortcut: text, action: label })}
												onClick={() =>
													save(
														id,
														keys.filter((item) => item !== key),
													)
												}
											>
												<HugeiconsIcon icon={Cancel01Icon} size={14} />
											</Button>
										)}
									</span>
								);
							})
						) : (
							<span className="text-muted-foreground">{t("Not assigned")}</span>
						)}
					</span>
					{field?.locked ? (
						<span className="text-muted-foreground" data-setting-source="policy">
							{t("Managed by {administrator}", {
								administrator: shortcuts.administrator ?? t("your administrator"),
							})}
						</span>
					) : action.fixed ? (
						<span className="text-muted-foreground">{t("Built in")}</span>
					) : (
						<div className="ms-auto flex min-w-0 max-w-full flex-wrap items-center gap-1">
							{recordButton(false)}
							{keys.length > 0 && keys.length < maxShortcutBindings && recordButton(true)}
							{keys.length > 0 && (
								<Button
									size="sm"
									variant="ghost"
									className="min-h-11 px-2"
									aria-label={t("Disable {action} shortcut", { action: label })}
									onClick={() => save(id, null)}
								>
									{t("Disable")}
								</Button>
							)}
							{Object.hasOwn(shortcuts.portable, id) && (
								<Button
									size="sm"
									variant="ghost"
									className="min-h-11 px-2"
									aria-label={t("Reset {action} shortcut", { action: label })}
									onClick={() => save(id, undefined)}
								>
									{t("Reset")}
								</Button>
							)}
						</div>
					)}
				</div>
				{field?.blockedBy && (
					<p className="pt-1 text-muted-foreground">
						{t("Blocked by {action}.", { action: t(shortcutDefinition(field.blockedBy).label) })}
					</p>
				)}
				{(field?.source === "installation" || field?.source === "policy-default") && (
					<p className="pt-1 text-muted-foreground">
						{t(field.source === "installation" ? "Installation default" : "Administrator default")}
					</p>
				)}
				{recording && (
					<Recorder
						key={recording.add ? "add" : "replace"}
						editing={recording}
						platform={shortcuts.platform}
						change={change}
						finish={(key) => save(id, choice(key))}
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
					disabled={!Object.keys(shortcuts.portable).length}
					onClick={(event) => {
						trigger.current = event.currentTarget;
						setEditing({ kind: "reset" });
					}}
				>
					{t("Restore default shortcuts")}
				</Button>
				{editing.kind === "idle" && (
					<ShortcutFiles
						shortcuts={shortcuts}
						saved={(persisted) => {
							setFailure(undefined);
							setStatus(
								persisted
									? t("Shortcuts imported.")
									: t("Changes apply now, but this browser could not save them."),
							);
						}}
					/>
				)}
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
			<Input
				ref={search}
				type="search"
				className="min-h-11 text-base sm:text-sm"
				aria-label={t("Find a shortcut")}
				placeholder={t("Find a shortcut")}
				value={query}
				readOnly={editing.kind === "record"}
				onChange={(event) => {
					setStatus("");
					setQuery(event.target.value);
				}}
				onKeyDown={(event) => {
					if (!query || isCompositionKey(event.nativeEvent)) return;
					if (event.key === "Escape") {
						event.preventDefault();
						event.stopPropagation();
						setQuery("");
					} else if (event.key === "Enter" && term && editing.kind === "idle") {
						event.preventDefault();
						const first = visible.find(({ id }) => buttons.current.has(id));
						if (first) buttons.current.get(first.id)?.click();
					}
				}}
			/>
			<p role="status" className="text-xs text-muted-foreground empty:hidden">
				{visible.length ? status : t("No matching shortcuts.")}
			</p>
			{[...new Set(visible.map((action) => action.group))].map((group) => (
				<section className="min-w-0 space-y-2" aria-label={t(group)} key={group}>
					<h2 className="text-xs font-semibold text-muted-foreground">{t(group)}</h2>
					<div className="divide-y divide-border rounded-xl border border-border bg-card">
						{visible.filter((action) => action.group === group).map(row)}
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
