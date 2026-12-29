import { workspaceControl } from "@/extensions/workspace-context";
import type { SettingsTab } from "@/lib/workspace-routes";
import { ArrowDown01Icon, ArrowRight01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react";
import { useState, type ReactNode } from "react";

type Row = { label: string; icon: IconSvgElement; value?: string | number };

export type SettingsRowProps = Row & {
	destination?: SettingsTab;
	active?: boolean;
	open: () => void;
	expanded?: boolean;
};
export const SettingsRow = workspaceControl("SettingsRow", StandardSettingsRow);
function StandardSettingsRow({ label, icon, value, active, open, expanded }: SettingsRowProps) {
	return (
		<button
			type="button"
			className="settings-row"
			aria-current={active ? "page" : undefined}
			aria-expanded={expanded}
			onClick={open}
		>
			<HugeiconsIcon icon={icon} size={17} aria-hidden="true" />
			<span className="truncate">{label}</span>
			<span className="settings-value">{value}</span>
			<HugeiconsIcon
				icon={expanded ? ArrowDown01Icon : ArrowRight01Icon}
				className="rtl:-scale-x-100"
				size={14}
				aria-hidden="true"
			/>
		</button>
	);
}

export function SettingsGroup({ label, children }: { label: string; children: ReactNode }) {
	return (
		<section className="settings-group" aria-label={label}>
			<h2>{label}</h2>
			{children}
		</section>
	);
}

export function Fold({ children, defaultOpen = false, ...row }: Row & { children: ReactNode; defaultOpen?: boolean }) {
	const [open, setOpen] = useState(defaultOpen);
	return (
		<>
			<SettingsRow {...row} open={() => setOpen(!open)} expanded={open} />
			{open && <div className="settings-nested">{children}</div>}
		</>
	);
}
