import { DiagnosticsSettings } from "../../../plugins/workspace/web/diagnostics-settings";
import { isPairedDevice } from "../lib/session-token";
import type { SettingsTab } from "../lib/workspace-routes";
import { FolderInput } from "../../../plugins/workspace/web/folder-input";
import { useLayout } from "../../../plugins/workspace/web/layout";
import { PermissionRules } from "../../../plugins/approvals/web/permission-rules";
import type {
	A2aPeerConfig,
	BootstrapData,
	Agent,
	ModelCatalogue,
	ProviderCatalogEntry,
	UserSettings,
} from "@tome/shared";
import {
	DashboardSquare01Icon,
	Archive01Icon,
	PuzzleIcon,
	Key01Icon,
	Settings01Icon,
	SmartPhone01Icon,
	SlidersHorizontalIcon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";
import { Button, Input, PageRows, PageSection, Switch } from "../components/ui/primitives";
import { api } from "../lib/workspace-api";
import { BackgroundSettings } from "../../../plugins/installation/web/background-settings";
import { DataSettings } from "../../../plugins/backups/web/data-settings";
import { ExtensionSettings } from "../../../plugins/extension-manager/web/extension-settings";
import { LayoutSettings } from "../../../plugins/workspace/web/layout-settings";
import { AppearanceSettings } from "../../../plugins/appearance/web/appearance-settings";
import { DevicesPage } from "../../../plugins/devices/web/devices-page";
import { ProvidersView } from "../../../plugins/providers/web/providers-page";

export function SettingsPage({
	peers,
	isolateWorkspaces,
	navigate,
	tab,
	settings,
	catalogue,
	agents,
	providerCatalog,
	onSelectTab,
}: {
	peers: A2aPeerConfig[];
	isolateWorkspaces: boolean;
	tab: SettingsTab;
	navigate: (to: string) => void;
	settings: UserSettings;
	catalogue: ModelCatalogue;
	agents: Agent[];
	providerCatalog: readonly ProviderCatalogEntry[];
	onSelectTab: (tab: SettingsTab) => void;
}) {
	const queryClient = useQueryClient();
	const formId = useId();
	const host = queryClient.getQueryData<BootstrapData>(["bootstrap"])?.backgroundHost;

	const [userName, setUserName] = useState<string>();
	const [workspaceDir, setWorkspaceDir] = useState<string>();
	const [saveState, setSaveState] = useState<"idle" | "saving" | "saved">("idle");
	const [generalError, setGeneralError] = useState<string | null>(null);
	const name = userName?.trim();
	const folder = isolateWorkspaces ? undefined : workspaceDir?.trim();
	const patch = {
		...(name && name !== settings.userName && { userName: name }),
		...(folder && folder !== settings.defaultWorkspaceDir && { defaultWorkspaceDir: folder }),
	};
	const changed = Object.keys(patch).length > 0;
	const saving = saveState === "saving";

	const saveGeneral = async () => {
		if (!changed || saving) return;
		setSaveState("saving");
		setGeneralError(null);
		try {
			await api.updateSettings(patch);
			await queryClient.invalidateQueries({ queryKey: ["bootstrap"] });
			// A newer draft can arrive while the host is saving these values.
			setUserName((current) => (current === userName ? undefined : current));
			setWorkspaceDir((current) => (current === workspaceDir ? undefined : current));
			setSaveState("saved");
		} catch (err) {
			setGeneralError(err instanceof Error ? err.message : String(err));
			setSaveState("idle");
		}
	};

	const { disabled } = useLayout();
	const tabs: ReadonlyArray<{ id: SettingsTab; label: string; icon: typeof Settings01Icon }> = [
		{ id: "providers", label: "AI Providers", icon: Key01Icon },
		{ id: "general", label: "General", icon: Settings01Icon },
		...(disabled.includes("backups") ? [] : [{ id: "data" as const, label: "Data & Backup", icon: Archive01Icon }]),
		{ id: "devices", label: "Devices", icon: SmartPhone01Icon },
		{ id: "appearance", label: "Appearance", icon: SlidersHorizontalIcon },
		{ id: "layout", label: "Layout", icon: DashboardSquare01Icon },
		{ id: "extensions", label: "Plugins", icon: PuzzleIcon },
	];

	return (
		<div className="page-arrival @container h-full overflow-hidden">
			<div className="flex flex-col @3xl:flex-row h-full">
				<nav
					aria-label="Settings sections"
					className="grid grid-cols-4 shrink-0 gap-1 mx-2 border-b border-border py-2 @3xl:mx-0 @3xl:flex @3xl:w-48 @3xl:flex-col @3xl:border-r @3xl:border-b-0 @3xl:p-4"
				>
					<div className="hidden @3xl:block px-2.5 pb-3 pt-1 text-sm font-medium">Settings</div>
					{tabs.map((item) => (
						<button
							key={item.id}
							type="button"
							title={item.label}
							aria-label={item.label}
							aria-current={tab === item.id ? "page" : undefined}
							onClick={() => onSelectTab(item.id)}
							className="flex min-h-10 min-w-0 items-center justify-center gap-2 rounded-lg text-xs text-muted-foreground transition-colors cursor-pointer hover:bg-secondary/50 hover:text-foreground aria-[current=page]:bg-secondary aria-[current=page]:font-medium aria-[current=page]:text-foreground @3xl:text-sm @3xl:px-2.5 @3xl:justify-start"
						>
							<HugeiconsIcon icon={item.icon} size={17} className="hidden @xl:block" />
							<span className="wrap-anywhere">{item.label}</span>
						</button>
					))}
				</nav>
				<div key={tab} className="min-w-0 flex-1 overflow-y-auto px-5 py-6 @3xl:px-9 @3xl:py-9">
					<div className="mx-auto max-w-3xl space-y-8">
						{tab === "data" && (
							<>
								<DataSettings />
								{!isPairedDevice() && <DiagnosticsSettings />}
							</>
						)}
						{tab === "providers" && (
							<>
								<div className="space-y-1">
									<h1 className="text-2xl font-semibold tracking-tight text-foreground">AI Providers</h1>
									<p className="text-sm text-muted-foreground">
										Sign in, use an API key or connect a model running on the host.
									</p>
								</div>
								<ProvidersView catalogue={catalogue} providerCatalog={providerCatalog} />
							</>
						)}

						{tab === "devices" && <DevicesPage peers={disabled.includes("connections") ? [] : peers} />}

						{tab === "general" && (
							<>
								<div className="space-y-1">
									<h1 className="text-2xl font-semibold tracking-tight text-foreground">General</h1>
									<p className="text-sm text-muted-foreground">
										Set your name, working folder and when tome should ask before acting.
									</p>
								</div>

								<PageSection title="Profile and workspace">
									<form
										onSubmit={(event) => {
											event.preventDefault();
											void saveGeneral();
										}}
									>
										<PageRows>
											<div className="space-y-2 p-4">
												<label
													className="text-sm font-medium text-foreground"
													htmlFor={`${formId}-your-name`}
												>
													Your name
												</label>
												<p className="text-xs text-muted-foreground">How tome addresses you in chats.</p>
												<Input
													id={`${formId}-your-name`}
													onChange={(e) => setUserName(e.target.value)}
													value={userName ?? settings.userName}
												/>
											</div>
											{isolateWorkspaces ? (
												<p className="p-4 text-sm text-muted-foreground">
													This host gives each chat its own files and terminal. The browser and connected
													apps are shared.
												</p>
											) : (
												<div className="space-y-2 p-4">
													<label
														className="text-sm font-medium text-foreground"
														htmlFor={`${formId}-default-workspace-directory`}
													>
														Default workspace directory
													</label>
													<p className="text-xs text-muted-foreground">
														Where your default agent reads and writes files when you do not specify a
														custom folder.
													</p>
													<FolderInput
														id={`${formId}-default-workspace-directory`}
														onChange={setWorkspaceDir}
														value={workspaceDir ?? settings.defaultWorkspaceDir}
													/>
												</div>
											)}
											<div className="flex items-center justify-between gap-3 p-4">
												{generalError ? (
													<span role="alert" className="min-w-0 break-words text-xs text-destructive">
														{generalError}
													</span>
												) : (
													<span />
												)}
												<Button type="submit" aria-live="polite" disabled={saving || !changed}>
													{saving
														? "Saving…"
														: saveState === "saved" &&
																userName === undefined &&
																workspaceDir === undefined
															? "Saved"
															: "Save changes"}
												</Button>
											</div>
										</PageRows>
									</form>
								</PageSection>

								{host && <BackgroundSettings mode={host} />}
								<PageSection title="Conversations">
									<PageRows>
										<div className="flex items-center justify-between gap-4 p-4">
											<div>
												<div className="text-sm font-medium">Compact spacing</div>
												<p className="text-xs text-muted-foreground">
													Show more messages on screen with less space between them.
												</p>
											</div>
											<Switch
												ariaLabel="Compact spacing"
												checked={settings.conversationView === "compact"}
												onCheckedChange={async (compact) => {
													try {
														await api.updateSettings({
															conversationView: compact ? "compact" : "detailed",
														});
														await queryClient.invalidateQueries({ queryKey: ["bootstrap"] });
													} catch (error) {
														setGeneralError(error instanceof Error ? error.message : String(error));
													}
												}}
											/>
										</div>
										<div className="p-4">
											<div className="text-sm font-medium">Automatic compaction</div>
											<p className="text-xs text-muted-foreground">
												On by default. Long chats summarize older context for the model while keeping the
												transcript. To summarize sooner, type <code>/compact</code> in the chat.
											</p>
										</div>
									</PageRows>
								</PageSection>

								<PageSection title="Safety">
									<PageRows>
										<div className="flex items-center justify-between gap-4 p-4">
											<div>
												<div className="text-sm font-medium text-foreground">Ask before acting</div>
												<div className="text-xs text-muted-foreground">
													Ask before file edits, commands and browser actions. External apps and policies
													can still require confirmation.
												</div>
											</div>
											<Switch
												ariaLabel="Ask before acting"
												checked={settings.askFirst}
												onCheckedChange={async (askFirst) => {
													await api.updateSettings({ askFirst });
													void queryClient.invalidateQueries({ queryKey: ["bootstrap"] });
												}}
											/>
										</div>
									</PageRows>
								</PageSection>
								{disabled.includes("backups") && !isPairedDevice() && <DiagnosticsSettings />}
								{!disabled.includes("approvals") && <PermissionRules agents={agents} />}
							</>
						)}

						{tab === "appearance" && <AppearanceSettings />}
						{tab === "layout" && <LayoutSettings />}
						{tab === "extensions" && <ExtensionSettings navigate={navigate} />}
					</div>
				</div>
			</div>
		</div>
	);
}
