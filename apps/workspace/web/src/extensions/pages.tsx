import type { useLabels } from "@/lib/language";
import type { IconSvgElement } from "@hugeicons/react";
import type { Navigate } from "../lib/workspace-routes";
import { lazy, type ReactNode } from "react";
import type { BootstrapData } from "@tome/shared";
import {
	Activity01Icon,
	ChartColumnIcon,
	File02Icon,
	Folder01Icon,
	Message01Icon,
	Plug01Icon,
	RoboticIcon,
	SparklesIcon,
} from "@hugeicons/core-free-icons";
const DiscordPage = lazy(() => import("../../../plugins/discord/web/discord-page"));
const ReportsPage = lazy(() => import("../../../plugins/reports/web/reports-page"));
const ProjectsPage = lazy(() => import("../../../plugins/projects/web/projects-page"));
const FilesPage = lazy(() =>
	import("../../../plugins/attachments/web/files-page").then((m) => ({ default: m.FilesPage })),
);
const AgentSettings = lazy(() =>
	import("../../../plugins/agents/web/agent-settings").then((m) => ({ default: m.AgentSettings })),
);
export const AppsPage = lazy(() =>
	import("../../../plugins/connections/web/apps-page").then((m) => ({ default: m.AppsPage })),
);
export const SkillsPage = lazy(() =>
	import("../../../plugins/skills/web/skills-page").then((m) => ({ default: m.SkillsPage })),
);
const ActivityPage = lazy(() =>
	import("../../../plugins/approvals/web/activity-page").then((m) => ({ default: m.ActivityPage })),
);
type PageContext = {
	profileId: string;
	data: BootstrapData;
	navigate: Navigate;
	handleNewChat: (id: string) => unknown;
	skillsDisabled: boolean;
};
export type WorkspacePage = {
	id: string;
	app: string;
	requiresAdministration?: boolean;
	path: string;
	icon: IconSvgElement;
	label: string;
	summary?: string;
	command?: { slug: string; title: string };
	render?: (context: PageContext) => ReactNode;
	detail?: (context: PageContext, id: string) => ReactNode;
};
function settingsPage({ data, navigate, handleNewChat }: PageContext, id: string) {
	return (
		<AgentSettings
			defaultWorkspaceDir={data.settings.defaultWorkspaceDir}
			key={id}
			isolateWorkspaces={data.isolateWorkspaces}
			agentId={id}
			agents={data.agents}
			catalogue={data.catalogue}
			onNavigate={navigate}
			onStartChat={(agentId) => void handleNewChat(agentId)}
		/>
	);
}

export function pageExtensions(t: ReturnType<typeof useLabels>): WorkspacePage[] {
	return [
		{ id: "chats", label: t("Chats"), icon: Message01Icon, path: "/channel/", app: "chat" },
		{
			id: "projects",
			app: "projects",
			label: t("Projects"),
			summary: t("Open a project folder and its conversations"),
			path: "/projects",
			icon: Folder01Icon,
			command: { slug: "projects", title: t("Open projects") },
			render: ({ data, navigate }) => <ProjectsPage data={data} navigate={navigate} />,
			detail: ({ data, navigate, handleNewChat }, id) => (
				<ProjectsPage data={data} navigate={navigate} id={id} start={handleNewChat} />
			),
		},
		{
			id: "files",
			summary: t("Find a file shared in chat"),
			label: t("Chat files"),
			icon: File02Icon,
			path: "/files",
			app: "attachments",
			render: ({ navigate }) => <FilesPage onNavigate={navigate} />,
		},
		{
			id: "agents",
			summary: t("Set instructions, model and tool permissions"),
			label: t("Agent settings"),
			icon: RoboticIcon,
			path: "/agent",
			app: "agents",
			command: { slug: "agent", title: t("Agent settings") },
			detail: (context, id) => settingsPage(context, id),
			render: (context) => settingsPage(context, context.profileId),
		},
		{
			id: "apps",
			summary: t("Connect MCP tool servers and remote A2A agents"),
			label: t("Apps"),
			icon: Plug01Icon,
			path: "/apps",
			app: "connections",
			command: { slug: "mcp", title: t("Connected apps") },
			render: ({ data }) => <AppsPage agents={data.agents} a2aPeers={data.a2aPeers} apps={data.apps} />,
		},
		{
			id: "skills",
			summary: t("Reusable slash-command playbooks"),
			label: t("Skills"),
			icon: SparklesIcon,
			path: "/skills",
			app: "skills",
			command: { slug: "skills", title: t("Skills") },
			render: ({ data, skillsDisabled }) => (
				<SkillsPage agents={data.agents} skills={data.skills} disabled={skillsDisabled} />
			),
		},
		{
			id: "discord",
			app: "discord",
			requiresAdministration: true,
			path: "/discord",
			icon: Message01Icon,
			label: t("Discord"),
			summary: t("Manage Discord bots and channel access"),
			command: { slug: "discord", title: t("Open Discord") },
			render: ({ data }) => <DiscordPage catalogue={data.catalogue} />,
		},
		{
			id: "reports",
			requiresAdministration: true,
			app: "saved-reports",
			path: "/reports",
			icon: ChartColumnIcon,
			label: t("Reports"),
			summary: t("View saved reports across conversations"),
			command: { slug: "reports", title: t("Open reports") },
			render: ({ profileId }) => <ReportsPage key={profileId} profileId={profileId} />,
		},
		{
			id: "activity",
			summary: t("Live work, audit log and CSV export"),
			label: t("Activity"),
			icon: Activity01Icon,
			path: "/activity",
			app: "approvals",
			render: ({ data, navigate }) => <ActivityPage data={data} navigate={navigate} />,
		},
	];
}
