import { ManagedSettingsNotice } from "../../../plugins/workspace/web/managed-settings";
import { PluginSettings } from "../../../plugins/workspace/web/plugin-settings";
import { workspaceControl } from "@/extensions/workspace-context";
import { useLabels } from "@/lib/language";
import { ArrowLeft01Icon, Cancel01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import type { BootstrapData } from "@tome/shared";
import { Suspense, useContext, useLayoutEffect, useRef } from "react";
import { useWorkspaceScope } from "../../../plugins/agents/web/workspace-scope";
import { AppearanceSettings } from "../../../plugins/appearance/web/appearance-settings";
import { DataSettings } from "../../../plugins/backups/web/data-settings";
import { DevicesPage } from "../../../plugins/devices/web/devices-page";
import { ExtensionSettings } from "../../../plugins/extension-manager/web/extension-settings";
import { ProvidersView } from "../../../plugins/providers/web/providers-page";
import { AgentToolDialog } from "../../../plugins/tools/web/agent-tool-dialog";
import { DiagnosticsSettings } from "../../../plugins/workspace/web/diagnostics-settings";
import { LayoutSettings } from "../../../plugins/workspace/web/layout-settings";
import { NavigationMenu, OpenNavigation } from "../../../plugins/workspace/web/mobile-navigation";
import { AppsPage, SkillsPage } from "../extensions/pages";
import { isPairedDevice } from "../lib/session-token";
import type { Navigate, SettingsTab } from "../lib/workspace-routes";
import { ShortcutList } from "../components/shortcuts-modal";
import { useDismissOnEscape, useViewport } from "../lib/use-viewport";
import { Permissions, SessionDefaults, CompactSpacing, EditableDefault } from "./settings-controls";
import { SettingsIndex } from "./settings-index";

type Destination<Tab extends SettingsTab = SettingsTab> = { data: BootstrapData; navigate: Navigate; tab: Tab };

export type SettingsSectionProps = Destination<Exclude<SettingsTab, "overview" | "tools">>;
const Details = workspaceControl("SettingsSection", StandardSettingsSection);

function StandardSettingsSection({ data, navigate, tab }: SettingsSectionProps) {
	const t = useLabels();

	switch (tab) {
		case "preferences":
			return (
				<>
					<h1>{t("Preferences")}</h1>
					<ManagedSettingsNotice />
					<EditableDefault settings={data.settings} field="userName" />
					<CompactSpacing settings={data.settings} />
					<PluginSettings />
				</>
			);
		case "shortcuts":
			return (
				<>
					<h1>{t("Keyboard shortcuts")}</h1>
					<ManagedSettingsNotice />
					<ShortcutList />
				</>
			);
		case "general":
			return <SessionDefaults data={data} navigate={navigate} />;
		case "permissions":
			return <Permissions data={data} />;
		case "providers":
			return (
				<>
					<div className="space-y-1">
						<h1>{t("AI Providers")}</h1>
						<p className="text-sm text-muted-foreground">
							{t("Sign in, use an API key or connect a model running on the host.")}
						</p>
					</div>
					<ProvidersView catalogue={data.catalogue} providerCatalog={data.providerCatalog} />
				</>
			);
		case "devices":
			return <DevicesPage peers={data.disabledApps?.includes("connections") ? [] : data.a2aPeers} />;
		case "data":
			return (
				<>
					<DataSettings />
					{(!isPairedDevice() || data.administration) && <DiagnosticsSettings />}
				</>
			);
		case "extensions":
			return <ExtensionSettings navigate={navigate} />;
		case "appearance":
			return <AppearanceSettings />;
		case "layout":
			return <LayoutSettings />;
		case "apps":
			return <AppsPage agents={data.agents} apps={data.apps} a2aPeers={data.a2aPeers} />;
		case "skills":
			return (
				<SkillsPage
					agents={data.agents}
					skills={data.skills}
					disabled={data.disabledExtensions.includes("skills")}
				/>
			);
	}
}

export function SettingsPage({
	data,
	navigate,
	tab,
	onClose,
	onOverview,
}: Destination & {
	onClose: () => void;
	onOverview: () => void;
}) {
	const t = useLabels();

	const menu = useContext(NavigationMenu);
	const { id } = useWorkspaceScope();
	const phone = useViewport() === "phone";
	const section = tab === "overview" || tab === "tools" ? (phone ? undefined : "general") : tab;
	const detail = section !== undefined;
	const surface = useDismissOnEscape(phone && detail ? onOverview : onClose);
	const index = useRef<HTMLDivElement>(null);
	const pane = useRef<HTMLElement>(null);
	const lastSelection = useRef<HTMLButtonElement | null>(null);
	const previousTab = useRef(tab);
	useLayoutEffect(() => {
		if (detail && pane.current) pane.current.scrollTop = 0;
		if (tab === "overview") {
			const selected = lastSelection.current;
			const search = window.matchMedia("(pointer: fine)").matches
				? index.current?.querySelector<HTMLInputElement>('input[type="search"]')
				: null;
			(selected?.isConnected ? selected : (search ?? index.current))?.focus();
		} else if (tab !== "tools" && previousTab.current !== tab) {
			pane.current?.focus({ preventScroll: true });
		}
		previousTab.current = tab;
	}, [detail, tab]);

	return (
		<section
			ref={surface}
			aria-label={t("Settings")}
			className="settings-surface settings-page page-arrival"
			data-detail={detail}
		>
			{phone && (
				<header className="settings-bar">
					{menu && <OpenNavigation menu={menu} />}
					{detail ? (
						<button
							type="button"
							className="settings-action"
							onClick={onOverview}
							aria-label={t("Back to settings")}
						>
							<HugeiconsIcon icon={ArrowLeft01Icon} className="rtl:-scale-x-100" size={17} /> {t("Settings")}
						</button>
					) : (
						<h1 className="font-semibold">{t("Settings")}</h1>
					)}
					<button type="button" className="settings-action settings-done" onClick={onClose}>
						{t("Done")}
					</button>
				</header>
			)}
			<div className="settings-panes">
				<div
					ref={index}
					tabIndex={-1}
					className="settings-index"
					data-surface="sidebar"
					hidden={phone && detail}
					onClickCapture={(event) => {
						if (event.target instanceof Element) lastSelection.current = event.target.closest("button");
					}}
				>
					{!phone && (
						<div className="settings-titlebar">
							<span>{t("Settings")}</span>
							<button
								className="settings-action"
								type="button"
								onClick={onClose}
								title={t("Close settings")}
								aria-label={t("Close settings")}
							>
								<HugeiconsIcon icon={Cancel01Icon} size={18} />
							</button>
						</div>
					)}
					<SettingsIndex data={data} tab={section ?? tab} navigate={navigate} />
				</div>
				{section && (
					<section
						className="settings-detail"
						aria-label={t("Settings details")}
						ref={pane}
						// biome-ignore lint/a11y/noNoninteractiveTabindex: Keyboard users need to scroll settings sections even while their controls are loading.
						tabIndex={0}
					>
						<div className="settings-body" key={section}>
							<Suspense fallback={<p role="status">{t("Loading settings…")}</p>}>
								<Details data={data} tab={section} navigate={navigate} />
							</Suspense>
						</div>
					</section>
				)}
			</div>
			{tab === "tools" && <AgentToolDialog key={id} agentId={id} close={onOverview} />}
		</section>
	);
}
