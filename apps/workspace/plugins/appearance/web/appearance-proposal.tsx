import { useLabels } from "@/lib/language";
import { AppearanceProposalSchema, trySchema, type AppearanceProposal } from "@tome/shared";
import { useEffect, useMemo, useState } from "react";
import { useTheme } from "./theme";
import { promotePins, useLayout } from "../../workspace/web/layout";
import { Button, Modal } from "@/components/ui/primitives";

function describe(
	change: AppearanceProposal,
	t: ReturnType<typeof useLabels>,
	destinations: ReturnType<typeof useLayout>["pinned"],
) {
	const modes = { dark: "Dark", light: "Light", system: "System" } as const;
	return [
		change.theme && t("{mode} mode", { mode: t(modes[change.theme]) }),
		change.wallpaper &&
			(change.wallpaper === "Plain" ? t("No wallpaper") : t("{scene} wallpaper", { scene: t(change.wallpaper) })),
		change.chatVisibility !== undefined && t("Chat visibility {value}%", { value: change.chatVisibility }),
		change.chatBlur !== undefined && t("Chat blur {value}px", { value: change.chatBlur }),
		change.palette && t("{name} colors", { name: change.palette.name }),
		change.motion && t("{motion} background", { motion: t(change.motion) }),
		change.font && t("{font} type", { font: t(change.font) }),
		change.bubbles && t("Bubbles {style}", { style: t(change.bubbles).toLocaleLowerCase() }),
		change.sound && t("Sound {sound}", { sound: t(change.sound).toLocaleLowerCase() }),
		change.textSize && t("{size} text", { size: t(change.textSize) }),
		change.readingWidth && t("{width} width", { width: t(change.readingWidth) }),
		change.pinFirst &&
			t("Pin {items} first", {
				items: change.pinFirst.map((id) => destinations.find((item) => item.id === id)?.label ?? id).join(" → "),
			}),
	]
		.filter(Boolean)
		.join(" · ");
}

export function AppearanceProposalCard({ value }: { value: unknown }) {
	const proposal = useMemo(() => trySchema(AppearanceProposalSchema, value).data, [value]);
	return proposal ? <Proposal changes={proposal} /> : null;
}

function Proposal({ changes }: { changes: AppearanceProposal }) {
	const t = useLabels();

	const theme = useTheme();
	const { current, pinned, update } = useLayout();
	const { setPreview } = theme;
	const [open, setOpen] = useState(false);
	const [undo, setUndo] = useState<{ pins?: string[]; restore: (updateLayout: typeof update) => void } | null>(null);
	useEffect(() => {
		if (!open) return;
		setPreview(changes);
		return () => setPreview(undefined);
	}, [open, changes, setPreview]);

	const first = changes.pinFirst;
	const applied =
		(!changes.theme || changes.theme === theme.theme) &&
		(!changes.wallpaper || changes.wallpaper === theme.wallpaper) &&
		(changes.chatVisibility === undefined || changes.chatVisibility === theme.chatVisibility) &&
		(changes.chatBlur === undefined || changes.chatBlur === theme.chatBlur) &&
		(!changes.palette ||
			(theme.palette &&
				changes.palette.name === theme.palette.name &&
				changes.palette.light === theme.palette.light &&
				changes.palette.dark === theme.palette.dark &&
				changes.palette.sky === theme.palette.sky &&
				changes.palette.horizon === theme.palette.horizon)) &&
		(!changes.motion || changes.motion === theme.motion) &&
		(!changes.font || changes.font === theme.font) &&
		(!changes.bubbles || changes.bubbles === theme.bubbles) &&
		(!changes.sound || changes.sound === theme.sound) &&
		(!changes.textSize || changes.textSize === theme.textSize) &&
		(!changes.readingWidth || changes.readingWidth === theme.readingWidth) &&
		(!first || first.every((name, i) => current.pinned[i] === name));
	function apply() {
		const restoreAppearance = theme.applyAppearance(changes);
		const pins = first ? promotePins(current.pinned, first) : undefined;
		if (pins) update({ pinned: pins });
		setUndo({
			...(pins !== undefined && { pins }),
			restore: (updateLayout) => {
				restoreAppearance();
				if (first) updateLayout({ pinned: current.pinned });
				setUndo(null);
			},
		});
		setOpen(false);
	}
	const summary = describe(changes, t, pinned);
	const swatch = {
		background: "var(--scene) center / cover",
		"--sky": changes.palette && (changes.palette.sky ?? "initial"),
		"--horizon": changes.palette && (changes.palette.horizon ?? "initial"),
	};
	return (
		<section aria-label={t("Appearance changes")} className="rounded-2xl border border-border bg-card p-3 max-w-md">
			<div className="flex flex-wrap items-center gap-3">
				{changes.wallpaper && (
					<div
						aria-hidden="true"
						data-wallpaper={changes.wallpaper}
						className="size-12 shrink-0 rounded-xl border border-border"
						style={swatch}
					/>
				)}
				<div className="min-w-32 flex-1">
					<div className="text-sm font-medium" aria-live="polite">
						{applied
							? t("Active on this device")
							: theme.sync.enabled
								? t("Sync across my devices")
								: t("This device only")}
					</div>
					<p className="mt-1 text-xs text-muted-foreground">{summary}</p>
				</div>
				{applied ? (
					undo &&
					(!undo.pins ||
						(undo.pins.length === current.pinned.length &&
							undo.pins.every((name, i) => name === current.pinned[i]))) && (
						<Button variant="outline" size="sm" onClick={() => undo.restore(update)}>
							{t("Undo")}
						</Button>
					)
				) : (
					<div className="flex flex-wrap gap-2">
						<Button variant="outline" size="sm" onClick={() => setOpen(true)}>
							{t("Preview changes")}
						</Button>
						<Button size="sm" onClick={apply}>
							{t("Apply")}
						</Button>
					</div>
				)}
			</div>
			<Modal title={t("Appearance preview")} description={summary} open={open} onOpenChange={setOpen}>
				<div className="chat-preview flex flex-col gap-3 rounded-xl p-5 border border-border">
					<span
						data-chat-message="assistant"
						className="self-start rounded-xl bg-card px-3 py-2 text-conversation text-foreground"
					>
						{t("Your report is ready.")}
					</span>
					<span
						data-chat-message="user"
						className="self-end rounded-xl bg-accent px-3 py-2 text-conversation text-foreground"
					>
						{t("Show the highlights.")}
					</span>
					{first && (
						<div className="flex flex-wrap justify-center gap-x-3 gap-y-1 rounded-lg bg-card p-2 text-xs text-foreground">
							{pinned.slice(0, Math.max(3, first.length)).map((item) => (
								<span key={item.id}>{item.label}</span>
							))}
						</div>
					)}
				</div>
				<p className="my-4 text-sm text-muted-foreground">
					{t("Only this device will change. You can undo before you leave this chat.")}
				</p>
				<div className="flex flex-wrap justify-end gap-2">
					<Button variant="outline" onClick={() => setOpen(false)}>
						{t("Cancel")}
					</Button>
					<Button onClick={apply}>{t("Keep changes")}</Button>
				</div>
			</Modal>
		</section>
	);
}
