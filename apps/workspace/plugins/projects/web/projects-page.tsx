import { useLabels } from "@/lib/language";
import type { Navigate } from "../../../web/src/lib/workspace-routes";
import { useState } from "react";
import type { BootstrapData } from "@tome/shared";
import { ArrowRight01Icon, Folder01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { ChatList } from "../../chat/web/chat-list";
import { Badge, Button, PageEmpty, PageRows, PageShell } from "@/components/ui/primitives";
import { ProjectDefaults } from "./project-defaults";
import { useWorkspaceScope } from "../../agents/web/workspace-scope";
import { NewProject } from "./new-project";
import { isPairedDevice } from "@/lib/session-token";
import { workLocationLabel } from "@/lib/display-format";

type ProjectPage = { data: BootstrapData; navigate: Navigate } & (
	| { id?: undefined }
	| { id: string; start: (id: string) => unknown }
);

export default function ProjectsPage(props: ProjectPage) {
	const t = useLabels();

	const { data, navigate } = props;
	const selected = useWorkspaceScope();
	const [creating, create] = useState(false);
	const projects = selected.projects;
	const paired = isPairedDevice();
	if (props.id !== undefined) {
		const project = projects.find((item) => item.id === props.id);
		const back = () => navigate("/projects");
		if (!project)
			return (
				<PageShell title={t("Project unavailable")} backLabel={t("Projects")} onBack={back}>
					{t("This project may have been removed.")}
				</PageShell>
			);
		const chats = selected.tree.roots.filter((chat) => chat.agentId === project.id && !chat.parentChannelId);
		return (
			<PageShell
				title={project.name}
				description={project.projectMachine ? t("Remote machine") : workLocationLabel(t, paired)}
				backLabel={t("Projects")}
				onBack={back}
				action={
					<div className="flex flex-wrap gap-2">
						{!data.disabledApps?.includes("agents") && (
							<Button variant="outline" onClick={() => navigate(`/agent/${project.id}`)}>
								{t("Project settings")}
							</Button>
						)}
						{!data.disabledApps?.includes("chat") && (
							<Button
								aria-label={t("New chat in {name}", { name: project.name })}
								disabled={project.paused}
								onClick={() => props.start(project.id)}
							>
								{t("New chat")}
							</Button>
						)}
					</div>
				}
			>
				<div className="mb-5 flex items-center gap-2 rounded-lg border border-border bg-card px-4 py-3">
					<HugeiconsIcon icon={Folder01Icon} size={17} className="shrink-0 text-muted-foreground" />
					<code className="break-all text-xs">{project.projectMachine || project.workspaceDir}</code>
					{project.paused && <Badge variant="warning">{t("Paused")}</Badge>}
				</div>
				{project.defaults && <ProjectDefaults project={project} agents={data.agents} />}
				{chats.length ? (
					<ChatList chats={chats} title={t("Project conversations")} onNavigate={navigate} />
				) : (
					<PageEmpty
						title={t("No conversations yet")}
						description={t(
							"Chats in this project share its folder and settings. Each chat keeps its own history.",
						)}
					/>
				)}
			</PageShell>
		);
	}
	return (
		<PageShell
			title={t("Projects")}
			description={t("Keep related conversations together in a working folder.")}
			action={
				<Button variant="outline" onClick={() => create(true)}>
					{t("New project")}
				</Button>
			}
		>
			{creating && (
				<NewProject
					agents={data.agents}
					defaultAgentId={selected.id}
					onClose={() => create(false)}
					onCreate={(project) => navigate(`/projects/${project.id}`)}
				/>
			)}
			{projects.length ? (
				<PageRows>
					{projects.map((project) => (
						<button
							type="button"
							key={project.id}
							onClick={() => navigate(`/projects/${project.id}`)}
							className="flex w-full cursor-pointer items-center gap-3 px-4 py-4 text-start hover:bg-accent/60"
						>
							<HugeiconsIcon icon={Folder01Icon} size={19} className="shrink-0 text-muted-foreground" />
							<span className="min-w-0 flex-1">
								<span className="block truncate text-sm font-medium">{project.name}</span>
								<span className="mt-1 block truncate text-xs text-muted-foreground">
									{workLocationLabel(t, paired, project.projectMachine)}
									{!project.projectMachine && ` · ${project.workspaceDir}`}
								</span>
							</span>
							{project.paused && <Badge variant="warning">{t("Paused")}</Badge>}
							<HugeiconsIcon icon={ArrowRight01Icon} className="rtl:-scale-x-100" size={15} />
						</button>
					))}
				</PageRows>
			) : (
				<PageEmpty
					title={t("Start with a folder")}
					description={t("Choose New project and select a folder on the host or a connected machine.")}
				/>
			)}
		</PageShell>
	);
}
