import { useLabels } from "@/lib/language";
import { PageRequest } from "@/components/page-request";
import type { Navigate } from "../../../web/src/lib/workspace-routes";
import { WorkLocation } from "../../devices/web/work-location";
import { ProjectDefaults } from "../../projects/web/project-defaults";
import { FolderInput } from "../../workspace/web/folder-input";
import {
	hasInstructionParent,
	TOOL_POLICY_MODES,
	type ModelCatalogue,
	type Agent,
	PROFILE_COLORS,
	profileColorFor,
	type UpdateAgentInput,
} from "@tome/shared";
import { Delete02Icon, Message01Icon, PauseIcon, PlayIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useId, useRef, useState } from "react";
import { useLayout } from "../../workspace/web/layout";
import { InstructionEditor } from "./instruction-editor";
import { AgentMark } from "./agent-mark";
import { AgentToolDialog } from "../../tools/web/agent-tool-dialog";
import { ModelPicker } from "../../providers/web/model-picker";
import { Button, Input, Modal, PageCard, PageRows, PageSection, PageShell, Switch } from "@/components/ui/primitives";
import { api } from "@/lib/workspace-api";

export function AgentSettings({
	defaultWorkspaceDir,
	isolateWorkspaces,
	agents,
	agentId,
	catalogue,
	onStartChat,
	onNavigate,
}: {
	defaultWorkspaceDir: string;
	isolateWorkspaces: boolean;
	agents: Agent[];
	agentId: string;
	catalogue: ModelCatalogue;
	onStartChat: (agentId: string) => void;
	onNavigate: Navigate;
}) {
	const t = useLabels();

	const queryClient = useQueryClient();
	const { disabled } = useLayout();
	const agentQuery = useQuery({
		queryKey: ["agent", agentId],
		queryFn: () => api.getAgent(agentId),
	});

	const [edits, setEdits] = useState<UpdateAgentInput>({});
	const [pending, setPending] = useState<UpdateAgentInput>();
	const [toolsOpen, setToolsOpen] = useState(false);
	const [savedNotice, setSavedNotice] = useState(false);
	const [profileError, setProfileError] = useState<string | null>(null);
	const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
	const profileFormId = useId();

	const agent = agentQuery.data;
	const project = agent?.kind === "project";
	const returnToProject = project && !disabled.includes("projects");
	const [confirming, setConfirming] = useState(false);
	const remove = useMutation({
		mutationFn: () => api.deleteAgent(agentId),
		onSuccess: async () => {
			await queryClient.invalidateQueries({ queryKey: ["bootstrap"] });
			onNavigate(returnToProject ? "/projects" : "/");
		},
	});

	useEffect(() => {
		return () => {
			if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
		};
	}, []);

	if (!agent) return <PageRequest subject="agent" query={agentQuery} home={() => onNavigate("/")} />;

	const base = { ...agent, ...pending };
	const {
		name,
		title,
		instructions,
		instructionFiles,
		avatarSeed,
		roleDescription,
		workspaceDir,
		provider,
		modelId,
		thinkingLevel,
		toolPolicy,
		allowSubagents,
		allowDelegation,
		a2aExposed,
	} = { ...base, ...edits };
	const changed = Object.keys(edits).length > 0;
	const missingName = !name.trim();
	const localFolder = !isolateWorkspaces && !agent.projectMachine;
	const missingFolder = localFolder && !workspaceDir.trim();
	const canSave = changed && !pending && !missingName && !missingFolder;
	const color = profileColorFor(avatarSeed || name || agent.name).id;
	const edit = <Key extends keyof UpdateAgentInput>(key: Key, value: UpdateAgentInput[Key]) =>
		setEdits((current) => {
			const next = { ...current, [key]: value };
			if (value === base[key]) delete next[key];
			return next;
		});
	const save = async () => {
		if (!canSave) return;
		const patch = { ...edits };
		if (!localFolder) delete patch.workspaceDir;
		setPending(edits);
		setEdits({});
		setProfileError(null);
		try {
			const saved = await api.updateAgent(agent.id, patch);
			queryClient.setQueryData(["agent", agentId], saved);
			await queryClient.invalidateQueries({ queryKey: ["bootstrap"] });
			setSavedNotice(true);
			if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
			saveTimerRef.current = setTimeout(() => setSavedNotice(false), 1800);
		} catch (err) {
			setEdits((newer) => ({ ...edits, ...newer }));
			setProfileError(err instanceof Error ? err.message : String(err));
		} finally {
			setPending(undefined);
		}
	};

	const deleteWarning = project
		? t("This removes the project and its chats from tome for all profiles. You can’t undo this.")
		: t("This removes the profile and its chats from tome. You can’t undo this.");
	const ProfileDetails = project ? "details" : "div";
	return (
		<PageShell
			className="settings-body agent-options"
			action={
				<>
					<Button
						aria-label={t("New chat with {name}", { name: agent.name })}
						disabled={agent.paused}
						onClick={() => onStartChat(agent.id)}
						variant="outline"
					>
						<HugeiconsIcon icon={Message01Icon} size={14} />
						<span>{t("New chat")}</span>
					</Button>
					<Button disabled={!canSave} onClick={() => void save()}>
						{pending ? t("Saving…") : savedNotice && !changed ? t("Saved") : t("Save changes")}
					</Button>
				</>
			}
			backLabel={returnToProject ? t("Back to project") : t("Back to home")}
			description={
				project
					? t("Project settings")
					: agent.title || t("Set the instructions, model, files and tools for this agent.")
			}
			onBack={() => onNavigate(returnToProject ? `/projects/${agent.id}` : "/")}
			title={agent.name}
		>
			{profileError && (
				<div
					role="alert"
					className="rounded-lg border border-destructive/30 bg-destructive/10 px-3.5 py-2 text-xs text-destructive"
				>
					{profileError}
				</div>
			)}

			{project && agent.defaults && (
				<ProjectDefaults project={agent} agents={agents} editing={changed || !!pending} expanded />
			)}
			<PageSection title={project ? t("Project details") : t("Identity")}>
				<PageCard className="p-4 sm:p-5 space-y-4">
					<div className="space-y-1.5">
						<label className="text-xs font-medium text-foreground" htmlFor={`${profileFormId}-name`}>
							{project ? t("Project name") : t("Name")}
						</label>
						<Input
							id={`${profileFormId}-name`}
							aria-invalid={missingName}
							aria-describedby={missingName ? `${profileFormId}-name-error` : undefined}
							onChange={(e) => edit("name", e.target.value)}
							value={name}
							required
						/>
						{missingName && (
							<p id={`${profileFormId}-name-error`} className="text-xs text-destructive">
								{t("Enter a name.")}
							</p>
						)}
					</div>
					<InstructionEditor
						key={agent.id}
						project={project}
						parents={
							localFolder &&
							hasInstructionParent(
								agent,
								agents.find((a) => a.id === agent.defaults?.parentId),
								workspaceDir,
							)
						}
						files={!disabled.includes("files")}
						scope={instructionFiles ?? "workspace"}
						text={instructions}
						change={(text) => edit("instructions", text)}
						setScope={(value) => edit("instructionFiles", value)}
					/>

					<ProfileDetails className="space-y-4">
						{project && (
							<summary className="cursor-pointer text-sm text-muted-foreground hover:text-foreground">
								{t("Color, title and summary")}
							</summary>
						)}
						<div className="flex flex-wrap items-center gap-4">
							<AgentMark name={name || agent.name} seed={avatarSeed} size={64} />
							<fieldset className="min-w-0 space-y-1.5">
								<legend className="text-xs font-medium text-muted-foreground">
									{project ? t("Project color") : t("Profile color")}
								</legend>
								<div className="flex flex-wrap gap-1.5 sm:gap-2">
									{PROFILE_COLORS.map((pal) => (
										<button
											aria-label={t(pal.label)}
											aria-pressed={color === pal.id}
											className="size-6 rounded-full border border-border transition-transform hover:scale-110 cursor-pointer aria-pressed:border-foreground aria-pressed:ring-2 aria-pressed:ring-ring/50 aria-pressed:scale-105"
											key={pal.id}
											onClick={() => edit("avatarSeed", pal.id)}
											style={{ background: pal.color }}
											title={t(pal.label)}
											type="button"
										/>
									))}
								</div>
							</fieldset>
						</div>
						<div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
							<div className="space-y-1.5">
								<label className="text-xs font-medium text-foreground" htmlFor={`${profileFormId}-title`}>
									{t("Title")}
								</label>
								<Input
									id={`${profileFormId}-title`}
									onChange={(e) => edit("title", e.target.value)}
									value={title}
								/>
							</div>
							<div className="space-y-1.5">
								<label className="text-xs font-medium text-foreground" htmlFor={`${profileFormId}-summary`}>
									{t("Summary")}
								</label>
								<Input
									id={`${profileFormId}-summary`}
									onChange={(e) => edit("roleDescription", e.target.value)}
									value={roleDescription}
								/>
							</div>
						</div>
					</ProfileDetails>
				</PageCard>
			</PageSection>

			<PageSection title={t("Model and workspace")}>
				<PageRows>
					<div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5">
						<div>
							<div className="text-sm font-medium text-foreground">{t("Default model")}</div>
							<div className="text-xs text-muted-foreground">
								{project
									? t("Applies to new chats in this project.")
									: t("Overrides the workspace default for this agent.")}
							</div>
						</div>
						<ModelPicker
							catalogue={catalogue}
							modelId={modelId}
							onChange={(model) => setEdits((current) => ({ ...current, ...model }))}
							onManageProviders={() => onNavigate("/settings/providers")}
							providerId={provider}
							thinkingLevel={thinkingLevel}
						/>
					</div>
					{isolateWorkspaces ? (
						<p className="p-4 text-sm text-muted-foreground">
							{t(
								"This host gives each chat its own files and terminal. The browser and connected apps are shared.",
							)}
						</p>
					) : agent.projectMachine ? (
						<div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3.5">
							<span className="text-sm font-medium">{t("Remote machine")}</span>
							<WorkLocation agent={agent} navigate={onNavigate} />
						</div>
					) : (
						<div className="space-y-2 px-4 py-3.5">
							<label className="text-sm font-medium text-foreground" htmlFor={`${profileFormId}-workspace`}>
								{project ? t("Project folder") : t("Workspace directory")}
							</label>
							<div className="text-xs text-muted-foreground">
								{t("File tools use this folder. The interactive terminal starts here.")}
							</div>
							<FolderInput
								id={`${profileFormId}-workspace`}
								aria-invalid={missingFolder}
								aria-describedby={missingFolder ? `${profileFormId}-folder-error` : undefined}
								required
								onChange={(path) => edit("workspaceDir", path)}
								value={workspaceDir}
							/>
							{missingFolder && (
								<p id={`${profileFormId}-folder-error`} className="text-xs text-destructive">
									{t("Choose a folder.")}
								</p>
							)}
							{agent.builtIn &&
								(workspaceDir === defaultWorkspaceDir ? (
									<p className="text-xs text-muted-foreground">
										{t("Using the default workspace directory.")}
									</p>
								) : (
									<Button
										variant="outline"
										size="sm"
										type="button"
										onClick={() => edit("workspaceDir", defaultWorkspaceDir)}
									>
										{t("Use default folder")}
									</Button>
								))}
						</div>
					)}
					<div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3.5">
						<div className="min-w-0 flex-1 basis-48">
							<label className="text-sm font-medium" htmlFor={`${profileFormId}-approvals`}>
								{t("Tool approvals")}
							</label>
							<p className="text-xs text-muted-foreground" id={`${profileFormId}-policy`}>
								{toolPolicy === "ask_destructive"
									? t("Follow Ask before acting in Settings.")
									: toolPolicy === "ask_always"
										? t("Ask before each tool call without a saved decision.")
										: t("Run workspace tools automatically. Connected apps can still ask.")}
							</p>
						</div>
						<select
							id={`${profileFormId}-approvals`}
							aria-describedby={`${profileFormId}-policy`}
							className="min-h-10 w-full cursor-pointer rounded-lg border border-border bg-background px-3 text-sm sm:w-auto focus-visible:outline-2 focus-visible:outline-ring"
							value={toolPolicy}
							onChange={(event) => {
								const policy = TOOL_POLICY_MODES.find((value) => value === event.target.value);
								if (policy) edit("toolPolicy", policy);
							}}
						>
							<option value="ask_destructive">{t("Use workspace setting")}</option>
							<option value="ask_always">{t("Ask each time")}</option>
							<option value="auto_approve">{t("Auto-approve workspace")}</option>
						</select>
					</div>
				</PageRows>
			</PageSection>

			<ProfileDetails className="space-y-4">
				{project && <summary className="cursor-pointer text-sm font-medium">{t("Delegation and sharing")}</summary>}
				<PageSection title={t("Delegation and remote agents")}>
					<PageRows>
						<div className="flex items-center justify-between gap-4 px-4 py-3.5">
							<div>
								<div className="text-sm font-medium text-foreground">{t("Allow subagent spawning")}</div>
								<div className="text-xs text-muted-foreground">
									{t("Let this agent start subagents for parallel work.")}
								</div>
							</div>
							<Switch
								ariaLabel={t("Allow subagent spawning")}
								checked={allowSubagents}
								onCheckedChange={(v) => edit("allowSubagents", v)}
							/>
						</div>
						<div className="flex items-center justify-between gap-4 px-4 py-3.5">
							<div>
								<div className="text-sm font-medium text-foreground">{t("Delegate to projects")}</div>
								<div className="text-xs text-muted-foreground">
									{t("Send a task to another project with its own tools and working folder.")}
								</div>
							</div>
							<Switch
								ariaLabel={t("Delegate to projects")}
								checked={allowDelegation}
								onCheckedChange={(v) => edit("allowDelegation", v)}
							/>
						</div>
						<div className="flex items-center justify-between gap-4 px-4 py-3.5">
							<div>
								<div className="text-sm font-medium text-foreground">{t("Expose via A2A protocol")}</div>
								<div className="text-xs text-muted-foreground">
									{t(
										"Advertise this agent in /.well-known/agent-card.json and accept /api/a2a JSON-RPC tasks.",
									)}
								</div>
							</div>
							<Switch
								ariaLabel={t("Expose via A2A protocol")}
								checked={a2aExposed}
								onCheckedChange={(v) => edit("a2aExposed", v)}
							/>
						</div>
					</PageRows>
				</PageSection>
			</ProfileDetails>
			<PageSection
				title={t("Tool access")}
				description={
					project
						? t("These permissions apply to every chat in the project.")
						: t("Permissions apply to every chat with this agent.")
				}
			>
				<Button variant="outline" onClick={() => setToolsOpen(true)}>
					{t("Manage tools")}
				</Button>
				{toolsOpen && <AgentToolDialog agentId={agent.id} close={() => setToolsOpen(false)} />}
			</PageSection>

			<PageSection title={t("Status")}>
				<PageRows>
					<div className="flex items-center justify-between gap-4 px-4 py-3.5">
						<div>
							<div className="wrap-anywhere text-sm font-medium text-foreground">
								{agent.paused
									? project
										? t("Project is paused")
										: t("Agent is paused")
									: t("Pause {name}", { name: agent.name })}
							</div>
							<div className="text-xs text-muted-foreground">{t("Pausing blocks new requests.")}</div>
						</div>
						<Button
							onClick={async () => {
								setProfileError(null);
								try {
									await api.updateAgent(agent.id, { paused: !agent.paused });
									void queryClient.invalidateQueries({ queryKey: ["agent", agentId] });
									void queryClient.invalidateQueries({ queryKey: ["bootstrap"] });
								} catch (err) {
									setProfileError(err instanceof Error ? err.message : String(err));
								}
							}}
							size="sm"
							variant="outline"
						>
							<HugeiconsIcon icon={agent.paused ? PlayIcon : PauseIcon} size={14} />
							<span>{agent.paused ? t("Resume") : t("Pause")}</span>
						</Button>
					</div>
					{!agent.builtIn && (
						<div className="flex items-center justify-between gap-4 px-4 py-3.5">
							<div>
								<div className="text-sm font-medium text-destructive">
									{project ? t("Delete project") : t("Delete profile")}
								</div>
								<div className="text-xs text-muted-foreground">{deleteWarning}</div>
							</div>
							<Button
								aria-haspopup="dialog"
								onClick={() => {
									remove.reset();
									setConfirming(true);
								}}
								size="sm"
								variant="destructive"
							>
								<HugeiconsIcon icon={Delete02Icon} size={14} />
								<span>{t("Delete")}</span>
							</Button>
							<Modal
								open={confirming}
								title={t("Delete {name}?", { name: agent.name })}
								description={deleteWarning}
								onOpenChange={(open) => {
									if (!remove.isPending) setConfirming(open);
								}}
							>
								{remove.error && (
									<p role="alert" className="mb-3 wrap-anywhere text-sm text-destructive">
										{remove.error.message}
									</p>
								)}
								<div className="flex flex-wrap justify-end gap-2">
									<Button variant="outline" disabled={remove.isPending} onClick={() => setConfirming(false)}>
										{t("Cancel")}
									</Button>
									<Button variant="destructive" disabled={remove.isPending} onClick={() => remove.mutate()}>
										{remove.isPending ? t("Deleting…") : t("Delete")}
									</Button>
								</div>
							</Modal>
						</div>
					)}
				</PageRows>
			</PageSection>
		</PageShell>
	);
}
