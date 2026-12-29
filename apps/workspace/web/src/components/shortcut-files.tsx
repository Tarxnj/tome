import {
	readShortcutFile,
	type ShortcutOverrides,
	shortcutActions,
	formatShortcut,
	shortcutBindings,
} from "@tome/shared";
import { useRef, useState } from "react";
import { downloadBlob } from "@/lib/downloads";
import { useLabels } from "@/lib/language";
import type { useShortcuts } from "@/lib/use-shortcuts";
import { Button } from "./ui/primitives";

export function ShortcutFiles({
	shortcuts,
	saved,
}: {
	shortcuts: ReturnType<typeof useShortcuts>;
	saved: (persisted: boolean) => void;
}) {
	const t = useLabels();
	const input = useRef<HTMLInputElement>(null);
	const [error, setError] = useState(false);
	const [reading, setReading] = useState(false);
	const [review, setReview] = useState<ShortcutOverrides>();
	const fail = () => {
		setError(true);
		setReview(undefined);
	};
	async function read(file: File) {
		setError(false);
		setReview(undefined);
		if (!file.size || file.size > 16 * 1024) return fail();
		setReading(true);
		try {
			const incoming = readShortcutFile(JSON.parse(await file.text()));
			shortcuts.importBindings(incoming, false);
			setReview(incoming);
		} catch {
			fail();
		} finally {
			setReading(false);
		}
	}
	function apply() {
		if (!review) return;
		try {
			const persisted = shortcuts.importBindings(review, true);
			setReview(undefined);
			saved(persisted);
		} catch {
			fail();
		}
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
			{error && (
				<p role="alert" className="w-full text-sm text-destructive">
					{t("No shortcuts changed. Check the file for invalid, conflicting or managed bindings.")}
				</p>
			)}
			{review && (
				<div className="w-full space-y-3 rounded-xl border border-border p-3">
					<p className="text-sm">
						{t(
							"Replace personal shortcuts on this device? Omitted actions return to their defaults. Managed shortcuts stay in place.",
						)}
					</p>
					<dl className="space-y-1 text-xs">
						{shortcutActions.map(({ id, label }) => {
							const binding = review[id];
							return (
								binding !== undefined && (
									<div key={id} className="flex flex-wrap items-baseline justify-between gap-x-3">
										<dt>{t(label)}</dt>
										<dd className="min-w-0 max-w-full font-mono [overflow-wrap:anywhere]" dir="ltr">
											{binding === null
												? t("Not assigned")
												: shortcutBindings(id, review)
														.map((value) => formatShortcut(value, shortcuts.platform))
														.join(" / ")}
										</dd>
									</div>
								)
							);
						})}
					</dl>
					<div className="flex flex-wrap justify-end gap-2">
						<Button variant="ghost" size="sm" className="min-h-11" onClick={() => setReview(undefined)}>
							{t("Cancel")}
						</Button>
						<Button size="sm" className="min-h-11" onClick={apply}>
							{t("Apply shortcuts")}
						</Button>
					</div>
				</div>
			)}
		</>
	);
}
