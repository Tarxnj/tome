import type { Navigate } from "../../../web/src/lib/workspace-routes";
import { FolderInput } from "../../workspace/web/folder-input";
import {
	type ModelCatalogue,
	PROFILE_COLORS,
	profileColorFor,
	type ThinkingLevel,
	type ToolPolicyMode,
} from "@tome/shared";
import { Delete02Icon, Message01Icon, PauseIcon, PlayIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { useLayout } from "../../workspace/web/layout";
import { AgentMark } from "./agent-mark";
import { AgentToolDialog } from "../../tools/web/agent-tool-dialog";
import { ModelPicker } from "../../providers/web/model-picker";
import {
	Button,
	Input,
	PageCard,
	PageRows,
	PageSection,
	PageShell,
	Switch,
	Textarea,
} from "@/components/ui/primitives";
import { api } from "@/lib/workspace-api";

export function AgentSettings({
	isolateWorkspaces,
	agentId,
	catalogue,
	onStartChat,
	onNavigate,
}: {
	isolateWorkspaces: boolean;
	agentId: string;
	catalogue: ModelCatalogue;
	onStartChat: (agentId: string) => void;
	onNavigate: Navigate;
}) {
	const queryClient = useQueryClient();
	const { disabled } = useLayout();
	const agentQuery = useQuery({
		queryKey: ["agent", agentId],
		queryFn: () => api.getAgent(agentId),
	});

	const [name, setName] = useState("");
	const [title, setTitle] = useState("");
	const [roleDescription, setRoleDescription] = useState("");
	const [instructions, setInstructions] = useState("");
	const [workspaceDir, setWorkspaceDir] = useState("");
	const [avatarSeed, setAvatarSeed] = useState("");
	const [toolPolicy, setToolPolicy] = useState<ToolPolicyMode>("ask_destructive");
	const [toolsOpen, setToolsOpen] = useState(false);
	const [allowSubagents, setAllowSubagents] = useState(true);
	const [allowDelegation, setAllowDelegation] = useState(true);
	const [a2aExposed, setA2aExposed] = useState(true);
	const [provider, setProvider] = useState<string | null>(null);
	const [modelId, setModelId] = useState<string | null>(null);
	const [thinking, setThinking] = useState<ThinkingLevel | null>(null);
	const [saving, setSaving] = useState(false);
	const [savedNotice, setSavedNotice] = useState(false);
	const [profileError, setProfileError] = useState<string | null>(null);
	const hydratedAgentIdRef = useRef<string | null>(null);
	const unsavedEdits = useRef(0);
	const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
	const profileFormId = useId();

	const agent = agentQuery.data;

	useEffect(() => {
		return () => {
			if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
		};
	}, []);

	useLayoutEffect(() => {
		if (!agent) return;
		const switchingAgent = hydratedAgentIdRef.current !== agent.id;
		if (!switchingAgent && unsavedEdits.current) return;
		hydratedAgentIdRef.current = agent.id;
		unsavedEdits.current = 0;
		setName(agent.name);
		setTitle(agent.title);
		setRoleDescription(agent.roleDescription);
		setInstructions(agent.instructions);
		setWorkspaceDir(agent.workspaceDir);
		setAvatarSeed(agent.avatarSeed);
		setToolPolicy(agent.toolPolicy);
		setAllowSubagents(agent.allowSubagents);
		setAllowDelegation(agent.allowDelegation);
		setA2aExposed(agent.a2aExposed);
		setProvider(agent.provider);
		setModelId(agent.modelId);
		setThinking(agent.thinkingLevel);
	}, [agent]);

	if (agentQuery.isLoading) {
		return <div className="p-10 text-sm text-muted-foreground">Loading agent…</div>;
	}
	if (agentQuery.isError) {
		return (
			<PageShell backLabel="Home" onBack={() => onNavigate("/")} title="Could not load agent">
				<p className="text-xs text-muted-foreground">
					{agentQuery.error instanceof Error ? agentQuery.error.message : "Request failed"}
				</p>
				<div className="flex gap-2">
					<Button onClick={() => void agentQuery.refetch()} variant="outline">
						Retry
					</Button>
					<Button onClick={() => onNavigate("/")} variant="ghost">
						Back to home
					</Button>
				</div>
			</PageShell>
		);
	}
	if (!agent) {
		return (
			<PageShell backLabel="Home" onBack={() => onNavigate("/")} title="Agent not found">
				<Button onClick={() => onNavigate("/")} variant="outline">
					Back to home
				</Button>
			</PageShell>
		);
	}

	const markDirty = () => {
		unsavedEdits.current++;
		setSavedNotice(false);
	};

	const save = async () => {
		const submitted = unsavedEdits.current;
		setSaving(true);
		setProfileError(null);
		try {
			await api.updateAgent(agent.id, {
				name: name.trim() || agent.name,
				title: title.trim(),
				roleDescription: roleDescription.trim(),
				instructions,
				...(!isolateWorkspaces && { workspaceDir: workspaceDir.trim() || agent.workspaceDir }),
				avatarSeed,
				toolPolicy,
				...(allowSubagents !== agent.allowSubagents && { allowSubagents }),
				...(allowDelegation !== agent.allowDelegation && { allowDelegation }),
				a2aExposed,
				provider,
				modelId,
				thinkingLevel: thinking,
			});
			if (unsavedEdits.current === submitted) unsavedEdits.current = 0;
			await queryClient.invalidateQueries({ queryKey: ["agent", agentId] });
			await queryClient.invalidateQueries({ queryKey: ["bootstrap"] });
			if (unsavedEdits.current) return;
			setSavedNotice(true);
			if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
			saveTimerRef.current = setTimeout(() => setSavedNotice(false), 1800);
		} catch (err) {
			setProfileError(err instanceof Error ? err.message : String(err));
		} finally {
			setSaving(false);
		}
	};

	const project = agent.kind === "project";
	const returnToProject = project && !disabled.includes("projects");
	const subject = project ? "project" : "agent";
	const ProfileDetails = project ? "details" : "div";
	return (
		<PageShell
			action={
				<>
					<Button
						aria-label={`New chat with ${agent.name}`}
						disabled={agent.paused}
						onClick={() => onStartChat(agent.id)}
						variant="outline"
					>
						<HugeiconsIcon icon={Message01Icon} size={14} />
						<span>New chat</span>
					</Button>
					<Button disabled={saving} onClick={() => void save()}>
						{saving ? "Saving…" : savedNotice ? "Saved" : "Save changes"}
					</Button>
				</>
			}
			backLabel={returnToProject ? "Back to project" : "Back to home"}
			description={
				project ? "Project settings" : agent.title || "Set the instructions, model, files and tools for this agent."
			}
			onBack={() => onNavigate(returnToProject ? `/projects/${agent.id}` : "/")}
			title={agent.name}
		>
			{profileError && (
				<div className="rounded-lg border border-destructive/30 bg-destructive/10 px-3.5 py-2 text-xs text-destructive">
					{profileError}
				</div>
			)}

			<PageSection title={project ? "Project details" : "Identity"}>
				<PageCard className="p-4 sm:p-5 space-y-4">
					<div className="space-y-1.5">
						<label className="text-xs font-medium text-foreground" htmlFor={`${profileFormId}-name`}>
							{project ? "Project name" : "Name"}
						</label>
						<Input
							id={`${profileFormId}-name`}
							onChange={(e) => {
								markDirty();
								setName(e.target.value);
							}}
							value={name}
						/>
					</div>
					<div className="space-y-1.5">
						<label className="text-xs font-medium text-foreground" htmlFor={`${profileFormId}-instructions`}>
							{project ? "Project instructions" : "System instructions"}
						</label>
						<Textarea
							id={`${profileFormId}-instructions`}
							onChange={(e) => {
								markDirty();
								setInstructions(e.target.value);
							}}
							rows={4}
							value={instructions}
						/>
					</div>

					<ProfileDetails className="space-y-4">
						{project && (
							<summary className="cursor-pointer text-sm text-muted-foreground hover:text-foreground">
								Profile details
							</summary>
						)}
						<div className="flex flex-wrap items-center gap-4">
							<AgentMark name={name || agent.name} seed={avatarSeed} size={64} />
							<div className="space-y-1.5">
								<div className="text-xs font-medium text-muted-foreground">Profile color</div>
								<div className="flex flex-wrap gap-2">
									{PROFILE_COLORS.map((pal) => (
										<button
											aria-label={pal.label}
											className={`size-6 rounded-full border transition-transform hover:scale-110 cursor-pointer ${
												profileColorFor(avatarSeed || name || agent.name).id === pal.id
													? "border-foreground ring-2 ring-ring/50 scale-105"
													: "border-border"
											}`}
											key={pal.id}
											onClick={() => {
												markDirty();
												setAvatarSeed(pal.id);
											}}
											style={{ background: pal.color }}
											title={pal.label}
											type="button"
										/>
									))}
								</div>
							</div>
						</div>
						<div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
							<div className="space-y-1.5">
								<label className="text-xs font-medium text-foreground" htmlFor={`${profileFormId}-title`}>
									Title
								</label>
								<Input
									id={`${profileFormId}-title`}
									onChange={(e) => {
										markDirty();
										setTitle(e.target.value);
									}}
									value={title}
								/>
							</div>
							<div className="space-y-1.5">
								<label className="text-xs font-medium text-foreground" htmlFor={`${profileFormId}-summary`}>
									Summary
								</label>
								<Input
									id={`${profileFormId}-summary`}
									onChange={(e) => {
										markDirty();
										setRoleDescription(e.target.value);
									}}
									value={roleDescription}
								/>
							</div>
						</div>
					</ProfileDetails>
				</PageCard>
			</PageSection>

			<PageSection title="Model and workspace">
				<PageRows>
					<div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5">
						<div>
							<div className="text-sm font-medium text-foreground">Default model</div>
							<div className="text-xs text-muted-foreground">
								{project
									? "Applies to new chats in this project."
									: "Overrides the workspace default for this agent."}
							</div>
						</div>
						<ModelPicker
							catalogue={catalogue}
							modelId={modelId}
							onChange={(next) => {
								markDirty();
								setProvider(next.provider);
								setModelId(next.modelId);
								setThinking(next.thinkingLevel);
							}}
							onManageProviders={() => onNavigate("/settings/providers")}
							providerId={provider}
							thinkingLevel={thinking}
						/>
					</div>
					{isolateWorkspaces ? (
						<p className="p-4 text-sm text-muted-foreground">
							This host gives each chat its own files and terminal. The browser and connected apps are shared.
						</p>
					) : (
						<div className="space-y-2 px-4 py-3.5">
							<label className="text-sm font-medium text-foreground" htmlFor={`${profileFormId}-workspace`}>
								{project ? "Project folder" : "Workspace directory"}
							</label>
							<div className="text-xs text-muted-foreground">
								File tools use this folder. The interactive terminal starts here.
							</div>
							<FolderInput
								id={`${profileFormId}-workspace`}
								onChange={(path) => {
									markDirty();
									setWorkspaceDir(path);
								}}
								value={workspaceDir}
							/>
						</div>
					)}
					<div className="space-y-2 px-4 py-3.5">
						<div className="text-sm font-medium text-foreground">Approval policy</div>
						<div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
							{(
								[
									{
										id: "ask_destructive",
										label: "Use workspace setting",
										desc: "Follow Ask before acting in Settings",
									},
									{
										id: "ask_always",
										label: "Ask every time",
										desc: "Ask when an action has no saved decision",
									},
									{
										id: "auto_approve",
										label: "Auto-approve workspace",
										desc: "Run built-in workspace tools without pausing",
									},
								] as const
							).map((mode) => (
								<button
									className={`rounded-lg border p-3 text-left transition-colors cursor-pointer ${
										toolPolicy === mode.id
											? "border-primary bg-secondary/60"
											: "border-border hover:bg-secondary/30"
									}`}
									key={mode.id}
									onClick={() => {
										markDirty();
										setToolPolicy(mode.id);
									}}
									type="button"
								>
									<div className="text-xs font-medium text-foreground">{mode.label}</div>
									<div className="mt-0.5 text-[11px] text-muted-foreground">{mode.desc}</div>
								</button>
							))}
						</div>
					</div>
				</PageRows>
			</PageSection>

			<ProfileDetails className="space-y-4">
				{project && <summary className="cursor-pointer text-sm font-medium">Delegation and sharing</summary>}
				<PageSection title="Delegation and remote agents">
					<PageRows>
						<div className="flex items-center justify-between gap-4 px-4 py-3.5">
							<div>
								<div className="text-sm font-medium text-foreground">Allow subagent spawning</div>
								<div className="text-xs text-muted-foreground">
									Let this agent start subagents for parallel work.
								</div>
							</div>
							<Switch
								ariaLabel="Allow subagent spawning"
								checked={allowSubagents}
								onCheckedChange={(v) => {
									markDirty();
									setAllowSubagents(v);
								}}
							/>
						</div>
						<div className="flex items-center justify-between gap-4 px-4 py-3.5">
							<div>
								<div className="text-sm font-medium text-foreground">Delegate to projects</div>
								<div className="text-xs text-muted-foreground">
									Send a task to another project with its own tools and working folder.
								</div>
							</div>
							<Switch
								ariaLabel="Delegate to projects"
								checked={allowDelegation}
								onCheckedChange={(v) => {
									markDirty();
									setAllowDelegation(v);
								}}
							/>
						</div>
						<div className="flex items-center justify-between gap-4 px-4 py-3.5">
							<div>
								<div className="text-sm font-medium text-foreground">Expose via A2A protocol</div>
								<div className="text-xs text-muted-foreground">
									Advertise this agent in /.well-known/agent-card.json and accept /api/a2a JSON-RPC tasks.
								</div>
							</div>
							<Switch
								ariaLabel="Expose via A2A protocol"
								checked={a2aExposed}
								onCheckedChange={(v) => {
									markDirty();
									setA2aExposed(v);
								}}
							/>
						</div>
					</PageRows>
				</PageSection>
			</ProfileDetails>
			<PageSection
				title="Tool access"
				description={
					project
						? "These permissions apply to every chat in the project."
						: "Permissions apply to every chat with this agent."
				}
			>
				<Button variant="outline" onClick={() => setToolsOpen(true)}>
					Manage tools
				</Button>
				{toolsOpen && <AgentToolDialog agentId={agent.id} close={() => setToolsOpen(false)} />}
			</PageSection>

			<PageSection title="Status">
				<PageRows>
					<div className="flex items-center justify-between gap-4 px-4 py-3.5">
						<div>
							<div className="text-sm font-medium text-foreground">
								{agent.paused ? (project ? "Project is paused" : "Agent is paused") : `Pause ${subject}`}
							</div>
							<div className="text-xs text-muted-foreground">Pausing blocks new requests.</div>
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
							<span>{agent.paused ? "Resume" : "Pause"}</span>
						</Button>
					</div>
					{!agent.builtIn && (
						<div className="flex items-center justify-between gap-4 px-4 py-3.5">
							<div>
								<div className="text-sm font-medium text-destructive">Delete {subject}</div>
								<div className="text-xs text-muted-foreground">
									Removes this {subject} and its conversation history from tome.
								</div>
							</div>
							<Button
								onClick={async () => {
									setProfileError(null);
									try {
										await api.deleteAgent(agent.id);
										await queryClient.invalidateQueries({ queryKey: ["bootstrap"] });
										onNavigate(returnToProject ? "/projects" : "/");
									} catch (err) {
										setProfileError(err instanceof Error ? err.message : String(err));
									}
								}}
								size="sm"
								variant="destructive"
							>
								<HugeiconsIcon icon={Delete02Icon} size={14} />
								<span>Delete</span>
							</Button>
						</div>
					)}
				</PageRows>
			</PageSection>
		</PageShell>
	);
}
