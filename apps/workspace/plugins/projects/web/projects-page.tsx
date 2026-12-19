import type { Navigate } from "../../../web/src/lib/workspace-routes";
import { useState } from "react";
import type { BootstrapData } from "@tome/shared";
import { ArrowRight01Icon, Folder01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { ChatList } from "../../chat/web/chat-list";
import { Badge, Button, PageEmpty, PageRows, PageShell } from "@/components/ui/primitives";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/workspace-api";
import { useWorkspaceScope } from "../../agents/web/workspace-scope";
import { NewProject } from "./new-project";

type ProjectPage = { data: BootstrapData; navigate: Navigate } & (
	| { id?: undefined }
	| { id: string; start: (id: string) => unknown }
);

export default function ProjectsPage(props: ProjectPage) {
	const { data, navigate } = props;
	const selected = useWorkspaceScope();
	const [creating, create] = useState(false);
	const cache = useQueryClient();
	const resume = useMutation({
		mutationFn: ({ id, resumeDefaults }: { id: string; resumeDefaults: "model" | "instructions" }) =>
			api.updateAgent(id, { resumeDefaults }),
		onSuccess: () => cache.invalidateQueries({ queryKey: ["bootstrap"] }),
	});
	const projects = selected.projects;
	if (props.id !== undefined) {
		const project = projects.find((item) => item.id === props.id);
		const back = () => navigate("/projects");
		if (!project)
			return (
				<PageShell title="Project unavailable" backLabel="Projects" onBack={back}>
					This project may have been removed.
				</PageShell>
			);
		const parent = data.agents.find((entry) => entry.id === project.defaults?.parentId);
		const chats = selected.chats.filter((chat) => chat.agentId === project.id && !chat.parentChannelId);
		return (
			<PageShell
				title={project.name}
				description={project.projectMachine || "This computer"}
				backLabel="Projects"
				onBack={back}
				action={
					<div className="flex flex-wrap gap-2">
						{!data.disabledApps?.includes("agents") && (
							<Button variant="outline" onClick={() => navigate(`/agent/${project.id}`)}>
								Project settings
							</Button>
						)}
						{!data.disabledApps?.includes("chat") && (
							<Button
								aria-label={`New chat in ${project.name}`}
								disabled={project.paused}
								onClick={() => props.start(project.id)}
							>
								New chat
							</Button>
						)}
					</div>
				}
			>
				<div className="mb-5 flex items-center gap-2 rounded-lg border border-border bg-card px-4 py-3">
					<HugeiconsIcon icon={Folder01Icon} size={17} className="shrink-0 text-muted-foreground" />
					<code className="break-all text-xs">{project.workspaceDir}</code>
					{project.paused && <Badge variant="warning">Paused</Badge>}
				</div>
				{project.defaults && (
					<section className="mb-5 space-y-2 text-sm" aria-label="Project defaults">
						<details
							open={
								!parent ||
								!project.defaults.model ||
								(parent.kind === "project" && !project.defaults.instructions)
							}
						>
							<summary className="cursor-pointer font-medium text-muted-foreground hover:text-foreground">
								Project defaults
							</summary>
							<dl className="my-3 grid grid-cols-[auto_minmax(0,1fr)] gap-x-6 gap-y-1 text-muted-foreground [overflow-wrap:anywhere]">
								<dt>Model and reasoning</dt>
								<dd>
									{project.defaults.model ? `From ${parent?.name ?? "unavailable parent"}` : "This project"}
								</dd>
								<dt>Instructions</dt>
								<dd>
									{project.defaults.instructions
										? `From ${parent?.name ?? "unavailable parent"}`
										: "This project"}
								</dd>
								<dt>Tools</dt>
								<dd>Restricted by {parent?.name ?? "unavailable parent"}</dd>
							</dl>
							{parent &&
								!data.disabledApps?.includes("agents") &&
								(["model", "instructions"] as const).map(
									(field) =>
										(field === "model" || parent.kind === "project") &&
										!project.defaults?.[field] && (
											<Button
												key={field}
												variant="outline"
												size="sm"
												disabled={resume.isPending}
												onClick={() => resume.mutate({ id: project.id, resumeDefaults: field })}
											>
												Use {parent.name} {field}
											</Button>
										),
								)}
							{resume.error && (
								<p role="alert" className="text-destructive">
									{resume.error.message}
								</p>
							)}
						</details>
					</section>
				)}
				{chats.length ? (
					<ChatList chats={chats} title="Project conversations" onNavigate={navigate} />
				) : (
					<PageEmpty
						title="No conversations yet"
						description="Chats in this project share its folder and settings. Each chat keeps its own history."
					/>
				)}
			</PageShell>
		);
	}
	return (
		<PageShell
			title="Projects"
			description="Keep related conversations together in a working folder."
			action={
				<Button variant="outline" onClick={() => create(true)}>
					New project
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
							className="flex w-full cursor-pointer items-center gap-3 px-4 py-4 text-left hover:bg-accent/60"
						>
							<HugeiconsIcon icon={Folder01Icon} size={19} className="shrink-0 text-muted-foreground" />
							<span className="min-w-0 flex-1">
								<span className="block truncate text-sm font-medium">{project.name}</span>
								<span className="mt-1 block truncate text-xs text-muted-foreground">
									{project.projectMachine || "This computer"} · {project.workspaceDir}
								</span>
							</span>
							{project.paused && <Badge variant="warning">Paused</Badge>}
							<HugeiconsIcon icon={ArrowRight01Icon} size={15} />
						</button>
					))}
				</PageRows>
			) : (
				<PageEmpty
					title="Start with a folder"
					description="Choose New project and select a folder on this computer or a connected machine."
				/>
			)}
		</PageShell>
	);
}
