import { WorkspaceOutlet } from "@/extensions/workspace-parts";
import { RichLabel, useLabels } from "@/lib/language";
import { GuideHint, enabledFileTools } from "./session-guide";
import { SuggestedPrompts } from "./suggested-prompts";
import {
	projectApprovalDefault,
	type Agent,
	type ChannelSummary,
	type ModelCatalogue,
	type Skill,
	type CreateChannelInput,
} from "@tome/shared";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { openingInput, type MessagePayload } from "../../chat/web/opening-input";
import type { PendingMessage } from "../../chat/web/use-message-request";
import type { AppendDraft, MessageDraft } from "../../chat/web/conversation-draft";
import type { ModelChoice } from "../../providers/web/model-picker";
import { modelSelection } from "../../providers/model-selection";
import type { Navigate } from "../../../web/src/lib/workspace-routes";
import { useWorkspaceScope } from "../../agents/web/workspace-scope";
import { useLayout } from "../../workspace/web/layout";
import { ProfilePicker } from "../../agents/web/profile-picker";
import { ProjectPicker } from "../../projects/web/project-picker";
import { WorkLocation } from "../../devices/web/work-location";
import { useCallback, useEffect, useRef, useState } from "react";
import { useWorkspace } from "@/extensions/workspace-context";
import { HomeWidgets } from "../../extension-manager/web/extension-panel";
import { ChatList } from "../../chat/web/chat-list";
import { Button } from "@/components/ui/primitives";

type HomeSession = {
	draft: { current: MessageDraft | null };
	opening: ReturnType<typeof openingInput>;
	retry: { current: PendingMessage };
	projectId: string;
	model: ModelChoice | null;
	approvalMode: ChannelSummary["approvalMode"];
};

export function useHomeSession(profileId: string | undefined) {
	const cache = useQueryClient();
	function open(): HomeSession {
		const saved = profileId ? cache.getQueryData<HomeSession>(["setup-draft", profileId]) : undefined;
		return (
			saved ?? {
				projectId: "",
				model: null,
				draft: { current: null },
				opening: openingInput(),
				retry: { current: null },
				approvalMode: null,
			}
		);
	}
	const [sessions, setSessions] = useState(() => new Map<string, HomeSession>());
	const session = (profileId && sessions.get(profileId)) || open();
	function setSession(next: HomeSession) {
		if (profileId) setSessions((prev) => new Map(prev).set(profileId, next));
	}
	if (profileId && !sessions.has(profileId)) setSession(session);
	if (!profileId && sessions.size) setSessions(new Map());
	useEffect(() => {
		if (profileId) cache.removeQueries({ queryKey: ["setup-draft", profileId] });
	}, [cache, profileId]);
	return {
		...session,
		hasUnsentDraft() {
			for (const entry of sessions.values()) {
				const input = entry.opening.read();
				const draft = entry.draft.current;
				if (input.uploading || input.submission || draft?.text || draft?.attachments.length || draft?.skillSlug)
					return true;
			}
			return false;
		},
		rememberForSetup() {
			for (const [id, entry] of sessions) cache.setQueryData<HomeSession>(["setup-draft", id], entry);
		},
		choose(projectId: string) {
			setSession({ ...session, projectId, model: null, approvalMode: null });
		},
		setModel(model: ModelChoice) {
			setSession({ ...session, model });
		},
		setApprovalMode(approvalMode: ChannelSummary["approvalMode"]) {
			setSession({ ...session, approvalMode });
		},
	};
}

type HomeProps = {
	session: ReturnType<typeof useHomeSession>;
	onboardingCompleted: boolean;
	agents: Agent[];
	skills: Skill[];
	catalogue: ModelCatalogue;
	defaultAgentId: string;
	onStartChat: (input: CreateChannelInput) => Promise<void>;
	onModelChange: (next: ModelChoice) => void | Promise<void>;
	onNavigate: Navigate;
	onChatCreated: (id: string) => Promise<void>;
};
export function HomePage(props: HomeProps) {
	const { id } = useWorkspaceScope();
	const { Home } = useWorkspace();
	return <Home key={id} {...props} activeAgentId={id} />;
}

export function StartConversation({
	activeAgentId: id,
	session,
	onboardingCompleted,
	agents,
	skills,
	catalogue,
	defaultAgentId,
	onStartChat,
	onModelChange,
	onNavigate,
	onChatCreated,
}: HomeProps & { activeAgentId: string }) {
	const t = useLabels();

	const {
		tree: { roots: channels },
		projects: available,
		profiles,
	} = useWorkspaceScope();
	const personal = agents.find((a) => a.id === id);
	const { MessageInput } = useWorkspace();
	const { disabled } = useLayout();
	const projects = disabled.includes("projects") ? [] : available.filter((a) => !a.paused);
	const appendDraft = useRef<AppendDraft>(null);
	const { projectId, choose, draft, approvalMode, setApprovalMode } = session;
	const [pending, setPending] = useState(false);
	const trackDraft = useCallback(
		(input: MessageDraft | null) => {
			draft.current = input;
			setPending(input === null);
		},
		[draft],
	);

	const preference = useMutation({
		scope: { id: "default-model" },
		mutationFn: async (choice: ModelChoice) => onModelChange(choice),
	});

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
	function preferredModel(next?: Agent) {
		const choice = id !== defaultAgentId && personal?.provider ? personal : next;
		return {
			provider: choice?.provider ?? personal?.provider ?? null,
			modelId: choice?.modelId ?? (choice?.provider ? null : (personal?.modelId ?? null)),
			thinkingLevel: choice?.thinkingLevel ?? personal?.thinkingLevel ?? null,
		};
	}
	const model = session.model ?? preferredModel(project);
	const activeAgent = project ?? personal;
	const defaultPolicy =
		project && personal ? projectApprovalDefault(personal.toolPolicy, project.toolPolicy) : activeAgent?.toolPolicy;
	const targetId = activeAgent?.id ?? id;
	const selectedModel = modelSelection(catalogue, model.provider, model.modelId);
	const { provider: activeProvider, modelId: activeModelId } = selectedModel;
	const activeThinking = model.thinkingLevel ?? catalogue.defaultThinking;
	const fileTools = enabledFileTools(personal, activeAgent);
	const availableSkills = skills.filter((skill) => !skill.agentIds.length || skill.agentIds.includes(targetId));

	function manageProviders() {
		if (catalogue.needsSetup && !onboardingCompleted) {
			session.rememberForSetup();
			onNavigate("/onboarding");
		} else {
			onNavigate("/settings/providers");
		}
	}

	const handleSend = async (payload: MessagePayload) => {
		if (projectId && !project)
			throw new Error(t("That project is unavailable. Choose a different project or clear the selection."));
		await onStartChat({
			agentId: targetId,
			message: payload.content,
			...(payload.mentions && { mentions: payload.mentions }),
			attachmentIds: payload.attachmentIds,
			skillSlug: payload.skillSlug,
			...(payload.templateRevision && { templateRevision: payload.templateRevision }),
			...(payload.templateExtras && { templateExtras: payload.templateExtras }),
			provider: activeProvider,
			modelId: activeModelId,
			thinkingLevel: activeThinking,
			approvalMode,
		});
	};

	return (
		<div className="home-intro relative isolate flex h-full min-h-0 flex-col overflow-y-auto">
			<div className="thread-width my-auto flex flex-col py-8 sm:py-12 home-content">
				<div className="relative mb-6 text-center" data-intro="heading">
					<h1 className="text-[1.625rem] leading-tight font-medium tracking-[-0.03em] text-balance [overflow-wrap:anywhere] sm:text-[1.875rem]">
						{personal?.paused ? (
							t("{name} is paused", { name: personal.name })
						) : id === defaultAgentId ? (
							project ? (
								<RichLabel
									message="What should we build in {project}?"
									parts={{ project: <bdi className="text-muted-foreground">{project.name}</bdi> }}
								/>
							) : (
								t("What should we work on?")
							)
						) : (
							t("Ask {name}", { name: personal?.name ?? "tome" })
						)}
					</h1>
					{personal?.paused && !disabled.includes("agents") && (
						<Button className="mt-3" onClick={() => onNavigate("/agent")} size="sm" variant="outline">
							{t("Manage agent")}
						</Button>
					)}
					{catalogue.needsSetup ? (
						<div className="mt-3 flex flex-wrap items-center justify-center gap-3">
							<p className="text-sm text-muted-foreground">
								{t("Choose a provider or a local model to start.")}
							</p>
							<Button className="max-sm:h-11" disabled={pending} onClick={manageProviders}>
								{t("Connect AI")}
							</Button>
						</div>
					) : null}
				</div>

				<div data-intro="box">
					<GuideHint
						page="home"
						insert={(text) => appendDraft.current?.(text)}
						setup={{
							profile: personal,
							target: activeAgent,
							unavailable: !!projectId && !project,
							skills: availableSkills,
							fileTools,
							choice: selectedModel,
							policy: approvalMode ?? (defaultPolicy === "ask_destructive" ? null : defaultPolicy),
						}}
						manageProviders={manageProviders}
					/>
					{preference.error && (
						<div role="alert" className="mb-3 text-center text-sm">
							<p>{preference.error.message}</p>
							<p className="text-muted-foreground">{t("Your choice still applies to this chat.")}</p>
						</div>
					)}
					<div className="prompt-stack">
						<MessageInput
							appendDraft={appendDraft}
							opening={session.opening}
							onChatCreated={onChatCreated}
							onNavigate={onNavigate}
							agentId={targetId}
							hasReadTool={fileTools.includes("read")}
							disabled={personal?.paused ?? false}
							sendPaused={catalogue.needsSetup}
							approvalMode={approvalMode}
							{...(defaultPolicy && { defaultPolicy })}
							onApprovalModeChange={setApprovalMode}
							autoFocus
							catalogue={catalogue}
							modelId={activeModelId}
							onManageProviders={manageProviders}
							{...(draft.current && { initialDraft: draft.current })}
							onDraftChange={trackDraft}
							onModelChange={(next) => {
								const changed =
									next.provider !== activeProvider ||
									next.modelId !== activeModelId ||
									next.thinkingLevel !== activeThinking;
								if (!changed && !preference.isError) return;
								session.setModel(next);
								if (!project && id === defaultAgentId) preference.mutate(next);
							}}
							onSend={handleSend}
							placeholder={id === defaultAgentId ? t("Ask tome anything…") : t("Describe your task…")}
							providerId={activeProvider}
							skills={availableSkills}
							thinkingLevel={activeThinking}
						/>
						<div className="prompt-context">
							<ProfilePicker />
							{!disabled.includes("projects") && (
								<ProjectPicker
									agents={agents}
									defaultAgentId={id}
									projects={projects}
									{...(project !== undefined && { project })}
									unavailable={!!projectId && !project}
									disabled={pending}
									select={(next) => {
										if (pending) return;
										preference.reset();
										choose(next?.id ?? "");
									}}
								/>
							)}
							<WorkLocation
								compact={profiles.length > 1}
								{...(activeAgent !== undefined && { agent: activeAgent })}
								navigate={onNavigate}
							/>
						</div>
					</div>
				</div>
				{!catalogue.needsSetup && !personal?.paused && !workingChannels.length && (
					<SuggestedPrompts project={!!project} onChoose={(text) => appendDraft.current?.(text)} />
				)}
				<div className="space-y-5 empty:hidden mt-4">
					{workingChannels.length > 0 && (
						<ChatList
							projects={projects}
							title={t("In progress")}
							chats={workingChannels}
							onNavigate={onNavigate}
						/>
					)}
					<HomeWidgets navigate={onNavigate} />
					<WorkspaceOutlet slot="Home" value={{ navigate: onNavigate }} />
					{recent.length > 0 && (
						<div className="home-recents">
							<ChatList projects={projects} title={t("Recent chats")} chats={recent} onNavigate={onNavigate} />
						</div>
					)}
				</div>
			</div>
		</div>
	);
}
