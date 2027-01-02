import { useManagedPolicy } from "@/lib/use-managed-policy";
import { ManagedSetting } from "../../../plugins/workspace/web/managed-settings";
import { WorkspaceSetting } from "@/extensions/workspace-context";
import { useLabels } from "@/lib/language";
import type { BootstrapData, UpdateSettingsInput, UserSettings } from "@tome/shared";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useId, useState } from "react";
import { ScriptLimits } from "../../../plugins/coding/web/script-limits";
import { PermissionRules } from "../../../plugins/approvals/web/permission-rules";
import { BackgroundSettings } from "../../../plugins/installation/web/background-settings";
import { SourceUpdateSettings } from "../../../plugins/installation/web/source-updates";
import { type ModelChoice, ModelPicker } from "../../../plugins/providers/web/model-picker";
import { DiagnosticsSettings } from "../../../plugins/workspace/web/diagnostics-settings";
import { FolderInput } from "../../../plugins/workspace/web/folder-input";
import { Button, Input, PageRows, PageSection, Switch } from "../components/ui/primitives";
import { isPairedDevice } from "../lib/session-token";
import { api } from "../lib/workspace-api";
import type { Navigate } from "../lib/workspace-routes";

function SettingSwitch({
	field,
	label,
	description,
	checked,
	patch,
}: {
	field: "conversationView" | "askFirst";
	label: string;
	description: string;
	checked: boolean;
	patch: (enabled: boolean) => UpdateSettingsInput;
}) {
	const descriptionId = useId();
	const locked = useManagedPolicy().policy?.workspace[field]?.locked;
	const query = useQueryClient();
	const save = useMutation({
		mutationFn: (next: boolean) => api.updateSettings(patch(next)),
		onSuccess: () => query.invalidateQueries({ queryKey: ["bootstrap"] }),
	});
	return (
		<>
			<ManagedSetting field={field}>
				<WorkspaceSetting
					field={field}
					label={label}
					value={checked}
					saving={save.isPending}
					onChange={(value) => {
						if (!locked && !save.isPending && typeof value === "boolean" && value !== checked) save.mutate(value);
					}}
				>
					<div className="flex items-center justify-between gap-4 p-4">
						<div className="min-w-0">
							<div className="text-sm font-medium">{label}</div>
							<p id={descriptionId} className="text-xs text-muted-foreground">
								{description}
							</p>
						</div>
						<Switch
							ariaLabel={label}
							ariaDescribedBy={descriptionId}
							checked={checked}
							disabled={save.isPending || !!locked}
							onCheckedChange={(value) => save.mutate(value)}
						/>
					</div>
				</WorkspaceSetting>
			</ManagedSetting>
			{save.error && (
				<p role="alert" className="p-3 wrap-anywhere text-xs text-destructive">
					{save.error.message}
				</p>
			)}
		</>
	);
}

export function EditableDefault({
	field,
	settings,
	children,
}: {
	children?: ReactNode;
	field: "userName" | "defaultWorkspaceDir";
	settings: UserSettings;
}) {
	const t = useLabels();

	const id = useId();
	const query = useQueryClient();
	const [draft, setDraft] = useState<string>();
	const current = settings[field];
	const name = field === "userName";
	const locked = useManagedPolicy().policy?.workspace[field]?.locked;
	const value = locked ? current : (draft ?? current);
	const save = useMutation({
		mutationFn: (submitted: string) => api.updateSettings({ [field]: submitted.trim() }),
		onSuccess: async (_, submitted) => {
			await query.invalidateQueries({ queryKey: ["bootstrap"] });
			setDraft((next) => (next === submitted ? undefined : next));
		},
	});
	const label = name ? t("Your name") : t("Default workspace directory");
	const changed = (next: string) => next.trim() !== "" && next.trim() !== current;
	const apply = (next: string) => {
		if (!locked && typeof next === "string" && changed(next) && !save.isPending) save.mutate(next);
	};
	return (
		<>
			<ManagedSetting field={field}>
				<WorkspaceSetting field={field} label={label} value={current} saving={save.isPending} onChange={apply}>
					<form
						className="space-y-3"
						onSubmit={(event) => {
							event.preventDefault();
							apply(value);
						}}
					>
						<div>
							<label className="text-sm font-medium" htmlFor={id}>
								{label}
							</label>
							<p className="text-[13px] text-muted-foreground">
								{children ?? t("How tome addresses you in chats.")}
							</p>
						</div>
						{name ? (
							<Input id={id} maxLength={80} onChange={(event) => setDraft(event.target.value)} value={value} />
						) : (
							<FolderInput id={id} onChange={setDraft} value={value} />
						)}
						<div className="flex items-center justify-end gap-3">
							<Button type="submit" aria-live="polite" disabled={save.isPending || !changed(value)}>
								{save.isPending
									? t("Saving…")
									: save.isSuccess && draft === undefined
										? t("Saved")
										: t("Save changes")}
							</Button>
						</div>
					</form>
				</WorkspaceSetting>
			</ManagedSetting>
			{save.error && (
				<p role="alert" className="min-w-0 wrap-anywhere text-xs text-destructive">
					{save.error.message}
				</p>
			)}
		</>
	);
}

export function CompactSpacing({ settings }: { settings: UserSettings }) {
	const t = useLabels();

	return (
		<SettingSwitch
			field="conversationView"
			label={t("Compact spacing")}
			description={t("Reduce the space between messages across your chats.")}
			checked={settings.conversationView === "compact"}
			patch={(compact) => ({ conversationView: compact ? "compact" : "detailed" })}
		/>
	);
}

export function SessionDefaults({ data, navigate }: { data: BootstrapData; navigate: Navigate }) {
	const t = useLabels();

	const cache = useQueryClient();
	const model = useMutation({
		mutationFn: (choice: ModelChoice) => api.setDefaultModel(choice.provider, choice.modelId, choice.thinkingLevel),
		onSuccess: () => cache.invalidateQueries({ queryKey: ["bootstrap"] }),
	});
	const { catalogue } = data;
	const paired = isPairedDevice();
	const builtIn = data.agents.find((entry) => entry.id === data.defaultAgentId);
	return (
		<>
			<h1>{t("Workspace defaults")}</h1>
			{!paired && data.sourceUpdates && <SourceUpdateSettings />}
			<PageSection
				title={t("Model and reasoning")}
				description={t("Used when a profile, project or chat has no model of its own.")}
			>
				<fieldset disabled={model.isPending} className="flex min-w-0 flex-wrap items-center gap-2">
					<ModelPicker
						catalogue={catalogue}
						providerId={catalogue.defaultProvider}
						modelId={catalogue.defaultModel}
						thinkingLevel={catalogue.defaultThinking}
						onChange={(choice) => model.mutate(choice)}
						onManageProviders={() => navigate("/settings/providers")}
					/>
				</fieldset>
				{model.error && (
					<p role="alert" className="text-sm text-destructive">
						{model.error.message}
					</p>
				)}
			</PageSection>
			{data.isolateWorkspaces ? (
				<PageSection title={t("Workspace")}>
					<p className="text-sm text-muted-foreground">
						{t("Each chat has its own files and terminal. The browser and connected apps are shared.")}
					</p>
				</PageSection>
			) : (
				<EditableDefault field="defaultWorkspaceDir" settings={data.settings}>
					{builtIn && builtIn.workspaceDir !== data.settings.defaultWorkspaceDir ? (
						<>
							{t("The built-in profile has its own folder.")}{" "}
							{!data.disabledApps?.includes("agents") && (
								<button
									type="button"
									className="cursor-pointer underline underline-offset-2"
									onClick={() => navigate(`/agent/${builtIn.id}`)}
								>
									{t("Change it in Agent settings")}
								</button>
							)}
						</>
					) : (
						t("Used by the built-in profile. Other profiles and projects keep their own folders.")
					)}
				</EditableDefault>
			)}
			<PageSection title={t("Automatic compaction")}>
				<p className="text-sm text-muted-foreground">
					{t("Long chats summarize older context for the model and keep the original transcript. Use")}{" "}
					<code>/compact</code> {t("to summarize sooner.")}
				</p>
			</PageSection>
			{!paired && data.backgroundHost && <BackgroundSettings mode={data.backgroundHost} />}
			{(!paired || data.administration) && data.disabledApps?.includes("backups") && <DiagnosticsSettings />}
		</>
	);
}

export function Permissions({ data }: { data: BootstrapData }) {
	const t = useLabels();

	return (
		<>
			<h1>{t("Permissions")}</h1>
			<PageRows>
				<SettingSwitch
					field="askFirst"
					label={t("Ask before acting")}
					description={t(
						"Ask before file edits, commands and browser actions. Apps and policies can still require confirmation.",
					)}
					checked={data.settings.askFirst}
					patch={(askFirst) => ({ askFirst })}
				/>
			</PageRows>
			{(!isPairedDevice() || data.administration) && !data.disabledExtensions.includes("codemode") && (
				<ScriptLimits settings={data.settings} />
			)}
			{!data.disabledApps?.includes("approvals") && <PermissionRules agents={data.agents} />}
		</>
	);
}
