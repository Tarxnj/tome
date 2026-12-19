import type { Navigate } from "../lib/workspace-routes";
import { lazy, type ReactNode } from "react";
import type { BootstrapData } from "@tome/shared";
import {
	Activity01Icon,
	Folder01Icon,
	Message01Icon,
	Plug01Icon,
	RoboticIcon,
	SparklesIcon,
} from "@hugeicons/core-free-icons";
const ProjectsPage = lazy(() => import("../../../plugins/projects/web/projects-page"));
const FilesPage = lazy(() =>
	import("../../../plugins/attachments/web/files-page").then((m) => ({ default: m.FilesPage })),
);
const AgentSettings = lazy(() =>
	import("../../../plugins/agents/web/agent-settings").then((m) => ({ default: m.AgentSettings })),
);
const AppsPage = lazy(() =>
	import("../../../plugins/connections/web/apps-page").then((m) => ({ default: m.AppsPage })),
);
const SkillsPage = lazy(() =>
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
type WorkspacePage = {
	id: string;
	app: string;
	path: string;
	icon: typeof Message01Icon;
	label: string;
	summary?: string;
	command?: { slug: string; title: string };
	render?: (context: PageContext) => ReactNode;
	detail?: (context: PageContext, id: string) => ReactNode;
};
function settingsPage({ data, navigate, handleNewChat }: PageContext, id: string) {
	return (
		<AgentSettings
			key={id}
			isolateWorkspaces={data.isolateWorkspaces}
			agentId={id}
			catalogue={data.catalogue}
			onNavigate={navigate}
			onStartChat={(agentId) => void handleNewChat(agentId)}
		/>
	);
}

export const pageExtensions: WorkspacePage[] = [
	{ id: "chats", label: "Chats", icon: Message01Icon, path: "/channel/", app: "chat" },
	{
		id: "projects",
		app: "projects",
		label: "Projects",
		summary: "Open a project folder and its conversations",
		path: "/projects",
		icon: Folder01Icon,
		command: { slug: "projects", title: "Open projects" },
		render: ({ data, navigate }) => <ProjectsPage data={data} navigate={navigate} />,
		detail: ({ data, navigate, handleNewChat }, id) => (
			<ProjectsPage data={data} navigate={navigate} id={id} start={handleNewChat} />
		),
	},
	{
		id: "files",
		summary: "Find a file shared in chat",
		label: "Chat files",
		icon: Folder01Icon,
		path: "/files",
		app: "attachments",
		render: ({ navigate }) => <FilesPage onNavigate={navigate} />,
	},
	{
		id: "agents",
		summary: "Set instructions, model and tool permissions",
		label: "Agent settings",
		icon: RoboticIcon,
		path: "/agent",
		app: "agents",
		command: { slug: "agent", title: "Agent settings" },
		detail: (context, id) => settingsPage(context, id),
		render: (context) => settingsPage(context, context.profileId),
	},
	{
		id: "apps",
		summary: "Connect MCP tool servers and remote A2A agents",
		label: "Apps",
		icon: Plug01Icon,
		path: "/apps",
		app: "connections",
		command: { slug: "mcp", title: "Connected apps" },
		render: ({ data }) => <AppsPage agents={data.agents} a2aPeers={data.a2aPeers} apps={data.apps} />,
	},
	{
		id: "skills",
		summary: "Reusable slash-command playbooks",
		label: "Skills",
		icon: SparklesIcon,
		path: "/skills",
		app: "skills",
		command: { slug: "skills", title: "Skills" },
		render: ({ data, skillsDisabled }) => (
			<SkillsPage agents={data.agents} skills={data.skills} disabled={skillsDisabled} />
		),
	},
	{
		id: "activity",
		summary: "Audit log and CSV export",
		label: "Activity",
		icon: Activity01Icon,
		path: "/activity",
		app: "approvals",
		render: ({ data }) => <ActivityPage agents={data.agents} />,
	},
];
