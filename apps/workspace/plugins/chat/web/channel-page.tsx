import { WorkspaceOutlet } from "@/extensions/workspace-parts";
import { useLabels } from "@/lib/language";
import { Schedule, canSchedule, schedulingAvailable } from "../../inbox/web/automations";
import { latestReply } from "../latest-reply";
import { modelTimeout } from "../model-timeout";
import { ReplyTimeout } from "./reply-timeout";
import { SearchResult } from "./search-result";
import { isModalOpen, useViewport } from "@/lib/use-viewport";
import { PageRequest } from "@/components/page-request";
import { modelSelection } from "../../providers/model-selection";
import {
	PreviewDraftSchema,
	canUseApp,
	type McpServerConfig,
	type ChannelDetail,
	type ApprovalDecision,
	type DiscussionSummary,
	type ModelCatalogue,
	type Skill,
	type TranscriptMessage,
} from "@tome/shared";
import { Type } from "typebox";
import { type Navigate, channelPath } from "../../../web/src/lib/workspace-routes";
import { ShareButton, ShareSetup } from "../../sharing/web/share-button";
import { readPreference, writePreference } from "@/lib/device-preferences";
import { QuoteSelection } from "./quote-selection";
import { WorkLocation } from "../../devices/web/work-location";
import { groupMessages, MessageQueue, SendingMessage } from "./message-queue";
import { AgentBar } from "../../subagents/web/agent-bar";
import { mergeLiveReply, unreadReplyAt } from "./live-reply";
import { useReplySteps } from "./reply-steps";
import { useReadReceipt } from "./use-read-receipt";
import { exportTranscript, previousInput, prependHistory, refreshHistory } from "./transcript-history";
import { availablePanels } from "../../workspace/web/project-view";
import { useLayout } from "../../workspace/web/layout";
import {
	ArrowLeft01Icon,
	ComputerIcon,
	SidebarRight01Icon,
	CommandLineIcon,
	TimelineIcon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { NavigationMenu, OpenNavigation, MobileNavigation } from "../../workspace/web/mobile-navigation";
import { lazy, Suspense, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useMessageRequest } from "./use-message-request";
import { useConversationDraft } from "./conversation-draft";
import { AnswerDraft, useAnswerDraft } from "./answer-draft";
import { useCompaction } from "./compaction";

import { SubagentThreads } from "../../subagents/web/threads";
import { RepositoryMenu } from "../../git/web/repository-menu";
import { ThreadSidebar } from "../../workspace/web/thread-sidebar";
import { OpenDocument } from "../../attachments/web/document-preview";
import { ApprovalCard } from "../../approvals/web/approval-card";
import { ConversationDetails } from "./conversation-details";
import { useWorkspace, WorkspaceView } from "@/extensions/workspace-context";
import { Badge, Button } from "@/components/ui/primitives";
import { api } from "@/lib/workspace-api";
import { requestData } from "@/lib/http-client";
import { isPairedDevice } from "@/lib/session-token";
import { ActiveViews, type FileLocation, useSessionViews } from "@/extensions/conversation-views";
import { WorkspacePane } from "../../workspace/web/workspace-pane";
import { useWorkspaceView } from "../../workspace/web/use-workspace-view";
import { useReplyEffect } from "../../appearance/web/reply-effect";
import { chatTitle } from "@/lib/display-format";
import { subscribeStreamErrors } from "@/lib/server-events";

const ContextPicker = lazy(() => import("../../connections/web/context-picker"));
const ChatSteps = lazy(() => import("./chat-steps"));
const ConversationSettings = lazy(() => import("./conversation-settings"));
const ShareDialog = lazy(async () => ({ default: (await import("../../sharing/web/access-panel")).ShareDialog }));

export function ChannelPage({
	apps,
	entryId,
	opening,
	settingsOpen,
	sharingEnabled,
	discussion,
	channelId,
	compactSpacing,
	catalogue,
	skills,
	onNavigate,
	onChatCreated,
	onCollapseSidebar,
}: {
	settingsOpen: boolean;
	apps: McpServerConfig[];
	entryId?: number;
	opening: boolean;
	sharingEnabled?: boolean;
	discussion?: DiscussionSummary;
	channelId: string;
	compactSpacing: boolean;
	catalogue: ModelCatalogue;
	skills: Skill[];
	onNavigate: Navigate;
	onChatCreated: (id: string) => Promise<void>;
	onCollapseSidebar?: () => void;
}) {
	const t = useLabels();

	const queryClient = useQueryClient();
	const { Layout, MessageInput, Transcript } = useWorkspace();
	const [documentId, setDocumentId] = useState("");
	const [location, setLocation] = useState<FileLocation>({ folder: "." });
	const [pickingContext, setPickingContext] = useState(false);
	const [accessOpen, setAccessOpen] = useState(false);
	const { send: sendBranch } = useMessageRequest();
	const { send: forkOnly } = useMessageRequest();
	const sharedDraft = useRef({ text: "" });
	const [streamError, setStreamError] = useState<string | null>(null);
	const detailsTrigger = useRef<HTMLButtonElement>(null);
	const view = useRef<HTMLDivElement>(null);
	const [forking, setForking] = useState(false);
	const [scheduling, setScheduling] = useState(false);
	const [editingTitle, setEditingTitle] = useState(false);
	const [titleDraft, setTitleDraft] = useState("");
	const titleInputRef = useRef<HTMLInputElement>(null);
	const titleButtonRef = useRef<HTMLButtonElement>(null);
	const restoreTitleFocus = useRef(false);
	const {
		mutate: updateSettings,
		isPending: savingSettings,
		error: settingsError,
	} = useMutation({
		scope: { id: `conversation-settings/${channelId}` },
		mutationFn: (patch: Parameters<typeof api.updateChannel>[1]) => api.updateChannel(channelId, patch),
		onMutate: () => setStreamError(null),
		onSettled: () => queryClient.invalidateQueries({ queryKey: ["channel", channelId] }),
		onError: (error) => setStreamError(error.message),
	});

	useLayoutEffect(() => {
		if (editingTitle) titleInputRef.current?.focus();
		else if (restoreTitleFocus.current) {
			restoreTitleFocus.current = false;
			titleButtonRef.current?.focus();
		}
	}, [editingTitle]);

	const readingHistory = useRef(false);
	const readingSteps = useRef(false);
	const approvals = useRef<HTMLElement>(null);
	const [reading, setReading] = useState(false);
	const followLatest = useRef<() => void>(null);
	const onReadingHistory = useCallback((reading: boolean) => {
		readingHistory.current = reading;
		setReading(reading);
	}, []);
	const detailQuery = useQuery({
		queryKey: ["channel", channelId],
		// Only open threads receive live queue snapshots. Show the cache immediately,
		// then reconcile a returning parent or helper even inside the normal freshness window.
		refetchOnMount: "always",
		queryFn: async ({ queryKey, signal }) => {
			const cached = () => queryClient.getQueryData<ChannelDetail>(queryKey);
			const before = cached();
			const snapshot = await api.getChannel(channelId);
			const history = await refreshHistory(
				snapshot,
				() => (readingHistory.current || readingSteps.current ? cached() : undefined),
				signal,
			);
			return {
				...history,
				streaming: mergeLiveReply(snapshot, before, cached()?.streaming),
			};
		},
	});

	useEffect(() => {
		return subscribeStreamErrors((id, error) => {
			if (id === channelId) setStreamError(error);
		});
	}, [channelId]);

	const detail = detailQuery.data;
	const inputDraft = useConversationDraft(channelId, detail);
	const { send, forget } = useMessageRequest(inputDraft.retry);
	const { appendDraft } = inputDraft;
	const compaction = useCompaction(channelId, detail?.compaction);
	const queues = useMemo(() => groupMessages(detail?.messageQueue), [detail?.messageQueue]);
	const replyId = useReplyEffect(detail);
	useEffect(() => {
		if (detail?.streaming.runId) setStreamError((error) => (modelTimeout(error) ? null : error));
	}, [detail?.streaming.runId]);
	const last = detail?.messages.at(-1);
	const steps = useReplySteps(detail?.messages);
	const reply = detail && latestReply(detail.messages);

	const { disabled, openingPanel } = useLayout();
	const sidebarKey = "tome.thread-sidebar";
	const [showSidebar, setShowSidebar] = useState(false);
	useEffect(() => {
		const wide = window.matchMedia("(min-width: 1152px)");
		const sync = () => {
			if (!isModalOpen()) setShowSidebar(wide.matches && readPreference(sidebarKey) === "open");
		};
		sync();
		wide.addEventListener("change", sync);
		return () => wide.removeEventListener("change", sync);
	}, []);
	function sidebar(visible: boolean) {
		setShowSidebar(visible);
		if (window.innerWidth < 1152) return;
		writePreference(sidebarKey, visible ? "open" : "closed");
	}
	const mobile = useContext(NavigationMenu);
	const computerEnabled = !disabled.includes("computer");
	const viewport = useViewport();
	const initialPanel =
		viewport !== "phone" &&
		openingPanel &&
		availablePanels(disabled).includes(openingPanel) &&
		detail?.channel.startedBy === "user" &&
		!detail.channel.movedTo
			? openingPanel
			: null;
	const workspace = useWorkspaceView(
		channelId,
		detail?.streaming,
		onNavigate,
		settingsOpen,
		computerEnabled,
		initialPanel,
		onCollapseSidebar,
	);
	const covered = settingsOpen || mobile?.expanded || (workspace.tab && (viewport === "phone" || workspace.expanded));
	const unread =
		!entryId &&
		!reading &&
		!covered &&
		detail &&
		reply?.status === "done" &&
		!detail.streaming?.active &&
		reply.message.content.trim().startsWith(detail.channel.lastMessage ?? "")
			? unreadReplyAt(detail.channel)
			: undefined;
	useReadReceipt(channelId, unread);
	const { active, panes } = useSessionViews(detail);
	const wide = viewport === "wide";
	const shortcuts = useMemo(
		() =>
			panes.flatMap(({ view, tab, calls }) => {
				const shortcut = view.shortcut?.(calls);
				return shortcut ? [{ ...shortcut, tab, icon: view.icon }] : [];
			}),
		[panes],
	);
	const root = computerEnabled && !detail?.channel.movedTo ? detail?.agent.workspaceDir : undefined;
	const fileAgentId = detail?.agent.id;
	const browse = useCallback(
		(next: FileLocation) => {
			if (next.file) {
				void queryClient.invalidateQueries({ queryKey: ["workspace-file", fileAgentId, channelId, next.file] });
			}
			setLocation(next);
		},
		[queryClient, fileAgentId, channelId],
	);
	const notesEnabled = detail?.channel.startedBy === "user" && !disabled.includes("notes");
	const activeViews = useMemo(
		() => ({
			views: active,
			select: workspace.select,
			tab: workspace.tab,
			files: { root, location, go: browse },
			documents: notesEnabled ? { id: documentId, choose: setDocumentId } : undefined,
		}),
		[active, workspace.select, workspace.tab, root, location, browse, notesEnabled, documentId],
	);
	const { openDocument, preview, showDraft } = workspace;
	const liveEnabled = !disabled.includes("preview") && !disabled.includes("computer");
	const { data: latest } = useQuery({
		queryKey: ["live-preview", channelId],
		queryFn: ({ signal }) =>
			requestData(
				Type.Union([PreviewDraftSchema, Type.Null()]),
				`/api/channels/${encodeURIComponent(channelId)}/preview`,
				{ signal },
			),
		enabled: liveEnabled,
		staleTime: 0,
		retry: false,
	});
	const draft = liveEnabled ? latest : null;
	useEffect(() => {
		if (draft && !preview) showDraft();
	}, [draft, showDraft, preview]);
	useEffect(() => {
		if (workspace.tab?.startsWith("view:") && !panes.some((pane) => pane.tab === workspace.tab))
			workspace.select(null);
	}, [panes, workspace.tab, workspace.select]);
	const answerDraft = useAnswerDraft(
		channelId,
		!!detail && !detail.readOnly && !detail.channel.movedTo,
		inputDraft,
		workspace.select,
	);

	if (!detail) return <PageRequest subject="conversation" query={detailQuery} home={() => onNavigate("/")} />;

	const { channel, agent, messages, pendingApprovals, subagents, streaming, earlierThrough } = detail;
	const timeout = !streaming.runId && !last?.errorMessage && modelTimeout(streamError ?? detail.modelTimeout);
	const loadEarlier = async () => {
		if (earlierThrough === undefined) return;
		const page = await api.getEarlierMessages(channelId, earlierThrough);
		queryClient.setQueryData<ChannelDetail>(["channel", channelId], (current) =>
			current?.earlierThrough === earlierThrough ? prependHistory(current, page) : current,
		);
	};
	const contextApps =
		channel.startedBy === "user" &&
		!channel.parentChannelId &&
		!detail.readOnly &&
		!discussion &&
		!disabled.includes("connections")
			? apps.filter((app) => app.context && app.status === "connected" && canUseApp(agent, app))
			: [];
	const canShowThreads =
		subagents.length > 0 || (agent.allowSubagents && agent.enabledTools.includes("spawn_subagent"));
	const scheduleEnabled = schedulingAvailable(disabled) && canSchedule(channel);
	const project = agent.kind === "project" && !disabled.includes("projects");
	const { parentChannelId } = channel;
	const displayTitle = chatTitle(channel, t("Untitled chat"));
	const { provider, modelId } = modelSelection(
		catalogue,
		channel.modelProvider ?? agent.provider,
		channel.modelId ?? agent.modelId,
	);
	const model = {
		provider,
		modelId,
		thinkingLevel: channel.thinkingLevel ?? agent.thinkingLevel ?? catalogue.defaultThinking,
	};
	const reportError = (error: unknown) => setStreamError(error instanceof Error ? error.message : String(error));
	const refresh = (cancelRefetch = true) =>
		queryClient.invalidateQueries({ queryKey: ["channel", channelId] }, { cancelRefetch });
	const messageData = (message: TranscriptMessage) => ({
		attachmentIds: message.attachments?.map((a) => a.id) ?? [],
		skillSlug: message.skillSlug ?? null,
	});

	const quote = channel.movedTo
		? {}
		: {
				onQuote: (text: string) =>
					appendDraft.current?.(`> ${text.split(/\r\n?|\n|\u2028|\u2029/).join("\n> ")}\n\n`),
			};
	const handleSend = async (payload: {
		content: string;
		attachmentIds: string[];
		skillSlug: string | null;
		delivery?: "steer" | "followUp";
	}) => {
		if (compaction.sendPaused) throw new Error(t("Keep typing. You can send when it finishes."));
		if (entryId) onNavigate(channelPath(channelId));
		setStreamError(null);
		for (const message of queues.get(channelId) ?? []) {
			if (message.status === "unanswered") forget(message.requestId);
		}
		await send(
			channelId,
			{
				content: payload.content,
				attachmentIds: payload.attachmentIds,
				skillSlug: payload.skillSlug,
				...model,
				delivery: payload.delivery ?? "followUp",
			},
			(request) => api.sendMessage(channelId, request),
		);
		followLatest.current?.();
		// A socket notification may already be loading this message.
		void refresh(false);
	};

	const handleFork = async (atEntryId?: number) => {
		if (forking) return;
		setForking(true);
		setStreamError(null);
		try {
			const forked = await forkOnly(channelId, { atEntryId }, ({ requestId }) =>
				api.forkChannel(channelId, atEntryId, requestId),
			);
			await onChatCreated(forked.id);
		} finally {
			setForking(false);
		}
	};

	const branch = async (original: TranscriptMessage, atEntryId?: number, replacement?: string) => {
		setStreamError(null);
		const boundary = atEntryId ?? 0;
		const input = { ...messageData(original), ...model, content: replacement ?? original.content };
		await sendBranch(`${channelId}/${boundary}`, input, async (request) => {
			const { id } = await api.forkChannel(channelId, boundary, request.requestId);
			await api.sendMessage(id, request);
			await onChatCreated(id);
		});
	};

	const handleEditAndFork = async (index: number, replacement?: string) => {
		const original = messages[index];
		if (original?.role === "user")
			await branch(original, index === 0 ? earlierThrough : messages[index - 1]?.forkEntryId, replacement);
	};
	const handleRegenerate = (index: number) => {
		void previousInput(channelId, detail, index)
			.then(({ message, boundary }) => branch(message, boundary))
			.catch(reportError);
	};
	const retry = (index: number) => {
		void previousInput(channelId, detail, index)
			.then(({ message }) => handleSend({ content: message.content, ...messageData(message) }))
			.catch(reportError);
	};

	const handleDecideApproval = async (approvalId: string, decision: ApprovalDecision) => {
		await api.decideApproval(approvalId, decision);
		void refresh();
	};

	const spokenReply =
		!channel.busy && !streaming.active && reply?.status === "done" && reply.message.content.trim()
			? reply.message
			: undefined;

	const canShare = channel.startedBy === "user";
	const canSetUpSharing =
		canShare && !channel.movedTo && !sharingEnabled && !isPairedDevice() && !disabled.includes("devices");
	const sharing =
		sharingEnabled && canShare
			? {
					channelId,
					saved: sharedDraft.current,
					...(spokenReply?.content !== undefined && { answer: spokenReply?.content }),
					manage: () => setAccessOpen(true),
					accessOpen,
					addToChat: (body: string) => {
						workspace.select(null);
						appendDraft.current?.(body);
					},
				}
			: undefined;
	const saveTitle = () => {
		setEditingTitle(false);
		const trimmed = titleDraft.trim();
		if (trimmed && trimmed !== displayTitle) updateSettings({ summary: trimmed });
	};

	const panelButtons = shortcuts.map(({ tab, icon, label, description, detail: counts }) => (
		<button
			type="button"
			key={tab}
			aria-description={description}
			title={description ? `${label} · ${description}` : label}
			aria-expanded={workspace.tab === tab}
			onClick={() => workspace.select(workspace.tab === tab ? null : tab)}
			className="flex cursor-pointer items-center gap-1.5 rounded-lg px-2 py-1.5 text-[13px] hover:bg-accent aria-expanded:bg-secondary"
		>
			{icon && <HugeiconsIcon icon={icon} size={15} />}
			<span className={wide && counts ? "sr-only" : undefined}>{label}</span>
			{counts}
		</button>
	));

	const content = (
		<ActiveViews.Provider value={activeViews}>
			<div ref={view} className="relative min-h-0 flex-1">
				{quote.onQuote && (
					<QuoteSelection
						key={channelId}
						root={view}
						onQuote={(text) => {
							if (window.innerWidth < 768) workspace.select(null);
							quote.onQuote?.(text);
						}}
					/>
				)}
				<Layout
					busy={channel.busy || streaming.active}
					{...(replyId !== undefined && { replyId })}
					header={
						<WorkspaceView
							slot="TitleBar"
							value={{ channelId, title: displayTitle, phone: viewport === "phone", navigate: onNavigate }}
						>
							<header className="chat-header flex h-13 shrink-0 items-center justify-between gap-1 pl-1 pr-2 sm:gap-3 sm:px-4 md:px-5">
								{mobile && !workspace.tab && <OpenNavigation menu={mobile} />}
								<div className="chat-heading flex min-w-0 flex-1 items-center gap-1.5 md:gap-2.5">
									{parentChannelId && (
										<Button
											aria-label={t("Back to parent conversation")}
											onClick={() => onNavigate(channelPath(parentChannelId))}
											size="icon-sm"
											title={t("Back to parent conversation")}
											variant="ghost"
										>
											<HugeiconsIcon icon={ArrowLeft01Icon} size={15} />
										</Button>
									)}
									{(pendingApprovals.length > 0 || channel.busy || streaming.active) && (
										<span
											className={
												"size-2 shrink-0 rounded-full " +
												(pendingApprovals.length ? "bg-warning" : "motion-safe:animate-pulse bg-primary")
											}
											role="status"
											aria-label={pendingApprovals.length ? t("Waiting for approval") : t("Working")}
										/>
									)}
									<div className={editingTitle ? "chat-title flex-1" : "chat-title"}>
										<h1 className={editingTitle ? "min-w-0 flex-1" : "min-w-0 max-w-full"}>
											{editingTitle ? (
												<input
													aria-label={t("Conversation name")}
													className="w-full max-w-md rounded border border-ring bg-card px-1.5 py-0.5 text-sm font-medium text-foreground outline-none"
													onBlur={saveTitle}
													onChange={(e) => setTitleDraft(e.target.value)}
													onKeyDown={(e) => {
														if (e.nativeEvent.isComposing || (e.key !== "Enter" && e.key !== "Escape"))
															return;
														e.preventDefault();
														if (e.key === "Enter") e.currentTarget.blur();
														else setEditingTitle(false);
														restoreTitleFocus.current = true;
													}}
													ref={titleInputRef}
													value={titleDraft}
												/>
											) : (
												<button
													className="block min-h-8 w-full truncate text-left text-[14px] font-semibold tracking-[-0.01em] text-foreground hover:underline cursor-pointer"
													onClick={() => {
														setTitleDraft(displayTitle);
														setEditingTitle(true);
													}}
													ref={titleButtonRef}
													title={t("Rename conversation")}
													type="button"
												>
													{displayTitle}
												</button>
											)}
										</h1>
										<div className="chat-context flex min-w-0 items-center gap-1.5 text-sm text-muted-foreground empty:hidden">
											{project && (
												<button
													className="min-h-9 min-w-0 cursor-pointer truncate rounded-sm text-left hover:text-foreground hover:underline"
													type="button"
													title={agent.name}
													aria-label={t("Back to {name} project", { name: agent.name })}
													onClick={() => onNavigate(`/projects/${agent.id}`)}
												>
													{agent.name}
												</button>
											)}
											{!project && !agent.builtIn && channel.startedBy !== "subagent" && (
												<span className="truncate" title={agent.name}>
													{agent.name}
												</span>
											)}
											{channel.startedBy === "subagent" && (
												<Badge className="block min-w-0 truncate" variant="in-progress">
													{channel.subagentRole || "Subagent"}
												</Badge>
											)}
											{channel.startedBy === "a2a" && (
												<Badge className="block min-w-0 truncate" variant="secondary">
													A2A
												</Badge>
											)}
										</div>
									</div>
									<ConversationDetails
										triggerRef={detailsTrigger}
										openSettings={() => workspace.select("settings")}
										key={channelId}
										detail={detail}
										{...(canShowThreads && { openAgents: () => workspace.select("subagents") })}
										{...(contextApps.length > 0 && { openContext: () => setPickingContext(true) })}
										{...(scheduleEnabled && { openSchedule: () => setScheduling(true) })}
									/>
								</div>

								<div className="chat-actions flex max-w-full shrink-0 items-center gap-1">
									<div className="flex min-w-0 max-w-[24cqw] items-center gap-1 overflow-x-auto empty:hidden">
										<WorkspaceOutlet slot="ChatHeader" value={{ channelId, navigate: onNavigate }} />
									</div>
									{(!showSidebar || workspace.tab) && (
										<RepositoryMenu
											key={channelId}
											detail={detail}
											catalogue={catalogue}
											navigate={onNavigate}
										/>
									)}
									{(sharing || canSetUpSharing) && (
										<ShareButton
											channelId={channelId}
											shared={!!sharing && !!discussion}
											open={accessOpen}
											onClick={() => setAccessOpen(true)}
										/>
									)}
									{computerEnabled && (
										<Button
											aria-label={t("Computer")}
											aria-expanded={workspace.computerOpen}
											onClick={workspace.toggle}
											title={t("Computer")}
											size="icon-sm"
											variant={workspace.computerOpen ? "secondary" : "ghost"}
										>
											<HugeiconsIcon icon={ComputerIcon} size={17} />
										</Button>
									)}
									{computerEnabled && (
										<Button
											size="icon-sm"
											className="hidden @md/chat:inline-flex"
											variant={workspace.tab === "terminal" ? "secondary" : "ghost"}
											aria-label={t("Toggle terminal")}
											title={t("Terminal")}
											onClick={() => workspace.select(workspace.tab === "terminal" ? null : "terminal")}
										>
											<HugeiconsIcon icon={CommandLineIcon} size={17} />
										</Button>
									)}
									{wide && panelButtons}
									<Button
										size="icon-sm"
										variant={showSidebar && !workspace.tab ? "secondary" : "ghost"}
										aria-label={t("Thread sidebar")}
										aria-expanded={showSidebar && !workspace.tab}
										title={t("Thread sidebar")}
										onClick={() => {
											if (workspace.tab) {
												workspace.select(null);
												sidebar(true);
											} else sidebar(!showSidebar);
										}}
									>
										<HugeiconsIcon icon={SidebarRight01Icon} size={17} />
									</Button>
								</div>
							</header>
						</WorkspaceView>
					}
					transcript={
						<OpenDocument.Provider value={openDocument}>
							{entryId ? (
								<SearchResult
									key={entryId}
									channelId={channelId}
									entryId={entryId}
									compactSpacing={compactSpacing}
									agent={agent}
									onLatest={() => onNavigate(channelPath(channelId))}
									{...quote}
								/>
							) : (
								<Transcript
									opening={opening}
									compactSpacing={compactSpacing}
									agent={agent}
									key={channelId}
									messages={messages}
									onReadingHistory={onReadingHistory}
									followLatest={followLatest}
									replyNotice={
										timeout && (
											<ReplyTimeout
												key={last?.id}
												timeout={timeout}
												{...(!channel.movedTo && {
													onDraft: (text: string) => appendDraft.current?.(text),
												})}
											/>
										)
									}
									{...(earlierThrough !== undefined && { onLoadEarlier: loadEarlier })}
									{...quote}
									onEditAndFork={handleEditAndFork}
									onForkFromEntry={(entryId) => void handleFork(entryId).catch(reportError)}
									onQuickPrompt={(text) => {
										void handleSend({ content: text, attachmentIds: [], skillSlug: null }).catch(reportError);
									}}
									onRegenerate={handleRegenerate}
									stepAnswers={steps.answers}
									onShowSteps={(id) => {
										steps.select(id);
										workspace.select("steps");
									}}
									onRetry={retry}
									pendingCount={pendingApprovals.length}
									streaming={streaming}
									subagents={subagents}
								/>
							)}
						</OpenDocument.Provider>
					}
					messageInput={
						<>
							{pendingApprovals.length > 0 && (
								<section
									ref={approvals}
									tabIndex={-1}
									aria-label={t("Needs you")}
									className="thread-width max-h-[min(42dvh,24rem)] shrink overflow-y-auto pt-2"
								>
									{pendingApprovals.map((approval, index) => (
										<ApprovalCard
											approval={approval}
											enableShortcuts={index === 0}
											key={approval.id}
											onDecide={handleDecideApproval}
											className="mb-1"
										/>
									))}
								</section>
							)}
							<div className="shrink-0 pb-4 pt-2">
								<div className="thread-width">
									<div className="work-strip mb-1 flex flex-wrap items-center gap-y-1 text-xs">
										{(steps.hasSteps || streaming.active || channel.busy) && (
											<button
												type="button"
												aria-label={t("Show steps")}
												aria-expanded={workspace.tab === "steps"}
												className="inline-flex min-h-7 items-center gap-1.5 px-2 rounded-lg text-muted-foreground hover:text-foreground hover:bg-accent aria-expanded:bg-secondary cursor-pointer pointer-coarse:min-h-10"
												onClick={() => workspace.select(workspace.tab === "steps" ? null : "steps")}
											>
												<HugeiconsIcon icon={TimelineIcon} size={15} />
												{t("Steps")}
											</button>
										)}
										{!wide && panelButtons}
										{subagents.length > 0 && (
											<AgentBar
												queues={queues}
												key={channelId}
												runs={subagents}
												expanded={workspace.tab === "subagents"}
												toggle={() => workspace.select(workspace.tab === "subagents" ? null : "subagents")}
												open={(id) => onNavigate(channelPath(id))}
											/>
										)}
									</div>
									<MessageQueue
										messages={queues.get(channelId)}
										onWithdraw={async (message, edit) => {
											if (message.status === "queued") {
												await api.withdrawMessage(channelId, message.submissionId);
												void refresh(false);
											}
											inputDraft.withdrawn(message, edit);
										}}
									/>
									{(channel.busy || streaming.active) && (
										<SendingMessage editor={inputDraft} waiting={queues.get(channelId)} />
									)}
									{draft && (workspace.tab !== "preview" || preview) && (
										<button
											type="button"
											className="mb-2 flex w-fit max-w-full cursor-pointer items-center gap-2 rounded-lg bg-secondary px-3 py-2 text-sm hover:bg-accent"
											onClick={() => openDocument(null)}
										>
											<span className="shrink-0 text-primary">{t("Live draft")}</span>
											<span className="truncate">{draft.filename}</span>
											<span aria-hidden="true">→</span>
										</button>
									)}
									{channel.movedTo ? (
										<div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-muted p-3 text-sm">
											<p className="break-words min-w-0" role="status">
												{channel.movePending
													? `${t("Waiting for confirmation from {host}", { host: channel.movedTo })}.`
													: t("Transferred to {host}.", { host: channel.movedTo })}
											</p>
											{!isPairedDevice() && !disabled.includes("devices") && (
												<Button size="sm" variant="outline" onClick={() => onNavigate("/settings/devices")}>
													{channel.movePending ? t("Resume in Devices") : t("Open Devices")}
												</Button>
											)}
										</div>
									) : (
										<div className="prompt-stack chat-prompt" ref={answerDraft.attach}>
											<MessageInput
												onChatCreated={onChatCreated}
												appendDraft={appendDraft}
												{...(inputDraft.initial && { initialDraft: inputDraft.initial })}
												opening={inputDraft.input}
												waiting={queues.get(channelId)}
												agentId={agent.id}
												hasReadTool={agent.enabledTools.includes("read")}
												mentionNames={() => [
													...messages.flatMap((m) =>
														m.guest ? [{ kind: "Person" as const, name: m.guest.name }] : [],
													),
													...subagents.map((task) => ({
														kind: "Subagent" as const,
														name: task.role || task.targetAgentName,
													})),
													...contextApps.map((app) => ({ kind: "App" as const, name: app.name })),
													...(disabled.includes("tools")
														? []
														: agent.enabledTools.map((name) => ({ kind: "Tool" as const, name }))),
												]}
												onNavigate={onNavigate}
												readOnly={detail.readOnly ?? false}
												actions={[
													{
														slug: "steps",
														title: t("Show steps"),
														run: () => {
															steps.select("");
															workspace.select("steps");
														},
													},
													{
														slug: "status",
														title: t("Conversation details and usage"),
														run: () => detailsTrigger.current?.click(),
													},
													...panes.map(({ view, tab }) => ({
														slug: view.command,
														title: view.title,
														run: () => workspace.select(tab),
													})),
													{
														slug: "compact",
														title: compaction.running ? t("Compacting context…") : t("Compact context"),
														acceptsArgs: true,
														background: true,
														disabled: compaction.running,
														run: (instructions) => {
															setStreamError(null);
															return compaction.start(instructions);
														},
													},
													...(contextApps.length
														? [
																{
																	slug: "context",
																	title: t("Add a resource or prompt from an app"),
																	run: () => setPickingContext(true),
																},
															]
														: []),
													...(scheduleEnabled
														? [
																{
																	slug: "schedule",
																	title: t("Schedule a task or check upcoming work"),
																	run: () => setScheduling(true),
																},
															]
														: []),
													{
														slug: "fork",
														leavesChat: true,
														title: t("Branch this conversation"),
														run: () => handleFork(),
													},
													...(messages.length || earlierThrough !== undefined
														? [
																{
																	slug: "export",
																	title: t("Export conversation as Markdown"),
																	run: () =>
																		exportTranscript(channelId, detail, displayTitle, agent.name),
																},
															]
														: []),
												]}
												{...(spokenReply && {
													voiceReply: { id: spokenReply.id, text: spokenReply.content },
												})}
												approvalMode={channel.approvalMode}
												defaultPolicy={agent.toolPolicy}
												onApprovalModeChange={(approvalMode) => updateSettings({ approvalMode })}
												busy={channel.busy || streaming.active}
												sendPaused={compaction.sendPaused}
												catalogue={catalogue}
												channelId={channelId}
												key={channelId}
												modelId={model.modelId}
												onManageProviders={() => onNavigate("/settings/providers")}
												onModelChange={({ provider, modelId, thinkingLevel }) =>
													void updateSettings({ modelProvider: provider, modelId, thinkingLevel })
												}
												onSend={handleSend}
												onStop={() =>
													streaming.runId &&
													void api.stopChannel(channelId, streaming.runId).catch(reportError)
												}
												placeholder={messages.length ? t("Ask a follow-up…") : t("Ask tome anything…")}
												providerId={model.provider}
												skills={skills.filter(
													(skill) => !skill.agentIds.length || skill.agentIds.includes(agent.id),
												)}
												thinkingLevel={model.thinkingLevel}
											/>
											<div className="contents @min-[38rem]:flex @min-[38rem]:items-center @min-[38rem]:justify-between">
												<div className="prompt-context min-w-0">
													<WorkLocation
														key={`location-${channelId}`}
														agent={agent}
														chat={channel}
														navigate={onNavigate}
													/>
												</div>
												{compaction.status}
											</div>
										</div>
									)}
									{streamError && streamError !== last?.errorMessage && !timeout && (
										<p
											role="alert"
											className="mt-2 max-h-40 overflow-y-auto text-xs text-destructive [overflow-wrap:anywhere]"
										>
											{streamError}
										</p>
									)}
								</div>
							</div>
						</>
					}
					pane={
						workspace.tab ? (
							<WorkspacePane
								wide={workspace.expanded}
								setWide={workspace.setExpanded}
								automatic={workspace.automatic}
								steps={
									<OpenDocument.Provider value={openDocument}>
										<ChatSteps
											key={channelId}
											detail={detail}
											loadEarlier={loadEarlier}
											reading={readingSteps}
											history={steps}
											review={() => {
												workspace.select(null);
												requestAnimationFrame(() => approvals.current?.focus());
											}}
										/>
									</OpenDocument.Provider>
								}
								userConversation={channel.startedBy === "user"}
								settings={
									<ConversationSettings
										detail={detail}
										catalogue={catalogue}
										model={model}
										saving={savingSettings}
										error={settingsError}
										update={updateSettings}
										navigate={onNavigate}
									/>
								}
								channelId={channelId}
								agent={agent}
								tab={workspace.tab}
								select={workspace.select}
								preview={preview ?? draft ?? null}
								busy={channel.busy || streaming.active}
								onChangeDraft={(problem) => {
									if (!draft && !problem) return;
									if (window.innerWidth < 768) workspace.select(null);
									appendDraft.current?.(
										problem
											? `${t("Please fix this app preview error.")}\n${problem}`
											: `${t("In {name},", { name: draft?.filename ?? "" })} `,
									);
								}}
								{...(sharing !== undefined && { sharing })}
								subagents={
									(subagents.length > 0 || workspace.tab === "subagents") && (
										<SubagentThreads
											queues={queues}
											runs={subagents}
											onOpen={(id) => onNavigate(channelPath(id))}
										/>
									)
								}
								panes={panes}
							/>
						) : (
							showSidebar && (
								<ThreadSidebar
									catalogue={catalogue}
									close={() => sidebar(false)}
									detail={detail}
									navigate={onNavigate}
									select={workspace.select}
									changes={panes.some((p) => p.tab === "view:changes")}
								/>
							)
						)
					}
				/>
			</div>
			{pickingContext && (
				<Suspense fallback={null}>
					<ContextPicker
						apps={contextApps}
						channelId={channelId}
						close={() => setPickingContext(false)}
						insert={(body) => appendDraft.current?.(body)}
					/>
				</Suspense>
			)}
			{canSetUpSharing && accessOpen && (
				<ShareSetup
					close={() => setAccessOpen(false)}
					setup={() => {
						setAccessOpen(false);
						onNavigate("/settings/devices");
					}}
				/>
			)}
			{sharing && accessOpen && (
				<Suspense fallback={null}>
					<ShareDialog
						key={channelId}
						channelId={channelId}
						close={() => setAccessOpen(false)}
						discuss={() => {
							setAccessOpen(false);
							workspace.select("sharing");
						}}
					/>
				</Suspense>
			)}
			{mobile && <MobileNavigation {...mobile} {...(computerEnabled && { session: workspace })} />}
			{scheduleEnabled && scheduling && (
				<Suspense
					fallback={
						<span role="status" className="sr-only">
							{t("Loading schedule…")}
						</span>
					}
				>
					<Schedule key={channelId} channelId={channelId} close={() => setScheduling(false)} />
				</Suspense>
			)}
		</ActiveViews.Provider>
	);
	return <AnswerDraft.Provider value={answerDraft.add}>{content}</AnswerDraft.Provider>;
}
