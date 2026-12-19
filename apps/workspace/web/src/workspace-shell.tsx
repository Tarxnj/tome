import {
	type Navigate,
	safeDecodeRouteParam,
	channelIdFromPath,
	settingsTabFromPath,
	channelPath,
} from "./lib/workspace-routes";
import { useProfile, WorkspaceScope } from "../../plugins/agents/web/workspace-scope";
import { useMessageRequest } from "../../plugins/chat/web/use-message-request";
import { WorkspaceSurface } from "../../plugins/appearance/web/workspace-backdrop";
import { pageExtensions } from "./extensions/pages";
import { useWorkspace } from "./extensions/workspace-context";
import type { ChannelSummary, ThinkingLevel } from "@tome/shared";
import { QueryClient, QueryClientProvider, useQuery, useQueryClient } from "@tanstack/react-query";
import { Component, Suspense, lazy, type ReactNode, useCallback, useEffect, useState } from "react";
import { chatViews, ChatWorkspace, currentWorkspace, resetWorkspace } from "./extensions/workspace-registry";
import { Desktop, type SidebarPanelMode } from "../../plugins/workspace/web/desktop";
import { TomeMark } from "@/components/tome-mark";
import { Button } from "./components/ui/primitives";
import { api } from "./lib/workspace-api";
import { ThemeProvider, useTheme } from "../../plugins/appearance/web/theme";
import { startEventSocket } from "./lib/server-events";

import { LayoutProvider } from "../../plugins/workspace/web/layout";
import { UiExtensionsProvider } from "../../plugins/extension-manager/web/ui-extensions";
import { ExtensionPanel } from "../../plugins/extension-manager/web/extension-panel";
import { HomePage } from "../../plugins/home/web/home-page";

const CommandPalette = lazy(() => import("./components/command-palette").then((m) => ({ default: m.CommandPalette })));
const ShortcutsModal = lazy(() => import("./components/shortcuts-modal").then((m) => ({ default: m.ShortcutsModal })));
const loadingPage = (
	<div className="p-6 text-sm text-muted-foreground" role="status">
		Loading…
	</div>
);
const OnboardingPage = lazy(() =>
	import("../../plugins/home/web/onboarding-page").then((m) => ({ default: m.OnboardingPage })),
);
const SettingsPage = lazy(() => import("./pages/settings-page").then((m) => ({ default: m.SettingsPage })));
const queryClient = new QueryClient({
	defaultOptions: {
		queries: {
			staleTime: 10_000,
			refetchOnWindowFocus: true,
			retry: 1,
		},
	},
});

class WorkspaceErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
	override state: { error: Error | null } = { error: null };

	static getDerivedStateFromError(error: Error) {
		return { error };
	}

	override render() {
		if (this.state.error) {
			return (
				<div className="flex h-svh flex-col items-center justify-center gap-4 bg-background p-6 text-center">
					<TomeMark size={44} />
					<h1 className="text-lg font-semibold text-foreground">Something went wrong</h1>
					<p className="max-w-md text-sm text-muted-foreground">{this.state.error.message}</p>
					{currentWorkspace() && (
						<Button
							onClick={() => {
								resetWorkspace();
								window.location.reload();
							}}
						>
							Use standard workspace
						</Button>
					)}
					<Button onClick={() => window.location.reload()}>Reload tome</Button>
				</div>
			);
		}
		return this.props.children;
	}
}

function usePathname(): [string, Navigate] {
	const [pathname, setPathname] = useState(() => window.location.pathname || "/");

	useEffect(() => {
		const onPop = () => {
			setPathname(window.location.pathname || "/");
		};
		window.addEventListener("popstate", onPop);
		return () => window.removeEventListener("popstate", onPop);
	}, []);

	const navigate = useCallback<Navigate>((to) => {
		if (to === window.location.pathname) return;
		window.history.pushState({}, "", to);
		setPathname(to);
	}, []);

	return [pathname, navigate];
}

function WorkspaceContent() {
	const sendOpening = useMessageRequest();
	const qc = useQueryClient();
	const [pathname, navigate] = usePathname();
	const channelId = channelIdFromPath(pathname);
	const { data: views } = useQuery({ ...chatViews, enabled: channelId !== undefined });
	const { Navigation } = useWorkspace();
	const Shell = pathname === "/settings/extensions" ? Desktop : Navigation;
	const [sidebarPanel, setSidebarPanel] = useState<SidebarPanelMode>(() =>
		window.innerWidth >= 1024 ? "chats" : null,
	);
	useEffect(() => {
		const mobile = window.matchMedia("(max-width: 1023px)");
		const collapse = (event: MediaQueryListEvent) => {
			setSidebarPanel(event.matches ? null : "chats");
		};
		mobile.addEventListener("change", collapse);
		return () => mobile.removeEventListener("change", collapse);
	}, []);
	const [paletteOpen, setPaletteOpen] = useState(false);
	const [shortcutsOpen, setShortcutsOpen] = useState(false);
	const { syncInitialTheme } = useTheme();

	const [reconnecting, setReconnecting] = useState(false);
	useEffect(() => startEventSocket(qc, setReconnecting), [qc]);

	const bootstrapQuery = useQuery({
		queryKey: ["bootstrap"],
		queryFn: api.bootstrap,
	});

	const active = useProfile(bootstrapQuery.data, pathname);
	const [chatError, setChatError] = useState("");
	useEffect(() => {
		if (!chatError) return;
		const timer = window.setTimeout(() => setChatError(""), 8000);
		return () => window.clearTimeout(timer);
	}, [chatError]);
	const handleNewChat = useCallback(
		async (agentId?: string) => {
			setChatError("");
			if (!agentId) {
				navigate("/");
				document.querySelector<HTMLTextAreaElement>('[data-slot="message-input"] textarea')?.focus();
				return;
			}
			try {
				const created = await api.createChannel({
					agentId,
					...(active && !active.profiles.some((p) => p.id === agentId) && { profileId: active.id }),
				});
				await qc.invalidateQueries({ queryKey: ["bootstrap"] });
				navigate(channelPath(created.channel.id));
			} catch (error) {
				setChatError(error instanceof Error ? error.message : "Could not create the chat.");
			}
		},
		[qc, navigate, active],
	);

	useEffect(() => {
		const isEditableTarget = (target: EventTarget | null) => {
			if (!(target instanceof HTMLElement)) return false;
			const tag = target.tagName;
			return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable;
		};
		const onKey = (e: KeyboardEvent) => {
			if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
				e.preventDefault();
				setPaletteOpen((v) => !v);
				return;
			}
			if (e.altKey && !e.ctrlKey && !e.metaKey && e.key.toLowerCase() === "n") {
				e.preventDefault();
				void handleNewChat();
				return;
			}
			if (e.key === "?" && !e.ctrlKey && !e.metaKey && !e.altKey && !isEditableTarget(e.target)) {
				e.preventDefault();
				setShortcutsOpen((v) => !v);
			}
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [handleNewChat]);

	useEffect(() => {
		if (bootstrapQuery.data?.settings.theme) {
			syncInitialTheme(bootstrapQuery.data.settings.theme);
		}
	}, [bootstrapQuery.data?.settings.theme, syncInitialTheme]);

	if (bootstrapQuery.isLoading) {
		return (
			<div className="flex h-svh flex-col items-center justify-center gap-3 bg-background text-sm text-muted-foreground">
				<TomeMark size={40} />
				<span>Starting tome…</span>
			</div>
		);
	}

	if (!bootstrapQuery.data || !active) {
		return (
			<div className="flex h-svh flex-col items-center justify-center gap-3 bg-background p-6 text-center">
				<TomeMark size={40} />
				<p className="text-base font-medium text-foreground">Could not reach the local tome server</p>
				<p className="max-w-sm text-xs text-muted-foreground">
					{bootstrapQuery.error instanceof Error ? bootstrapQuery.error.message : "Connection failed"}
				</p>
				<Button onClick={() => void bootstrapQuery.refetch()} variant="outline">
					Retry
				</Button>
			</div>
		);
	}

	const data = bootstrapQuery.data;
	const disabledApps = data.isolateWorkspaces ? [...(data.disabledApps ?? []), "projects"] : data.disabledApps;
	const skillsDisabled = data.disabledExtensions.includes("skills");
	const chatSkills = skillsDisabled ? [] : data.skills;

	const handleTogglePin = async (channel: ChannelSummary) => {
		setChatError("");
		try {
			await api.updateChannel(channel.id, { pinned: !channel.pinned });
			void qc.invalidateQueries({ queryKey: ["bootstrap"] });
		} catch (error) {
			setChatError(error instanceof Error ? error.message : "Could not change the pin.");
		}
	};

	const handleDeleteChannel = async (channelId: string) => {
		setChatError("");
		try {
			await api.deleteChannel(channelId);
			void qc.invalidateQueries({ queryKey: ["bootstrap"] });
			if (channelIdFromPath(pathname) === channelId) navigate("/");
		} catch (error) {
			setChatError(error instanceof Error ? error.message : "Could not delete the chat.");
		}
	};

	const handleStartChatFromHome = async (input: {
		agentId: string;
		content: string;
		attachmentIds: string[];
		skillSlug: string | null;
		provider: string | null;
		modelId: string | null;
		thinkingLevel: ThinkingLevel | null;
		approvalMode: ChannelSummary["approvalMode"];
	}) => {
		const res = await sendOpening(
			null,
			{
				agentId: input.agentId,
				profileId: active.id,
				message: input.content,
				attachmentIds: input.attachmentIds,
				skillSlug: input.skillSlug,
				provider: input.provider,
				modelId: input.modelId,
				thinkingLevel: input.thinkingLevel,
				approvalMode: input.approvalMode,
			},
			api.createChannel,
		);
		await qc.invalidateQueries({ queryKey: ["bootstrap"] });
		navigate(channelPath(res.channel.id));
	};

	const renderPage = () => {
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
			if (!views) return loadingPage;
			return (
				<views.ChannelPage
					key={channelId}
					sharingEnabled={Boolean(data.discussions)}
					{...(data.discussions?.[channelId] !== undefined && { discussion: data.discussions?.[channelId] })}
					catalogue={data.catalogue}
					channelId={channelId}
					compactSpacing={data.settings.conversationView === "compact"}
					onCollapseSidebar={() => {
						if (window.innerWidth < 1280) setSidebarPanel(null);
					}}
					onNavigate={navigate}
					skills={chatSkills}
				/>
			);
		}

		const [, section, detail, extra] = pathname.split("/");
		const page = pageExtensions.find((item) => item.path === `/${section}`);
		if (page && extra === undefined && !disabledApps?.includes(page.app)) {
			const context = { data, navigate, handleNewChat, skillsDisabled, profileId: active.id };
			if (detail && page.detail) return page.detail(context, safeDecodeRouteParam(detail));
			if (!detail && page.render) return page.render(context);
		}

		if (pathname.startsWith("/panels/"))
			return <ExtensionPanel panelKey={pathname.slice("/panels/".length)} navigate={navigate} />;
		const tab = settingsTabFromPath(pathname, data.disabledApps);
		if (tab) {
			return (
				<SettingsPage
					peers={data.a2aPeers}
					agents={data.agents}
					isolateWorkspaces={data.isolateWorkspaces}
					navigate={navigate}
					catalogue={data.catalogue}
					onSelectTab={(next) => navigate(`/settings/${next}`)}
					providerCatalog={data.providerCatalog}
					settings={data.settings}
					tab={tab}
				/>
			);
		}

		return (
			<HomePage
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

	return (
		<LayoutProvider disabled={disabledApps ?? []}>
			<WorkspaceScope value={active}>
				<WorkspaceSurface path={pathname}>
					<Shell
						{...(data.discussions !== undefined && { discussions: data.discussions })}
						agents={data.agents}
						channels={active.chats}
						navigate={navigate}
						onDeleteChannel={(id) => void handleDeleteChannel(id)}
						onNewChat={(agentId) => void handleNewChat(agentId)}
						onOpenPalette={() => setPaletteOpen(true)}
						onOpenShortcuts={() => setShortcutsOpen(true)}
						onPanelChange={setSidebarPanel}
						onTogglePinChannel={(ch) => void handleTogglePin(ch)}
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
								Live updates paused. Reconnecting…
							</div>
						)}
						<Suspense fallback={loadingPage}>{renderPage()}</Suspense>
					</Shell>
				</WorkspaceSurface>
			</WorkspaceScope>
			<Suspense fallback={null}>
				{paletteOpen && (
					<CommandPalette
						profileId={active.id}
						projects={active.projects}
						channels={active.chats}
						onClose={() => setPaletteOpen(false)}
						onNavigate={navigate}
						onNewChat={(agentId) => void handleNewChat(agentId)}
						onOpenShortcuts={() => setShortcutsOpen(true)}
						open
					/>
				)}
				{shortcutsOpen && <ShortcutsModal onOpenChange={setShortcutsOpen} open />}
			</Suspense>
		</LayoutProvider>
	);
}

export function WorkspaceShell() {
	return (
		<WorkspaceErrorBoundary>
			<ThemeProvider
				onPersist={(theme) => {
					void api
						.updateSettings({ theme })
						.catch(() => console.warn("The theme changed locally but could not sync to the host."));
				}}
			>
				<QueryClientProvider client={queryClient}>
					<UiExtensionsProvider>
						<Suspense fallback={null}>
							<ChatWorkspace>
								<WorkspaceContent />
							</ChatWorkspace>
						</Suspense>
					</UiExtensionsProvider>
				</QueryClientProvider>
			</ThemeProvider>
		</WorkspaceErrorBoundary>
	);
}
