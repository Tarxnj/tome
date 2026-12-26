import { useLabels } from "@/lib/language";
import { ArrowUpRight01Icon, Settings01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { ExtensionFrame } from "./extension-frame";
import { Button } from "@/components/ui/primitives";
import { useLayout } from "../../workspace/web/layout";
import { useUiExtensions } from "./ui-extensions";

type Navigate = (to: string) => void;

export function ExtensionPanel({ panelKey, navigate }: { panelKey: string; navigate: Navigate }) {
	const t = useLabels();

	const { panels, loading } = useUiExtensions();
	const entry = panels.find((item) => item.key === panelKey);
	if (!entry && loading)
		return (
			<p role="status" className="p-6">
				{t("Loading panel…")}
			</p>
		);
	return (
		<div className="flex h-full min-h-0 flex-col">
			<header className="flex min-h-14 items-center gap-3 border-b border-border px-4">
				{entry && panels.length > 1 ? (
					<select
						aria-label={t("Panel")}
						className="min-w-0 max-w-full truncate rounded-lg bg-secondary px-3 py-2 text-sm font-semibold"
						value={entry.key}
						onChange={(event) => navigate(`/panels/${event.target.value}`)}
					>
						{panels.map((item) => (
							<option key={item.key} value={item.key}>
								{item.name}
							</option>
						))}
					</select>
				) : (
					<h1 className="truncate font-semibold">{entry?.name ?? t("Panel unavailable")}</h1>
				)}
				<Button className="ml-auto" size="sm" variant="ghost" onClick={() => navigate("/settings/extensions")}>
					<HugeiconsIcon icon={Settings01Icon} size={16} />
					{t("Plugins")}
				</Button>
			</header>
			{entry ? (
				<div className="flex min-h-0 flex-1 flex-col p-5 sm:p-8">
					<ExtensionFrame key={entry.key} entry={entry} view="panel" />
				</div>
			) : (
				<div className="m-auto max-w-sm p-6 text-center">
					<p className="mb-3 text-sm text-muted-foreground">
						{t("This panel is disabled or no longer installed.")}
					</p>
					<Button variant="outline" onClick={() => navigate("/")}>
						{t("Go home")}
					</Button>
				</div>
			)}
		</div>
	);
}

export function HomeWidgets({ navigate }: { navigate: Navigate }) {
	const t = useLabels();

	const { widgets } = useLayout();
	if (!widgets.length) return null;
	return (
		<div className={widgets.length === 1 ? "" : "grid gap-4 sm:grid-cols-2"}>
			{widgets.map((entry) => (
				<section
					key={entry.key}
					aria-label={t("{name} widget", { name: entry.name })}
					className="min-w-0 rounded-2xl border border-border bg-card p-4"
				>
					<div className="mb-2 flex min-h-7 items-center justify-between gap-2">
						<h2 className="truncate text-sm font-semibold">{entry.name}</h2>
						{entry.views.includes("panel") && (
							<Button
								aria-label={t("Open {title}", { title: entry.name })}
								size="sm"
								variant="ghost"
								onClick={() => navigate(`/panels/${entry.key}`)}
							>
								{t("Open")} <HugeiconsIcon icon={ArrowUpRight01Icon} size={15} />
							</Button>
						)}
					</div>
					<ExtensionFrame entry={entry} view="widget" />
				</section>
			))}
		</div>
	);
}
