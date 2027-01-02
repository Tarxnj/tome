import { useShortcuts } from "@/lib/use-shortcuts";
import { reportControlCrash } from "./extensions/workspace-feedback";
import { isPairedDevice } from "./lib/session-token";
import { useLabels } from "@/lib/language";
import { ResponseError } from "@tome/kit/client";
import { isModalOpen, useViewport } from "@/lib/use-viewport";
import {
	type Navigate,
	safeDecodeRouteParam,
	channelIdFromPath,
	channelSettingsPath,
	settingsTabFromPath,
	channelPath,
	entryIdFromHash,
} from "./lib/workspace-routes";
import { useProfile, WorkspaceScope } from "../../plugins/agents/web/workspace-scope";
import { useMessageRequest } from "../../plugins/chat/web/use-message-request";
import { WorkspaceSurface } from "../../plugins/appearance/web/workspace-backdrop";
import { pageExtensions } from "./extensions/pages";
import { useProjectView, updateProjectView } from "../../plugins/workspace/web/project-view";
import { isCompositionKey, type BootstrapData, type ChannelSummary, type CreateChannelInput } from "@tome/shared";
import { QueryClient, QueryClientProvider, useQuery, useQueryClient } from "@tanstack/react-query";
import {
	Activity,
	Component,
	Suspense,
	lazy,
	type ReactNode,
	useMemo,
	useCallback,
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import {
	chatViews,
	ChatWorkspace,
	WorkspaceNavigation,
	currentWorkspace,
	resetWorkspace,
} from "./extensions/workspace-registry";
import type { SidebarPanelMode } from "../../plugins/workspace/web/desktop";
import { TomeMark } from "@/components/tome-mark";
import { Button } from "./components/ui/primitives";
import { api } from "./lib/workspace-api";
import { migrateArchive } from "../../plugins/workspace/web/migrate-archive";
import { ThemeProvider, useTheme } from "../../plugins/appearance/web/theme";
import { startEventSocket } from "./lib/server-events";

import { LayoutProvider } from "../../plugins/workspace/web/layout";
import {
	UiExtensionsProvider,
	useUiExtensions,
	useWorkspacePlugins,
} from "../../plugins/extension-manager/web/ui-extensions";
import { ExtensionPanel } from "../../plugins/extension-manager/web/extension-panel";
import { ManagePlugins } from "./extensions/workspace-layers";
import { workspaceControl } from "./extensions/workspace-context";
import { guideChatStarted, SessionGuide } from "../../plugins/home/web/session-guide";
import { HomePage, useHomeSession } from "../../plugins/home/web/home-page";
import { HasUnsentDraft } from "../../plugins/installation/web/source-updates";

const CommandPalette = workspaceControl(
	"CommandPalette",
	lazy(() => import("./components/command-palette").then((m) => ({ default: m.CommandPalette }))),
);
const ShortcutsModal = lazy(() => import("./components/shortcuts-modal").then((m) => ({ default: m.ShortcutsModal })));
function LoadingPage({ workspace = false }: { workspace?: boolean }) {
	const t = useLabels();
	return (
		<div className="p-6 text-sm text-muted-foreground" role="status">
			{t("Loading…")}
			{workspace && (
				<>
					{" "}
					<ManagePlugins />
				</>
			)}
		</div>
	);
}
const OnboardingPage = lazy(() =>
	import("../../plugins/home/web/onboarding-page").then((m) => ({ default: m.OnboardingPage })),
);
const SettingsPage = lazy(() => import("./pages/settings-page").then((m) => ({ default: m.SettingsPage })));
const queryClient = new QueryClient({
	defaultOptions: {
		queries: {
			staleTime: 10_000,
			refetchOnWindowFocus: true,
			retry: (attempt, error) => attempt < 1 && !(error instanceof ResponseError && error.status === 404),
		},
	},
});

function RouteContent({ path, render }: { path: string | null; render: (path: string) => ReactNode }) {
	return path && render(path);
}

type BoundaryProps = {
	revision?: string | undefined;
	children: ReactNode;
	path?: string | null;
	recover?: (() => void) | undefined;
	action?: ReactNode;
};

function WorkspaceFailure({
	message,
	recover,
	action,
}: Pick<BoundaryProps, "recover" | "action"> & { message: string }) {
	const t = useLabels();
	return (
		<div className="flex h-svh flex-col items-center justify-center-safe gap-4 overflow-y-auto bg-background p-6 text-center [&>svg]:shrink-0">
			<TomeMark size={44} />
			<h1 className="text-lg font-semibold text-foreground">{t("Something went wrong")}</h1>
			<p
				role="alert"
				className="max-h-48 min-h-5 max-w-md overflow-y-auto text-sm wrap-anywhere text-muted-foreground"
			>
				{message}
			</p>
			<div className="flex flex-wrap justify-center gap-2">
				{action}
				{recover && <ManagePlugins />}
				{recover && (
					<Button
						variant={action ? "outline" : "default"}
						onClick={() => {
							try {
								recover();
								window.location.reload();
							} catch {
								window.location.assign("/settings/extensions");
							}
						}}
					>
						{t("Use standard workspace")}
					</Button>
				)}
				<Button variant={action || recover ? "outline" : "default"} onClick={() => window.location.reload()}>
					{t("Reload tome")}
				</Button>
			</div>
		</div>
	);
}

type BoundaryState = { path: BoundaryProps["path"]; revision: BoundaryProps["revision"]; error: string };
class WorkspaceErrorBoundary extends Component<BoundaryProps, BoundaryState> {
	override state = { path: this.props.path, revision: this.props.revision, error: "" };

	static getDerivedStateFromProps({ path, revision }: BoundaryProps, state: BoundaryState) {
		return path === state.path && revision === state.revision ? null : { path, revision, error: "" };
	}
	override componentDidCatch(error: unknown) {
		reportControlCrash(this.props.revision, error);
	}

	static getDerivedStateFromError(error: unknown) {
		const message = error instanceof Error && typeof error.message === "string" ? error.message.trim() : "";
		return { error: message || "A workspace component failed to load." };
	}

	override render() {
		if (this.state.error) {
			return <WorkspaceFailure message={this.state.error} recover={this.props.recover} action={this.props.action} />;
		}
		return this.props.children;
	}
}

function readRoute() {
	const path = window.location.pathname || "/";
	return {
		path,
		page: settingsTabFromPath(path) ? null : path,
		entry: entryIdFromHash(window.location.hash),
	};
}

function usePathname() {
	const [route, setRoute] = useState(readRoute);
	const sync = useCallback(() => {
		const next = readRoute();
		setRoute((previous) => (next.page ? next : { ...next, page: previous.page, entry: previous.entry }));
	}, []);
	useEffect(() => {
		window.addEventListener("popstate", sync);
		return () => window.removeEventListener("popstate", sync);
	}, [sync]);

	const navigate = useCallback<Navigate>(
		(to) => {
			const from = window.location.pathname;
			if (to === from + window.location.hash) return;
			const depth = window.history.state?.settingsDepth;
			const state = settingsTabFromPath(to)
				? { settingsDepth: settingsTabFromPath(from) ? (depth ? depth + 1 : 0) : 1, from }
				: {};
			window.history.pushState(state, "", to);
			sync();
		},
		[sync],
	);

	function closeSettings() {
		const depth = window.history.state?.settingsDepth;
		if (Number.isSafeInteger(depth) && depth > 0 && depth < window.history.length) {
			window.history.go(-depth);
		} else {
			window.history.replaceState({}, "", "/");
			sync();
		}
	}

	function overview() {
		if (window.history.state?.from === "/settings") window.history.back();
		else navigate("/settings");
	}
	return { ...route, navigate, closeSettings, overview };
}

function projectForPage(
	data: BootstrapData | undefined,
	path: string | null,
	channelId: string | undefined,
	home: string,
) {
	if (!data || data.isolateWorkspaces || data.disabledApps?.includes("projects")) return null;
	const detail = /^\/(?:projects|agent)\/([^/]+)$/.exec(path ?? "")?.[1];
	const id = channelId
		? data.channels.find((chat) => chat.id === channelId)?.projectId
		: detail
			? safeDecodeRouteParam(detail)
			: path === "/"
				? home
				: null;
	return id && data.agents.some((a) => a.kind === "project" && a.id === id && !a.hidden) ? id : null;
}

function WorkspaceRouter() {
	const shortcuts = useShortcuts();
	const route = usePathname();
	const t = useLabels();

	const [opening, setOpening] = useState<string>();
	const qc = useQueryClient();
	const { path: pathname, page, navigate, closeSettings } = route;
	const channelId = channelIdFromPath(page ?? "");
	const { data: views, error: viewsError } = useQuery({
		...chatViews,
		enabled: channelId !== undefined,
		throwOnError: false,
	});
	const viewport = useViewport();
	const sidebarScope = viewport === "phone" ? pathname : viewport;
	const [sidebarPanel, setSidebarPanel] = useState<SidebarPanelMode>(viewport === "wide" ? "chats" : null);
	useLayoutEffect(() => {
		setSidebarPanel(sidebarScope === "wide" ? "chats" : null);
	}, [sidebarScope]);
	const [paletteOpen, setPaletteOpen] = useState(false);
	const [shortcutsOpen, setShortcutsOpen] = useState(false);
	const { syncInitialTheme } = useTheme();

	const [reconnecting, setReconnecting] = useState(false);
	useEffect(() => startEventSocket(qc, setReconnecting), [qc]);

	const bootstrapQuery = useQuery({
		queryKey: ["bootstrap"],
		queryFn: api.bootstrap,
	});

	const archiveChecked = useRef(false);
	useEffect(() => {
		if (!bootstrapQuery.data || archiveChecked.current) return;
		archiveChecked.current = true;
		void migrateArchive(bootstrapQuery.data.channels).then((changed) => {
			if (changed) void qc.invalidateQueries({ queryKey: ["bootstrap"] });
		});
	}, [bootstrapQuery.data, qc]);
	const active = useProfile(bootstrapQuery.data, pathname);
	const home = useHomeSession(page === "/" ? active?.id : undefined);
	const { send: sendOpening } = useMessageRequest(home.retry);
	const selection = useMemo(
		() => ({ pathname, entry: route.entry, profile: active?.id, project: home.projectId }),
		[pathname, route.entry, active?.id, home.projectId],
	);
	const currentSelection = useRef(selection);
	useLayoutEffect(() => {
		currentSelection.current = selection;
	}, [selection]);
	const projectId = projectForPage(bootstrapQuery.data, page, channelId, home.projectId);
	const view = useProjectView(projectId);
	const manager = pathname === "/settings/extensions";
	const { toggle, workspaceRevision } = useUiExtensions();
	const workspacePlugins = useWorkspacePlugins(projectId, manager);
	const workspaceId = useMemo(() => (manager ? "" : currentWorkspace(view.workspace)), [manager, view.workspace]);
	const [chatError, setChatError] = useState("");
	useEffect(() => {
		if (!chatError) return;
		const timer = window.setTimeout(() => setChatError(""), 8000);
		return () => window.clearTimeout(timer);
	}, [chatError]);
	useEffect(() => {
		if (opening && opening !== channelId) setOpening(undefined);
	}, [opening, channelId]);

	const openCreatedChat = useCallback(
		async (id: string, withMessage = false) => {
			await qc.invalidateQueries({ queryKey: ["bootstrap"] });
			if (window.location.pathname !== pathname || currentSelection.current !== selection) return;
			if (withMessage) setOpening(id);
			navigate(channelPath(id));
		},
		[qc, pathname, navigate, selection],
	);

	const handleNewChat = useCallback(
		async (agentId?: string) => {
			setChatError("");
			if (!agentId) {
				navigate("/");
				queueMicrotask(() =>
					document.querySelector<HTMLTextAreaElement>('[data-slot="message-input"] textarea')?.focus(),
				);
				return;
			}
			try {
				const created = await api.createChannel({
					agentId,
					...(active && !active.profiles.some((p) => p.id === agentId) && { profileId: active.id }),
				});
				await openCreatedChat(created.channel.id);
			} catch (error) {
				setChatError(error instanceof Error ? error.message : t("Could not create the chat."));
			}
		},
		[openCreatedChat, navigate, active, t],
	);

	useEffect(() => {
		const onKey = (e: KeyboardEvent) => {
			if (e.defaultPrevented || isCompositionKey(e)) return;
			const search = shortcuts.matches("palette", e);
			const help = shortcuts.matches("shortcuts", e);
			const newChat = shortcuts.matches("newChat", e);
			const settings = shortcuts.matches("settings", e);
			const home = shortcuts.matches("home", e);
			const focusMessage = shortcuts.matches("focusMessage", e);
			if (!search && !help && !newChat && !settings && !home && !focusMessage) return;
			const closingDialog = (search && paletteOpen) || (help && shortcutsOpen);
			if (!closingDialog && isModalOpen()) return;
			e.preventDefault();
			if (viewport === "phone") setSidebarPanel(null);
			if (search) setPaletteOpen((v) => !v);
			else if (help) setShortcutsOpen((v) => !v);
			else if (newChat) void handleNewChat(active?.filteredProject?.id);
			else if (settings) navigate("/settings");
			else if (home) navigate("/");
			else document.querySelector<HTMLTextAreaElement>('[data-slot="message-input"] textarea')?.focus();
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [shortcuts, handleNewChat, active?.filteredProject?.id, paletteOpen, shortcutsOpen, viewport, navigate]);

	useEffect(() => {
		if (bootstrapQuery.data?.settings.theme) {
			syncInitialTheme(bootstrapQuery.data.settings.theme);
		}
	}, [bootstrapQuery.data?.settings.theme, syncInitialTheme]);

	if (bootstrapQuery.isLoading) {
		return (
			<div className="flex h-svh flex-col items-center justify-center gap-3 bg-background text-sm text-muted-foreground">
				<TomeMark size={40} />
				<span>{t("Starting tome…")}</span>
			</div>
		);
	}

	if (!bootstrapQuery.data || !active) {
		return (
			<div className="flex h-svh flex-col items-center justify-center gap-3 bg-background p-6 text-center">
				<TomeMark size={40} />
				<p className="text-base font-medium text-foreground">{t("Could not reach the local tome server")}</p>
				<p className="max-w-sm text-xs text-muted-foreground">
					{bootstrapQuery.error instanceof Error ? bootstrapQuery.error.message : t("Connection failed")}
				</p>
				<Button onClick={() => void bootstrapQuery.refetch()} variant="outline">
					{t("Retry")}
				</Button>
			</div>
		);
	}

	const data = bootstrapQuery.data;
	const disabledApps = data.isolateWorkspaces ? [...(data.disabledApps ?? []), "projects"] : (data.disabledApps ?? []);
	const administration = !isPairedDevice() || data.administration === true;
	const pages = pageExtensions(t).filter(
		(page) => !disabledApps.includes(page.app) && (!page.requiresAdministration || administration),
	);
	const skillsDisabled = data.disabledExtensions.includes("skills");
	const chatSkills = skillsDisabled ? [] : data.skills;

	const toggleChat = async (channel: ChannelSummary, field: "archive" | "pin") => {
		setChatError("");
		try {
			await api.updateChannel(
				channel.id,
				field === "pin"
					? { pinned: !channel.pinned }
					: { archived: !channel.archived, ifUpdatedAt: channel.updatedAt },
			);
		} catch (error) {
			setChatError(error instanceof Error ? error.message : t("Could not update this chat."));
		} finally {
			void qc.invalidateQueries({ queryKey: ["bootstrap"] });
		}
	};

	const handleDeleteChannel = async (channelId: string) => {
		setChatError("");
		try {
			await api.deleteChannel(channelId);
			void qc.invalidateQueries({ queryKey: ["bootstrap"] });
			if (channelIdFromPath(window.location.pathname) === channelId) navigate("/");
		} catch (error) {
			setChatError(error instanceof Error ? error.message : t("Could not delete the chat."));
		}
	};

	const handleStartChatFromHome = async (input: CreateChannelInput) => {
		const res = await sendOpening(null, { ...input, profileId: active.id }, api.createChannel);
		guideChatStarted(active.id, res.channel.id);
		await openCreatedChat(res.channel.id, true);
	};

	const settingsTab = settingsTabFromPath(pathname, disabledApps);
	const loadingPage = <LoadingPage workspace={Boolean(workspaceId)} />;
	const backToHome = <Button onClick={() => navigate("/")}>{t("Back to home")}</Button>;
	const renderPage = (pathname: string) => {
		if (pathname === "/onboarding") {
			return (
				<OnboardingPage
					catalogue={data.catalogue}
					onFinish={() => navigate("/")}
					providerCatalog={data.providerCatalog}
				/>
			);
		}

		if (channelId !== undefined) {
			if (viewsError) throw viewsError;
			if (!views) return loadingPage;
			return (
				<views.ChannelPage
					{...(route.entry !== undefined && { entryId: route.entry })}
					opening={opening === channelId}
					onChatCreated={openCreatedChat}
					key={channelId}
					apps={data.apps}
					sharingEnabled={Boolean(data.discussions)}
					{...(data.discussions?.[channelId] !== undefined && { discussion: data.discussions?.[channelId] })}
					catalogue={data.catalogue}
					channelId={channelId}
					compactSpacing={data.settings.conversationView === "compact"}
					settingsOpen={pathname === channelSettingsPath(channelId)}
					onCollapseSidebar={() => {
						if (window.innerWidth < 1280) setSidebarPanel(null);
					}}
					onNavigate={navigate}
					skills={chatSkills}
				/>
			);
		}

		const [, section, detail, extra] = pathname.split("/");
		const page = pages.find((item) => item.path === `/${section}`);
		if (page && extra === undefined) {
			const context = { data, navigate, handleNewChat, skillsDisabled, profileId: active.id };
			if (detail && page.detail) return page.detail(context, safeDecodeRouteParam(detail));
			if (!detail && page.render) return page.render(context);
		}

		if (pathname.startsWith("/panels/"))
			return <ExtensionPanel panelKey={pathname.slice("/panels/".length)} navigate={navigate} />;
		if (pathname !== "/") {
			return (
				<div className="flex h-full flex-col items-center justify-center-safe gap-4 overflow-y-auto p-6 text-center">
					<p role="alert" className="text-base font-medium text-foreground">
						{t("Page unavailable")}
					</p>
					{backToHome}
				</div>
			);
		}
		return (
			<HomePage
				session={home}
				onChatCreated={openCreatedChat}
				onboardingCompleted={data.settings.onboardingCompleted}
				agents={data.agents}
				catalogue={data.catalogue}
				defaultAgentId={data.defaultAgentId}
				onModelChange={async (next) => {
					await api.setDefaultModel(next.provider, next.modelId, next.thinkingLevel);
					void qc.invalidateQueries({ queryKey: ["bootstrap"] });
				}}
				onNavigate={navigate}
				onStartChat={handleStartChatFromHome}
				skills={chatSkills}
			/>
		);
	};

	function recover() {
		for (const plugin of workspacePlugins) toggle(plugin, false);
		if (!workspaceId) return;
		if (projectId && view.workspace)
			updateProjectView(projectId, (latest) => {
				if (latest.workspace === view.workspace) latest.workspace = "";
			});
		else resetWorkspace();
	}
	const reset = workspaceId || workspacePlugins.length ? recover : undefined;

	return (
		<LayoutProvider
			administration={administration}
			projectId={projectId}
			view={view}
			disabled={disabledApps}
			pages={pages}
		>
			<WorkspaceErrorBoundary path={pathname} revision={workspaceRevision} recover={reset}>
				<Suspense fallback={loadingPage}>
					<ChatWorkspace
						manager={manager}
						info={{ profileId: active.id, projectId, workspaceId, channelId: channelId ?? null }}
					>
						<WorkspaceScope value={active}>
							<SessionGuide navigate={navigate}>
								<WorkspaceSurface path={pathname}>
									<WorkspaceNavigation
										{...(data.discussions !== undefined && { discussions: data.discussions })}
										agents={data.agents}
										channels={active.chats}
										navigate={navigate}
										onDeleteChannel={(id) => void handleDeleteChannel(id)}
										onNewChat={(agentId) => void handleNewChat(agentId)}
										onCloseSettings={closeSettings}
										onOpenPalette={() => setPaletteOpen(true)}
										onOpenShortcuts={() => setShortcutsOpen(true)}
										onPanelChange={setSidebarPanel}
										onTogglePinChannel={(ch) => void toggleChat(ch, "pin")}
										onToggleArchive={(ch) => void toggleChat(ch, "archive")}
										panel={sidebarPanel}
										pathname={pathname}
										pendingApprovalCount={data.pendingApprovals.length}
									>
										{chatError && (
											<div
												role="alert"
												className="max-h-24 shrink-0 overflow-y-auto wrap-anywhere bg-destructive/10 px-3 py-2 text-center text-sm text-destructive"
											>
												{chatError}
											</div>
										)}
										{reconnecting && (
											<div
												role="status"
												className="shrink-0 bg-accent px-3 py-1.5 text-center text-xs font-medium text-foreground"
											>
												{t("Live updates paused. Reconnecting…")}
											</div>
										)}
										<Activity mode={settingsTab ? "hidden" : "visible"}>
											<WorkspaceErrorBoundary
												revision={workspaceRevision}
												path={page}
												recover={reset}
												action={page !== "/" && backToHome}
											>
												<Suspense fallback={loadingPage}>
													<RouteContent path={page} render={renderPage} />
												</Suspense>
											</WorkspaceErrorBoundary>
										</Activity>
										{settingsTab && (
											<WorkspaceErrorBoundary
												revision={workspaceRevision}
												path={pathname}
												recover={reset}
												action={<Button onClick={closeSettings}>{t("Close settings")}</Button>}
											>
												<Suspense fallback={loadingPage}>
													<HasUnsentDraft value={home.hasUnsentDraft}>
														<SettingsPage
															data={data}
															navigate={navigate}
															tab={settingsTab}
															onClose={closeSettings}
															onOverview={route.overview}
														/>
													</HasUnsentDraft>
												</Suspense>
											</WorkspaceErrorBoundary>
										)}
									</WorkspaceNavigation>
								</WorkspaceSurface>
							</SessionGuide>
						</WorkspaceScope>
						<Suspense fallback={null}>
							{paletteOpen && (
								<CommandPalette
									profileId={active.id}
									pathname={pathname}
									projects={active.projects}
									channels={active.chats}
									onClose={() => setPaletteOpen(false)}
									onNavigate={navigate}
									onNewChat={(agentId) => void handleNewChat(agentId)}
									onOpenShortcuts={() => setShortcutsOpen(true)}
								/>
							)}
							{shortcutsOpen && <ShortcutsModal onOpenChange={setShortcutsOpen} open />}
						</Suspense>
					</ChatWorkspace>
				</Suspense>
			</WorkspaceErrorBoundary>
		</LayoutProvider>
	);
}

export function WorkspaceShell() {
	return (
		<WorkspaceErrorBoundary>
			<QueryClientProvider client={queryClient}>
				<ThemeProvider onPersist={(theme) => api.updateSettings({ theme })}>
					<UiExtensionsProvider>
						<Suspense fallback={null}>
							<WorkspaceRouter />
						</Suspense>
					</UiExtensionsProvider>
				</ThemeProvider>
			</QueryClientProvider>
		</WorkspaceErrorBoundary>
	);
}
