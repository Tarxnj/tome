import { PreviewDraftSchema } from "@tome/shared";
import { Type } from "typebox";
import { type Navigate, channelPath } from "../../../web/src/lib/workspace-routes";
import { ShareButton } from "../../sharing/web/share-button";
import { readPreference, writePreference } from "@/lib/device-preferences";
import { WorkLocation } from "../../devices/web/work-location";
import { AgentBar } from "../../subagents/web/agent-bar";
import { prependHistory, refreshHistory, mergeLiveReply, unreadReplyAt } from "./live-reply";
import { exportTranscript, previousInput } from "./transcript-history";
import { useLayout } from "../../workspace/web/layout";
import type {
	ChannelDetail,
	ApprovalDecision,
	DiscussionSummary,
	ModelCatalogue,
	Skill,
	TranscriptMessage,
} from "@tome/shared";
import {
	ArrowLeft01Icon,
	Folder01Icon,
	ComputerIcon,
	SidebarRight01Icon,
	CommandLineIcon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { SessionMenu, MobileNavigation } from "../../workspace/web/mobile-navigation";
import { lazy, Suspense, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useMessageRequest } from "./use-message-request";

import { SubagentThreads } from "../../subagents/web/threads";
import { ThreadSidebar } from "../../workspace/web/thread-sidebar";
import { OpenDocument, type PreviewFile } from "../../attachments/web/document-preview";
import { ApprovalCard } from "../../approvals/web/approval-card";
import { ConversationDetails } from "./conversation-details";
import { useWorkspace } from "@/extensions/workspace-context";
import { Badge, Button } from "@/components/ui/primitives";
import { api } from "@/lib/workspace-api";
import { requestData } from "@/lib/http-client";
import { isPairedDevice } from "@/lib/session-token";
import { ActiveViews, useSessionViews } from "@/extensions/conversation-views";
import { WorkspacePane } from "../../workspace/web/workspace-pane";
import { useWorkspaceView } from "../../workspace/web/use-workspace-view";
import { useReplyEffect } from "../../appearance/web/reply-effect";
import { chatTitle } from "@/lib/display-format";
import { subscribeStreamErrors } from "@/lib/server-events";

const Schedule = lazy(async () => ({ default: (await import("../../inbox/web/schedule")).Schedule }));
const ShareDialog = lazy(async () => ({ default: (await import("../../sharing/web/access-panel")).ShareDialog }));

export function ChannelPage({
	sharingEnabled,
	discussion,
	channelId,
	compactSpacing,
	catalogue,
	skills,
	onNavigate,
	onCollapseSidebar,
}: {
	sharingEnabled?: boolean;
	discussion?: DiscussionSummary;
	channelId: string;
	compactSpacing: boolean;
	catalogue: ModelCatalogue;
	skills: Skill[];
	onNavigate: Navigate;
	onCollapseSidebar?: () => void;
}) {
	const queryClient = useQueryClient();
	const { Layout, MessageInput, Transcript } = useWorkspace();
	const [preview, setPreview] = useState<PreviewFile | null>(null);
	const [accessOpen, setAccessOpen] = useState(false);
	const send = useMessageRequest();
	const sharedDraft = useRef({ text: "" });
	const appendDraft = useRef<(body: string) => void>(null);
	const [streamError, setStreamError] = useState<string | null>(null);
	const [actionNotice, setActionNotice] = useState<string | null>(null);
	const detailsTrigger = useRef<HTMLButtonElement>(null);
	const [forking, setForking] = useState(false);
	const [scheduling, setScheduling] = useState(false);
	const [compacting, setCompacting] = useState(false);
	const [editingTitle, setEditingTitle] = useState(false);
	const [titleDraft, setTitleDraft] = useState("");
	const titleInputRef = useRef<HTMLInputElement>(null);
	const titleButtonRef = useRef<HTMLButtonElement>(null);
	const restoreTitleFocus = useRef(false);
	const savingTitleRef = useRef(false);
	const noticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

	useLayoutEffect(() => {
		if (editingTitle) titleInputRef.current?.focus();
		else if (restoreTitleFocus.current) {
			restoreTitleFocus.current = false;
			titleButtonRef.current?.focus();
		}
	}, [editingTitle]);

	const detailQuery = useQuery({
		queryKey: ["channel", channelId],
		queryFn: async ({ queryKey }) => {
			const cached = () => queryClient.getQueryData<ChannelDetail>(queryKey);
			const before = cached();
			const snapshot = await api.getChannel(channelId);
			const current = cached();
			return {
				...refreshHistory(snapshot, current),
				streaming: mergeLiveReply(snapshot, before, current?.streaming),
			};
		},
	});

	useEffect(() => {
		setStreamError(null);
		setAccessOpen(false);
		setActionNotice(null);
		setEditingTitle(false);
		setPreview(null);
		setScheduling(false);
		setTitleDraft("");
		return subscribeStreamErrors((id, error) => {
			if (id === channelId) setStreamError(error);
		});
	}, [channelId]);

	useEffect(() => {
		return () => {
			if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
		};
	}, []);

	const detail = detailQuery.data;
	const replyId = useReplyEffect(detail);
	const last = detail?.messages.at(-1);
	const unread =
		detail &&
		last?.role === "assistant" &&
		!last.isCompaction &&
		!detail.streaming?.active &&
		last.content.trim().startsWith(detail.channel.lastMessage ?? "")
			? unreadReplyAt(detail.channel)
			: undefined;
	useEffect(() => {
		if (!unread) return;
		const acknowledge = () => {
			if (document.visibilityState !== "visible") return;
			void api
				.markRead(channelId, unread)
				.catch(() => queryClient.invalidateQueries({ queryKey: ["channel", channelId] }));
		};
		acknowledge();
		document.addEventListener("visibilitychange", acknowledge);
		return () => document.removeEventListener("visibilitychange", acknowledge);
	}, [channelId, unread, queryClient]);

	const { disabled } = useLayout();
	const sidebarKey = "tome.thread-sidebar";
	const [showSidebar, setShowSidebar] = useState(false);
	useEffect(() => {
		const wide = window.matchMedia("(min-width: 1152px)");
		const sync = () => {
			setShowSidebar(wide.matches && readPreference(sidebarKey) === "open");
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
	const mobile = useContext(SessionMenu);
	const computerEnabled = !disabled.includes("computer");
	const workspace = useWorkspaceView(channelId, detail?.streaming, onCollapseSidebar, computerEnabled);
	const { active, panes } = useSessionViews(detail);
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
	const showDraft = workspace.showDraft;
	useEffect(() => {
		if (draft && !preview) showDraft();
	}, [draft, showDraft, preview]);
	useEffect(() => {
		if (workspace.tab?.startsWith("view:") && !panes.some((pane) => pane.tab === workspace.tab))
			workspace.select(null);
	}, [panes, workspace.tab, workspace.select]);

	if (detailQuery.isLoading) {
		return (
			<div className="flex h-full items-center justify-center text-sm text-muted-foreground">
				Loading conversation…
			</div>
		);
	}

	if (detailQuery.isError && !detailQuery.data) {
		return (
			<div className="flex h-full flex-col items-center justify-center gap-3 text-center p-6">
				<p className="text-base font-medium text-foreground">Could not load conversation</p>
				<p className="max-w-sm text-xs text-muted-foreground">
					{detailQuery.error instanceof Error ? detailQuery.error.message : "Request failed"}
				</p>
				<div className="flex items-center gap-2">
					<Button onClick={() => void detailQuery.refetch()} variant="outline">
						Retry
					</Button>
					<Button onClick={() => onNavigate("/")} variant="ghost">
						Back to Home
					</Button>
				</div>
			</div>
		);
	}

	if (!detail) {
		return (
			<div className="flex h-full flex-col items-center justify-center gap-3 text-center p-6">
				<p className="text-base font-medium text-foreground">Conversation not found</p>
				<Button onClick={() => onNavigate("/")} variant="outline">
					Back to Home
				</Button>
			</div>
		);
	}

	const { channel, agent, messages, pendingApprovals, subagents, streaming, earlierThrough } = detail;
	const loadEarlier = async () => {
		if (earlierThrough === undefined) return;
		const page = await api.getEarlierMessages(channelId, earlierThrough);
		queryClient.setQueryData<ChannelDetail>(["channel", channelId], (current) =>
			current?.earlierThrough === earlierThrough ? prependHistory(current, page) : current,
		);
	};
	const canShowThreads =
		subagents.length > 0 || (agent.allowSubagents && agent.enabledTools.includes("spawn_subagent"));
	const scheduleEnabled =
		channel.startedBy === "user" && !channel.movedTo && !disabled.includes("inbox") && !isPairedDevice();
	const project = agent.kind === "project" && !disabled.includes("projects");
	const { parentChannelId } = channel;
	const displayTitle = chatTitle(channel);
	const model = {
		provider: channel.modelProvider ?? agent.provider ?? catalogue.defaultProvider,
		modelId: channel.modelId ?? agent.modelId ?? catalogue.defaultModel,
		thinkingLevel: channel.thinkingLevel ?? agent.thinkingLevel ?? catalogue.defaultThinking,
	};
	const reportError = (error: unknown) => setStreamError(error instanceof Error ? error.message : String(error));
	const refresh = () => queryClient.invalidateQueries({ queryKey: ["channel", channelId] });
	const openBranch = async (id: string) => {
		await queryClient.invalidateQueries({ queryKey: ["bootstrap"] });
		onNavigate(channelPath(id));
	};
	const messageData = (message: TranscriptMessage) => ({
		attachmentIds: message.attachments?.map((a) => a.id) ?? [],
		skillSlug: message.skillSlug ?? null,
	});

	const handleSend = async (payload: {
		content: string;
		attachmentIds: string[];
		skillSlug: string | null;
		delivery?: "steer" | "followUp";
	}) => {
		setStreamError(null);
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
		void refresh();
	};

	const handleFork = async (atEntryId?: number) => {
		if (forking) return;
		setForking(true);
		setStreamError(null);
		try {
			const forked = await api.forkChannel(channelId, atEntryId);
			await openBranch(forked.id);
		} catch (err) {
			reportError(err);
		} finally {
			setForking(false);
		}
	};

	const branch = async (original: TranscriptMessage, atEntryId?: number, replacement?: string) => {
		setStreamError(null);
		const content = replacement ?? original.content;
		const settings = { ...messageData(original), ...model };
		try {
			if (atEntryId !== undefined) {
				const fork = await api.forkChannel(channelId, atEntryId);
				await api.sendMessage(fork.id, { ...settings, content });
				await openBranch(fork.id);
			} else {
				const { channel: created } = await api.createChannel({
					agentId: agent.id,
					profileId: channel.profileId,
					...(detail.readOnly !== undefined && { readOnly: detail.readOnly }),
					approvalMode: channel.approvalMode,
					message: content,
					...settings,
				});
				await openBranch(created.id);
			}
		} catch (error) {
			reportError(error);
		}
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
	const retry = () => {
		void previousInput(channelId, detail, messages.length)
			.then(({ message }) => handleSend({ content: message.content, ...messageData(message) }))
			.catch(reportError);
	};

	const handleCompact = async () => {
		if (compacting) return;
		setCompacting(true);
		setStreamError(null);
		try {
			const res = await api.compactChannel(channelId);
			if (res.status === "failed") {
				setStreamError(res.error || "Context compaction failed.");
			} else {
				setActionNotice(res.status === "compacted" ? "Context compacted" : `Compaction: ${res.status}`);
				if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
				noticeTimerRef.current = setTimeout(() => setActionNotice(null), 2400);
			}
			void refresh();
		} catch (err) {
			reportError(err);
		} finally {
			setCompacting(false);
		}
	};

	const handleDecideApproval = async (approvalId: string, decision: ApprovalDecision) => {
		await api.decideApproval(approvalId, decision);
		void refresh();
	};

	const spokenReply =
		!channel.busy && !streaming.active
			? messages.findLast((message) => message.role === "assistant" && message.content.trim())
			: undefined;

	const updateSettings = async (patch: Parameters<typeof api.updateChannel>[1]) => {
		try {
			await api.updateChannel(channelId, patch);
			await refresh();
		} catch (error) {
			reportError(error);
		}
	};

	const sharing =
		sharingEnabled && channel.startedBy === "user"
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
	const saveTitle = async () => {
		if (!editingTitle || savingTitleRef.current) return;
		savingTitleRef.current = true;
		setEditingTitle(false);
		try {
			const trimmed = titleDraft.trim();
			if (trimmed && trimmed !== displayTitle) {
				await api.updateChannel(channelId, { summary: trimmed });
				void refresh();
			}
		} catch (err) {
			reportError(err);
		} finally {
			savingTitleRef.current = false;
		}
	};

	return (
		<ActiveViews.Provider value={{ views: active, select: workspace.select, tab: workspace.tab }}>
			<div className="relative min-h-0 flex-1">
				<Layout
					busy={channel.busy || streaming.active}
					{...(replyId !== undefined && { replyId })}
					header={
						<header className="flex h-13 shrink-0 items-center justify-between gap-1.5 px-2 sm:gap-3 sm:px-4 md:px-6">
							<div className="flex min-w-0 flex-1 items-center gap-2.5">
								{!project && !agent.builtIn && channel.startedBy !== "subagent" && (
									<span className="max-w-[32%] truncate text-[13px] text-muted-foreground" title={agent.name}>
										{agent.name}
									</span>
								)}
								{project && (
									<>
										<button
											className="flex min-w-0 max-w-[38%] cursor-pointer items-center gap-2 text-[13px] text-muted-foreground hover:text-foreground @md/chat:flex"
											type="button"
											aria-label={`Back to ${agent.name} project`}
											onClick={() => onNavigate(`/projects/${agent.id}`)}
										>
											<HugeiconsIcon
												className="shrink-0 text-muted-foreground"
												icon={Folder01Icon}
												size={15}
											/>
											<span className="hidden truncate @md/chat:inline">{agent.name}</span>
										</button>
										<span aria-hidden className="hidden text-sm text-muted-foreground/50 @md/chat:inline">
											/
										</span>
									</>
								)}
								{parentChannelId && (
									<Button
										aria-label="Back to parent conversation"
										onClick={() => onNavigate(channelPath(parentChannelId))}
										size="icon-sm"
										title="Back to parent conversation"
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
										aria-label={pendingApprovals.length ? "Waiting for approval" : "Working"}
									/>
								)}
								<h1 className="min-w-0 flex-1">
									{editingTitle ? (
										<input
											aria-label="Conversation name"
											className="w-full max-w-md rounded border border-ring bg-card px-1.5 py-0.5 text-sm font-medium text-foreground outline-none"
											onBlur={() => void saveTitle()}
											onChange={(e) => setTitleDraft(e.target.value)}
											onKeyDown={(e) => {
												if (e.nativeEvent.isComposing || (e.key !== "Enter" && e.key !== "Escape")) return;
												e.preventDefault();
												if (e.key === "Enter") void saveTitle();
												else setEditingTitle(false);
												restoreTitleFocus.current = true;
											}}
											ref={titleInputRef}
											value={titleDraft}
										/>
									) : (
										<button
											className="block w-full truncate text-left text-[14px] font-semibold tracking-[-0.015em] text-foreground hover:underline cursor-pointer"
											onClick={() => {
												setTitleDraft(displayTitle);
												setEditingTitle(true);
											}}
											ref={titleButtonRef}
											title="Rename conversation"
											type="button"
										>
											{displayTitle}
										</button>
									)}
								</h1>
								{channel.startedBy === "subagent" && (
									<Badge className="shrink-0" variant="in-progress">
										{channel.subagentRole || "Subagent"}
									</Badge>
								)}
								{channel.startedBy === "a2a" && (
									<Badge className="shrink-0" variant="secondary">
										A2A
									</Badge>
								)}

								{actionNotice && (
									<Badge className="shrink-0" variant="success">
										{actionNotice}
									</Badge>
								)}
							</div>

							<div className="flex shrink-0 items-center gap-1">
								<ConversationDetails
									triggerRef={detailsTrigger}
									key={channelId}
									detail={detail}
									{...(canShowThreads && { openAgents: () => workspace.select("subagents") })}
									{...(scheduleEnabled && { openSchedule: () => setScheduling(true) })}
								/>
								{sharing && (
									<ShareButton
										channelId={channelId}
										shared={!!discussion}
										open={accessOpen}
										onClick={sharing.manage}
									/>
								)}
								{computerEnabled && (
									<Button
										aria-label="Computer"
										aria-expanded={workspace.computerOpen}
										onClick={workspace.toggle}
										title="Computer"
										size="icon-sm"
										variant={workspace.computerOpen ? "secondary" : "ghost"}
									>
										<HugeiconsIcon icon={ComputerIcon} size={15} />
									</Button>
								)}
								{computerEnabled && (
									<Button
										size="icon-sm"
										className="hidden @md/chat:inline-flex"
										variant={workspace.tab === "terminal" ? "secondary" : "ghost"}
										aria-label="Toggle terminal"
										title="Terminal"
										onClick={() => workspace.select(workspace.tab === "terminal" ? null : "terminal")}
									>
										<HugeiconsIcon icon={CommandLineIcon} size={16} />
									</Button>
								)}
								<Button
									size="icon-sm"
									variant={showSidebar && !workspace.tab ? "secondary" : "ghost"}
									aria-label="Thread sidebar"
									aria-expanded={showSidebar && !workspace.tab}
									title="Thread sidebar"
									onClick={() => {
										if (workspace.tab) {
											workspace.select(null);
											sidebar(true);
										} else sidebar(!showSidebar);
									}}
								>
									<HugeiconsIcon icon={SidebarRight01Icon} size={16} />
								</Button>
							</div>
						</header>
					}
					transcript={
						<OpenDocument.Provider
							value={(file) => {
								setPreview(file);
								workspace.select("preview");
							}}
						>
							<Transcript
								compactSpacing={compactSpacing}
								agent={agent}
								key={channelId}
								messages={messages}
								{...(earlierThrough !== undefined && { onLoadEarlier: loadEarlier })}
								onEditAndFork={handleEditAndFork}
								onForkFromEntry={(entryId) => void handleFork(entryId)}
								onOpenChannel={(id) => onNavigate(channelPath(id))}
								onQuickPrompt={(text) => {
									void handleSend({ content: text, attachmentIds: [], skillSlug: null }).catch(reportError);
								}}
								onRegenerate={handleRegenerate}
								onRetry={retry}
								pendingCount={pendingApprovals.length}
								streaming={streaming}
								subagents={subagents}
							/>
						</OpenDocument.Provider>
					}
					messageInput={
						<>
							{pendingApprovals.length > 0 && (
								<section
									aria-label="Needs you"
									className="mx-auto max-h-[min(42dvh,24rem)] w-full max-w-[calc(var(--reading-width)+2rem)] shrink overflow-y-auto px-4 pt-2"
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
							<div className="shrink-0 px-4 pb-4 pt-2 md:px-8">
								<div className="mx-auto w-full max-w-[var(--reading-width)]">
									<div className="work-strip mb-1 flex flex-wrap items-center gap-y-1 text-xs">
										{panes.map(({ view, tab, calls }) => {
											const label = view.shortcut?.(calls);
											if (!label) return null;
											return (
												<button
													type="button"
													key={tab}
													aria-expanded={workspace.tab === tab}
													onClick={() => workspace.select(workspace.tab === tab ? null : tab)}
													className="flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-[13px] hover:bg-accent aria-expanded:bg-secondary"
												>
													{view.icon && <HugeiconsIcon icon={view.icon} size={14} />}
													{label}
												</button>
											);
										})}
										{subagents.length > 0 && (
											<AgentBar
												key={channelId}
												runs={subagents}
												expanded={workspace.tab === "subagents"}
												toggle={() => workspace.select(workspace.tab === "subagents" ? null : "subagents")}
												open={(id) => onNavigate(channelPath(id))}
											/>
										)}
									</div>
									{draft && (workspace.tab !== "preview" || preview) && (
										<button
											type="button"
											className="mb-2 flex w-fit max-w-full cursor-pointer items-center gap-2 rounded-lg bg-secondary px-3 py-2 text-sm hover:bg-accent"
											onClick={() => {
												setPreview(null);
												workspace.select("preview");
											}}
										>
											<span className="shrink-0 text-primary">Live draft</span>
											<span className="truncate">{draft.filename}</span>
											<span aria-hidden="true">→</span>
										</button>
									)}
									{channel.movedTo ? (
										<p className="rounded-xl bg-muted p-3 text-sm" role="status">
											Transferred to {channel.movedTo}. Open Devices to check delivery and continue there.
										</p>
									) : (
										<MessageInput
											appendDraft={appendDraft}
											agentId={agent.id}
											onNavigate={onNavigate}
											readOnly={detail.readOnly ?? false}
											actions={[
												{
													slug: "status",
													title: "Conversation details and usage",
													run: () => detailsTrigger.current?.click(),
												},
												...panes.map(({ view, tab }) => ({
													slug: view.command,
													title: view.title,
													run: () => workspace.select(tab),
												})),
												{ slug: "compact", title: "Compact context", run: () => handleCompact() },
												...(scheduleEnabled
													? [
															{
																slug: "schedule",
																title: "Schedule a task or check upcoming work",
																run: () => setScheduling(true),
															},
														]
													: []),
												{ slug: "fork", title: "Branch this conversation", run: () => handleFork() },
												...(messages.length || earlierThrough !== undefined
													? [
															{
																slug: "export",
																title: "Export conversation as Markdown",
																run: () =>
																	exportTranscript(channelId, detail, displayTitle, agent.name),
															},
														]
													: []),
											]}
											{...(spokenReply && { voiceReply: { id: spokenReply.id, text: spokenReply.content } })}
											approvalMode={channel.approvalMode}
											defaultPolicy={agent.toolPolicy}
											onApprovalModeChange={(approvalMode) => updateSettings({ approvalMode })}
											busy={channel.busy || streaming.active}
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
											placeholder={
												messages.length ? "Ask a follow-up, or type / for commands…" : "Ask tome anything…"
											}
											providerId={model.provider}
											skills={skills.filter(
												(skill) => !skill.agentIds.length || skill.agentIds.includes(agent.id),
											)}
											thinkingLevel={model.thinkingLevel}
										/>
									)}
									{!channel.movedTo && (
										<WorkLocation
											key={`location-${channelId}`}
											agent={agent}
											chat={channel}
											navigate={onNavigate}
										/>
									)}
									{streamError && <p className="mt-2 text-xs text-destructive">{streamError}</p>}
								</div>
							</div>
						</>
					}
					pane={
						workspace.tab ? (
							<WorkspacePane
								userConversation={channel.startedBy === "user"}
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
										problem ? `Please fix this app preview error.\n${problem}` : `In ${draft?.filename}, `,
									);
								}}
								{...(sharing !== undefined && { sharing })}
								subagents={
									(subagents.length > 0 || workspace.tab === "subagents") && (
										<SubagentThreads runs={subagents} onOpen={(id) => onNavigate(channelPath(id))} />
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
							Loading schedule…
						</span>
					}
				>
					<Schedule key={channelId} channelId={channelId} close={() => setScheduling(false)} />
				</Suspense>
			)}
		</ActiveViews.Provider>
	);
}
