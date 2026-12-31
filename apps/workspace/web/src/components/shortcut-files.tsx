import { formatShortcut, shortcutBindings, shortcutDefinition } from "@tome/shared";
import { useId, useRef, useState } from "react";
import { downloadBlob } from "@/lib/downloads";
import { useLabels } from "@/lib/language";
import type { useShortcuts } from "@/lib/use-shortcuts";
import { Button } from "./ui/primitives";

type Shortcuts = ReturnType<typeof useShortcuts>;
type Row = ReturnType<Shortcuts["reviewImport"]>["rows"][number];

export function ShortcutFiles({ shortcuts, saved }: { shortcuts: Shortcuts; saved: (persisted: boolean) => void }) {
	const t = useLabels();
	const issueId = useId();
	const input = useRef<HTMLInputElement>(null);
	const trigger = useRef<HTMLButtonElement>(null);
	const [error, setError] = useState<"invalid" | "stale">();
	const [reading, setReading] = useState(false);
	const [review, setReview] = useState<{ file: unknown; skip: Set<string>; original: Shortcuts["personal"] }>();
	const plan = review && shortcuts.reviewImport(review.file, review.skip, review.original);
	const canApply = plan?.canApply;
	const fail = (reason: "invalid" | "stale" = "invalid") => {
		setError(reason);
		setReview(undefined);
	};
	async function read(file: File) {
		setError(undefined);
		setReview(undefined);
		if (!file.size || file.size > 16 * 1024) return fail();
		setReading(true);
		try {
			const data: unknown = JSON.parse(await file.text());
			const skip = new Set<string>();
			shortcuts.reviewImport(data, skip);
			setReview({ file: data, skip, original: shortcuts.personal });
		} catch {
			fail();
		} finally {
			setReading(false);
		}
	}
	function close() {
		setReview(undefined);
		trigger.current?.focus();
	}
	function apply() {
		if (!canApply) return;
		const persisted = plan.apply();
		if (persisted === undefined) return fail("stale");
		close();
		saved(persisted);
	}
	function issueText({ id, issue }: Row) {
		if (!issue) return undefined;
		switch (issue.kind) {
			case "locked":
				return id && shortcutDefinition(id).fixed
					? t("Built in")
					: t("Managed by {administrator}", { administrator: shortcuts.administrator ?? t("your administrator") });
			case "invalid":
				return t("Invalid shortcut");
			case "reserved":
				return t("This key is reserved for text editing, your browser or system.");
			case "conflict": {
				if (issue.action === id) return t("Duplicate shortcut");
				const action = t(shortcutDefinition(issue.action).label);
				return shortcuts.fields[issue.action]?.locked
					? t("Blocked by {action}.", { action })
					: t("Already used by {action}. Change that shortcut first.", { action });
			}
		}
	}
	function keys(row: Row) {
		if (row.binding === null || row.value === null) return t("Not assigned");
		if (row.binding === undefined || !row.id) {
			if (typeof row.value === "string") return row.value;
			if (Array.isArray(row.value) && row.value.every((key) => typeof key === "string"))
				return row.value.join(" / ");
			return undefined;
		}
		return shortcutBindings(row.id, { [row.id]: row.binding })
			.map((key) => formatShortcut(key, shortcuts.platform))
			.join(" / ");
	}
	return (
		<>
			<input
				hidden
				ref={input}
				type="file"
				accept=".json,application/json"
				aria-label={t("Import shortcuts")}
				onChange={(e) => {
					const file = e.target.files?.[0];
					e.target.value = "";
					if (file) void read(file);
				}}
			/>
			<Button
				ref={trigger}
				className="min-h-11"
				size="sm"
				disabled={reading}
				variant="outline"
				onClick={() => input.current?.click()}
			>
				{t("Import shortcuts")}
			</Button>
			<Button
				className="min-h-11"
				size="sm"
				variant="outline"
				onClick={() => {
					const body = JSON.stringify({ version: 1, bindings: shortcuts.portable }, null, 2);
					downloadBlob(new Blob([body], { type: "application/json" }), "tome-shortcuts.json");
				}}
			>
				{t("Export shortcuts")}
			</Button>
			{(error || (plan && !canApply && plan.rows.some((row) => row.issue))) && (
				<p role="alert" className="w-full text-sm text-destructive">
					{error === "stale"
						? t("Shortcuts changed during review. Import the file again.")
						: t("No shortcuts changed. Check the file for invalid, conflicting or managed bindings.")}
				</p>
			)}
			{review && plan && (
				<div className="w-full min-w-0 space-y-3 rounded-xl border border-border p-3">
					<p className="text-sm" role="status">
						{plan.replace
							? t(
									"Replace personal shortcuts on this device? Omitted actions return to their defaults. Managed shortcuts stay in place.",
								)
							: t("Only selected shortcuts will change.")}
					</p>
					<ul className="max-h-[40dvh] divide-y divide-border overflow-y-auto text-sm">
						{plan.rows.map((row, index) => {
							const action = row.id ? t(shortcutDefinition(row.id).label) : row.name;
							const issue = issueText(row);
							return (
								<li key={row.name} className="py-1">
									<label className="flex min-h-11 items-center gap-2">
										<input
											type="checkbox"
											className="size-4 shrink-0 accent-primary"
											aria-label={action}
											aria-describedby={issue ? `${issueId}-${index}` : undefined}
											disabled={!!issue}
											checked={!issue && !review.skip.has(row.name)}
											onChange={(event) => {
												const skip = new Set(review.skip);
												if (event.target.checked) skip.delete(row.name);
												else skip.add(row.name);
												setReview({ ...review, skip });
											}}
										/>
										<span className="flex min-w-0 flex-1 flex-wrap items-baseline justify-between gap-x-3 wrap-anywhere">
											<span>{action}</span>
											<span className="min-w-0 max-w-full font-mono text-xs" dir="ltr">
												{keys(row)}
											</span>
										</span>
									</label>
									{issue && (
										<p id={`${issueId}-${index}`} className="ms-6 mb-2 text-xs text-muted-foreground">
											{issue}
										</p>
									)}
								</li>
							);
						})}
					</ul>
					<div className="flex flex-wrap justify-end gap-2">
						<Button variant="ghost" size="sm" className="min-h-11" onClick={close}>
							{t("Cancel")}
						</Button>
						<Button size="sm" className="min-h-11" disabled={!canApply} onClick={apply}>
							{t("Apply shortcuts")}
						</Button>
					</div>
				</div>
			)}
		</>
	);
}
