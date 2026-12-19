import type { Navigate } from "../../../web/src/lib/workspace-routes";
import { useWorkspaceScope } from "../../agents/web/workspace-scope";
import { useLayout } from "../../workspace/web/layout";
import type { Agent, ChannelSummary, ModelCatalogue, Skill, ThinkingLevel } from "@tome/shared";
import { ProfilePicker } from "../../agents/web/profile-picker";
import { ProjectPicker } from "../../projects/web/project-picker";
import { WorkLocation } from "../../devices/web/work-location";
import { useState } from "react";
import { useWorkspace } from "@/extensions/workspace-context";
import { HomeWidgets } from "../../extension-manager/web/extension-panel";
import { ChatList } from "../../chat/web/chat-list";
import { Button } from "@/components/ui/primitives";

type HomeProps = {
	onboardingCompleted: boolean;
	agents: Agent[];
	skills: Skill[];
	catalogue: ModelCatalogue;
	defaultAgentId: string;
	onStartChat: (input: {
		agentId: string;
		content: string;
		attachmentIds: string[];
		skillSlug: string | null;
		provider: string | null;
		modelId: string | null;
		thinkingLevel: ThinkingLevel | null;
		approvalMode: ChannelSummary["approvalMode"];
	}) => Promise<void>;
	onModelChange: (next: { provider: string; modelId: string; thinkingLevel: ThinkingLevel }) => void;
	onNavigate: Navigate;
};
export function HomePage(props: HomeProps) {
	const { id } = useWorkspaceScope();
	const { Home } = useWorkspace();
	return <Home key={id} {...props} activeAgentId={id} />;
}

export function StartConversation({
	activeAgentId: id,
	onboardingCompleted,
	agents,
	skills,
	catalogue,
	defaultAgentId,
	onStartChat,
	onModelChange,
	onNavigate,
}: HomeProps & { activeAgentId: string }) {
	const { chats: channels, projects: available, profiles } = useWorkspaceScope();
	const personal = agents.find((a) => a.id === id);
	const providerDefault = personal?.provider ?? catalogue.defaultProvider;
	const modelDefault = personal?.modelId ?? catalogue.defaultModel;
	const thinkingDefault = personal?.thinkingLevel ?? catalogue.defaultThinking;
	const { MessageInput } = useWorkspace();
	const { disabled } = useLayout();
	const projects = disabled.includes("projects") ? [] : available.filter((a) => !a.paused);
	const [projectId, choose] = useState("");
	const [provider, setProvider] = useState<string | null>(providerDefault);
	const [modelId, setModelId] = useState<string | null>(modelDefault);
	const [approvalMode, setApprovalMode] = useState<ChannelSummary["approvalMode"]>(null);
	const [thinking, setThinking] = useState<ThinkingLevel | null>(thinkingDefault);

	const workingChannels = channels
		.filter((c) => c.waitingApproval || (c.busy && !c.parentChannelId))
		.sort((a, b) => Number(b.waitingApproval) - Number(a.waitingApproval));
	const recent = channels
		.filter((c) => !c.busy && !c.waitingApproval && !c.parentChannelId && c.lastMessageAt)
		.sort((a, b) => (b.lastMessageAt ?? "").localeCompare(a.lastMessageAt ?? ""))
		.slice(0, 3);
	const project =
		projectId && !disabled.includes("projects")
			? agents.find((p) => p.id === projectId && p.kind === "project" && !p.paused && !p.hidden)
			: undefined;
	const activeAgent = project ?? personal;
	const targetId = activeAgent?.id ?? id;
	const hasSelectedProvider = provider ? catalogue.connections.some((c) => c.id === provider) : false;
	const activeProvider = hasSelectedProvider ? provider : catalogue.defaultProvider;
	const activeModelId = hasSelectedProvider ? (modelId ?? catalogue.defaultModel) : catalogue.defaultModel;
	const activeThinking = hasSelectedProvider ? (thinking ?? catalogue.defaultThinking) : catalogue.defaultThinking;

	const handleSend = async (payload: { content: string; attachmentIds: string[]; skillSlug: string | null }) => {
		if (projectId && !project)
			throw new Error("That project is unavailable. Choose a different project or clear the selection.");
		await onStartChat({
			agentId: targetId,
			content: payload.content,
			attachmentIds: payload.attachmentIds,
			skillSlug: payload.skillSlug,
			provider: activeProvider,
			modelId: activeModelId,
			thinkingLevel: activeThinking,
			approvalMode,
		});
	};

	return (
		<div className="home-intro relative isolate flex h-full flex-col overflow-y-auto">
			<div className="mx-auto my-auto flex w-full max-w-[calc(var(--reading-width)+3.5rem)] flex-col px-4 py-8 sm:px-7 sm:py-12 home-content">
				<div className="relative mb-5 text-center" data-intro="heading">
					<h1 className="text-[1.65rem] font-medium tracking-[-0.035em] text-balance sm:text-[2rem]">
						{activeAgent?.paused
							? `${activeAgent.name} is paused`
							: id === defaultAgentId
								? "What should we work on?"
								: `Ask ${personal?.name ?? "tome"}`}
					</h1>
					{activeAgent?.paused && !disabled.includes("agents") && (
						<Button
							className="mt-3"
							onClick={() => onNavigate(project ? `/agent/${activeAgent.id}` : "/agent")}
							size="sm"
							variant="outline"
						>
							Manage agent
						</Button>
					)}
					{catalogue.needsSetup ? (
						<div className="mt-3 flex flex-wrap items-center justify-center gap-3">
							<p className="text-sm text-muted-foreground">Choose a provider or a local model to start.</p>
							<Button
								onClick={() => onNavigate(onboardingCompleted ? "/settings/providers" : "/onboarding")}
								size="sm"
							>
								Connect AI
							</Button>
						</div>
					) : null}
				</div>

				<div data-intro="box">
					<MessageInput
						onNavigate={onNavigate}
						agentId={targetId}
						disabled={activeAgent?.paused ?? false}
						approvalMode={approvalMode}
						{...(activeAgent?.toolPolicy !== undefined && { defaultPolicy: activeAgent?.toolPolicy })}
						onApprovalModeChange={setApprovalMode}
						autoFocus
						catalogue={catalogue}
						modelId={activeModelId}
						onManageProviders={() =>
							onNavigate(!onboardingCompleted && catalogue.needsSetup ? "/onboarding" : "/settings/providers")
						}
						onModelChange={(next) => {
							setProvider(next.provider);
							setModelId(next.modelId);
							setThinking(next.thinkingLevel);
							if (!project && id === defaultAgentId) onModelChange(next);
						}}
						onSend={handleSend}
						placeholder={id === defaultAgentId ? "Ask tome anything…" : "Describe your task…"}
						providerId={activeProvider}
						skills={skills.filter((skill) => !skill.agentIds.length || skill.agentIds.includes(targetId))}
						thinkingLevel={activeThinking}
					/>
				</div>

				<div className="mt-1.5 flex items-center gap-1 px-1 text-[13px] max-sm:flex-wrap max-[380px]:px-0 max-[380px]:text-xs text-muted-foreground">
					<ProfilePicker />
					{!disabled.includes("projects") && (
						<ProjectPicker
							agents={agents}
							defaultAgentId={id}
							projects={projects}
							{...(project !== undefined && { project })}
							unavailable={!!projectId && !project}
							select={(next) => {
								choose(next?.id ?? "");
								setApprovalMode(null);
								setProvider(
									id !== defaultAgentId && personal?.provider
										? personal.provider
										: (next?.provider ?? providerDefault),
								);
								setModelId(
									id !== defaultAgentId && personal?.provider ? modelDefault : (next?.modelId ?? modelDefault),
								);
								setThinking(
									id !== defaultAgentId && personal?.provider
										? thinkingDefault
										: (next?.thinkingLevel ?? thinkingDefault),
								);
							}}
						/>
					)}
					<WorkLocation
						compact={profiles.length > 1}
						{...(activeAgent !== undefined && { agent: activeAgent })}
						navigate={onNavigate}
					/>
				</div>
				<div className="space-y-5 empty:hidden mt-4">
					{workingChannels.length > 0 && (
						<ChatList projects={projects} title="In progress" chats={workingChannels} onNavigate={onNavigate} />
					)}
					<HomeWidgets navigate={onNavigate} />
					{recent.length > 0 && (
						<div className="home-recents">
							<ChatList projects={projects} title="Recent chats" chats={recent} onNavigate={onNavigate} />
						</div>
					)}
				</div>
			</div>
		</div>
	);
}
