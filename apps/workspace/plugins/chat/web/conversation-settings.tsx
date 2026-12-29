import { useLabels } from "@/lib/language";
import { ArrowRight01Icon, Settings01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import type { ChannelDetail, ChannelSummary, ModelCatalogue, ThinkingLevel } from "@tome/shared";
import { Button } from "@/components/ui/primitives";
import { chatTitle } from "@/lib/display-format";
import type { Navigate } from "@/lib/workspace-routes";
import { useWorkspaceScope } from "../../agents/web/workspace-scope";
import { ChatApprovals } from "../../approvals/web/chat-approvals";
import { ModelPicker } from "../../providers/web/model-picker";
import { useLayout } from "../../workspace/web/layout";

type SettingsChange = Partial<Pick<ChannelSummary, "modelProvider" | "modelId" | "thinkingLevel" | "approvalMode">>;

export default function ConversationSettings({
	detail,
	catalogue,
	model,
	saving,
	error,
	update,
	navigate,
}: {
	detail: ChannelDetail;
	catalogue: ModelCatalogue;
	model: { provider: string | null; modelId: string | null; thinkingLevel: ThinkingLevel };
	saving: boolean;
	error: Error | null;
	update: (change: SettingsChange) => void;
	navigate: Navigate;
}) {
	const t = useLabels();

	const { agent, channel } = detail;
	const { profiles, projects } = useWorkspaceScope();
	const { disabled } = useLayout();
	const parent = [...profiles, ...projects].find((entry) => entry.id === agent.defaults?.parentId);
	const custom = !!(channel.modelProvider || channel.modelId || channel.thinkingLevel);
	const profile = profiles.find((entry) => entry.id === agent.profileId);
	const source =
		profile && !profile.builtIn && profile.provider
			? profile.name
			: agent.defaults?.model
				? (parent?.name ?? "parent")
				: agent.name;
	const locked = !!(detail.readOnly || channel.movedTo);
	return (
		<section
			aria-label={t("Conversation settings")}
			className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-4 text-sm"
		>
			<div className="mx-auto max-w-2xl space-y-6">
				<header className="space-y-1">
					<div className="flex items-center gap-2 text-xs text-muted-foreground">
						<HugeiconsIcon icon={Settings01Icon} size={15} />
						{t("Chat settings")}
					</div>
					<h2 className="wrap-anywhere text-lg font-semibold tracking-tight">
						{chatTitle(channel, t("Untitled chat"))}
					</h2>
					<p className="text-[13px] text-muted-foreground">
						{locked ? t("This chat is read-only.") : t("Changes apply to this chat only.")}
					</p>
				</header>
				{error && (
					<p className="wrap-anywhere text-destructive" role="alert">
						{error.message}
					</p>
				)}
				<fieldset disabled={locked || saving} className="min-w-0 space-y-5 divide-y divide-border">
					<div className="space-y-2 pb-4">
						<h3 className="font-medium">{t("Model and reasoning")}</h3>
						<p className="text-[13px] text-muted-foreground">
							{custom
								? t("Set for this chat")
								: agent.modelId || agent.thinkingLevel
									? t("From {name}", { name: source })
									: t("From workspace defaults")}
						</p>
						<div className="flex flex-wrap items-center gap-1">
							<ModelPicker
								catalogue={catalogue}
								providerId={model.provider}
								modelId={model.modelId}
								thinkingLevel={model.thinkingLevel}
								onChange={({ provider, modelId, thinkingLevel }) =>
									update({ modelProvider: provider, modelId, thinkingLevel })
								}
								onManageProviders={() => navigate("/settings/providers")}
							/>
							{custom && (
								<Button
									variant="outline"
									size="sm"
									onClick={() => update({ modelProvider: null, modelId: null, thinkingLevel: null })}
								>
									{t("Use default model")}
								</Button>
							)}
						</div>
					</div>
					<div className="space-y-2">
						<h3 className="font-medium">{t("Tool approvals")}</h3>
						<ChatApprovals
							inherited={agent.toolPolicy}
							mode={channel.approvalMode}
							onChange={(approvalMode) => update({ approvalMode })}
						/>
					</div>
				</fieldset>
				<section className="space-y-2">
					<h3 className="font-medium">{t("Instructions and tools")}</h3>
					<p className="wrap-anywhere text-[13px] text-muted-foreground">
						{agent.kind === "project" && agent.profileName ? `${agent.profileName} · ` : ""}
						{agent.name}
						{agent.defaults?.instructions &&
							parent &&
							` · ${t("Instructions from {name}", { name: parent.name })}`}
					</p>
					<details>
						<summary className="cursor-pointer border-y border-border py-3">
							{t("Enabled tools (")}
							{agent.enabledTools.length})
						</summary>
						<ul className="divide-y divide-border text-muted-foreground">
							{agent.enabledTools.map((name) => (
								<li key={name} className="wrap-anywhere py-2 font-mono text-xs">
									{name}
								</li>
							))}
						</ul>
					</details>
					{!disabled.includes("agents") && (
						<Button
							variant="ghost"
							className="w-full justify-between px-0"
							onClick={() => navigate(`/agent/${encodeURIComponent(agent.id)}`)}
						>
							{agent.kind === "project" ? t("Project settings") : t("Agent settings")}
							<HugeiconsIcon icon={ArrowRight01Icon} className="rtl:-scale-x-100" size={16} />
						</Button>
					)}
				</section>
			</div>
		</section>
	);
}
