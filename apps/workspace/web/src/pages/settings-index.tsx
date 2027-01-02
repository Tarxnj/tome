import { workspaceControl } from "@/extensions/workspace-context";
import { useLabels } from "@/lib/language";
import type { Label } from "@/languages/labels";
import { isPairedDevice } from "@/lib/session-token";
import { workLocationLabel } from "@/lib/display-format";
import { useRef, useState } from "react";
import { isCompositionKey, type Agent, type BootstrapData } from "@tome/shared";
import {
	KeyboardIcon,
	Search01Icon,
	Cancel01Icon,
	Archive01Icon,
	DashboardSquare01Icon,
	Folder01Icon,
	Key01Icon,
	PaintBrush01Icon,
	Plug01Icon,
	PuzzleIcon,
	RoboticIcon,
	Settings01Icon,
	Shield01Icon,
	SlidersHorizontalIcon,
	SmartPhone01Icon,
	ToolsIcon,
	SparklesIcon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useWorkspaceScope } from "../../../plugins/agents/web/workspace-scope";
import { modelSelection } from "../../../plugins/providers/model-selection";
import { AgentToolDialog, agentToolSources } from "../../../plugins/tools/web/agent-tool-dialog";
import { type ToolGroupName, toolGroups, toolPermissionLabel } from "../../../plugins/tools/web/tool-permissions";
import { useLayout } from "../../../plugins/workspace/web/layout";
import type { Navigate, SettingsTab } from "../lib/workspace-routes";
import { Fold, SettingsGroup, SettingsRow } from "@/components/ui/settings-rows";

function ToolRows({
	agent,
	data,
	navigate,
	matches,
}: {
	agent: Agent;
	data: BootstrapData;
	navigate: Navigate;
	matches: (text: string) => boolean;
}) {
	const t = useLabels();

	const [category, setCategory] = useState<ToolGroupName>();
	const groups = toolGroups(agentToolSources(data, agent)).sort((a, b) => a.group.localeCompare(b.group));
	const all = matches(`Agent tools all ${t("All tools")} ${t("Agent tools")}`);
	const visible = all
		? groups
		: groups.filter(({ group, tools }) =>
				tools.some((tool) => matches(`tools ${group} ${t(group)} ${tool} ${toolPermissionLabel(tool, t)}`)),
			);
	const rows = visible.map(({ group, icon, tools }) => (
		<SettingsRow
			key={group}
			label={t(group)}
			icon={icon}
			value={`${tools.filter((name) => agent.enabledTools.includes(name)).length} / ${tools.length}`}
			open={() => setCategory(group)}
		/>
	));
	return (
		<>
			{all ? (
				<Fold label={t("Agent tools")} value={groups.length} icon={ToolsIcon}>
					<SettingsRow
						label={t("All tools")}
						icon={RoboticIcon}
						value={agent.name}
						open={() => navigate("/settings/tools")}
					/>
					{rows}
				</Fold>
			) : (
				rows
			)}
			{category && <AgentToolDialog agentId={agent.id} category={category} close={() => setCategory(undefined)} />}
		</>
	);
}

export type SettingsMenuProps = { data: BootstrapData; tab: SettingsTab; navigate: Navigate };
export const SettingsIndex = workspaceControl("SettingsMenu", StandardSettingsMenu);

function StandardSettingsMenu({ data, tab, navigate }: SettingsMenuProps) {
	const t = useLabels();

	const scope = useWorkspaceScope();
	const { disabled } = useLayout();
	const agent = scope.profiles.find((a) => a.id === scope.id);

	const [term, setTerm] = useState("");
	const search = useRef<HTMLInputElement>(null);
	const list = useRef<HTMLDivElement>(null);
	const match = term.trim().toLowerCase();
	const words = match.split(/\s+/);
	const matches = (label: string) => words.every((word) => label.toLowerCase().includes(word));
	const hostLabel = workLocationLabel(t, isPairedDevice());
	const localProject = `Local ${hostLabel}`;
	const allProjects = matches(`Projects folders ${t("Projects")} ${t("Folders")}`);
	const projects = disabled.includes("projects")
		? []
		: scope.projects
				.filter((p) => allProjects || matches(`project ${p.name} ${p.projectMachine || localProject}`))
				.sort((a, b) => a.name.localeCompare(b.name))
				.map((project) => (
					<SettingsRow
						key={project.id}
						label={project.name}
						icon={Folder01Icon}
						value={project.projectMachine || hostLabel}
						open={() => navigate((scope.enabled ? "/agent/" : "/projects/") + encodeURIComponent(project.id))}
					/>
				));
	const model = modelSelection(data.catalogue);
	function link(name: SettingsTab, label: Label, icon: typeof Key01Icon, keywords: string, value?: string | number) {
		if (!matches([label, t(label), keywords, value].join(" "))) return null;
		return (
			<SettingsRow
				destination={name}
				label={t(label)}
				icon={icon}
				active={tab === name}
				{...(value != null && { value })}
				open={() => {
					setTerm("");
					navigate(`/settings/${name}`);
				}}
			/>
		);
	}
	return (
		<nav className="settings-list" aria-label={t("Settings sections")}>
			<div className="settings-find">
				<HugeiconsIcon icon={Search01Icon} size={16} aria-hidden="true" />
				<input
					ref={search}
					type="search"
					aria-label={t("Find a setting")}
					placeholder={t("Find a setting")}
					value={term}
					onChange={(event) => setTerm(event.target.value)}
					onKeyDown={(event) => {
						if (isCompositionKey(event.nativeEvent)) {
							event.stopPropagation();
							return;
						}
						if (event.key === "Escape" && term) {
							event.preventDefault();
							setTerm("");
						} else if (event.key === "Enter") {
							event.preventDefault();
							list.current?.querySelector("button")?.click();
						}
					}}
				/>
				{term && (
					<button
						type="button"
						aria-label={t("Clear search")}
						onClick={() => {
							setTerm("");
							search.current?.focus();
						}}
					>
						<HugeiconsIcon icon={Cancel01Icon} size={15} />
					</button>
				)}
			</div>
			<div ref={list} className="settings-results">
				<SettingsGroup label={t("Personal")}>
					{link(
						"preferences",
						"Preferences",
						Settings01Icon,
						`name profile compact spacing chats ${data.settings.userName}`,
					)}
					{link(
						"appearance",
						"Appearance",
						PaintBrush01Icon,
						`color theme font text wallpaper black nocturne ${t("Interface language")} language`,
					)}
					{link("layout", "Layout", DashboardSquare01Icon, "sidebar navigation panels")}
					{link("shortcuts", "Keyboard shortcuts", KeyboardIcon, "keys")}
					{matches(`getting started welcome tour ${t("Guided session")}`) && (
						<SettingsRow icon={SparklesIcon} label={t("Guided session")} open={() => navigate("/onboarding")} />
					)}
				</SettingsGroup>
				<SettingsGroup label={t("Workspace")}>
					{link(
						"general",
						"Workspace defaults",
						SlidersHorizontalIcon,
						"agent model thinking effort directory folder background host compaction session software update github " +
							(model.model?.label ?? model.modelId ?? ""),
					)}
					{scope.enabled && agent && (
						<>
							{matches(
								`Agent settings instructions profile ${t("Agent settings")} ${t("Instructions")} ${t("Profile")} ${agent.name}`,
							) && (
								<SettingsRow
									label={t("Agent settings")}
									icon={RoboticIcon}
									value={agent.name}
									open={() => navigate(`/agent/${encodeURIComponent(agent.id)}`)}
								/>
							)}
							<ToolRows key={agent.id} agent={agent} data={data} matches={matches} navigate={navigate} />
						</>
					)}
					{projects.length > 0 &&
						(allProjects ? (
							<Fold label={t("Projects")} icon={Folder01Icon} value={projects.length}>
								{projects}
							</Fold>
						) : (
							projects
						))}
					{link(
						"permissions",
						"Permissions",
						Shield01Icon,
						"safety tools ask before acting approvals standing rules",
					)}
					{!disabled.includes("skills") &&
						link("skills", "Skills", SparklesIcon, "commands slash", data.skills.length)}
				</SettingsGroup>
				<SettingsGroup label={t("Connections")}>
					{link(
						"providers",
						"AI Providers",
						Key01Icon,
						"sign in account models api keys connect",
						data.catalogue.connections.filter((c) => c.ready).length || t("Connect"),
					)}
					{!disabled.includes("connections") &&
						link("apps", "Apps", Plug01Icon, "connect mcp a2a peers", data.apps.length + data.a2aPeers.length)}
					{link(
						"devices",
						"Devices",
						SmartPhone01Icon,
						"phone mobile pair qr share sharing guests tailscale tunnel",
					)}
				</SettingsGroup>
				<SettingsGroup label={t("System")}>
					{link("extensions", "Plugins", PuzzleIcon, "extensions remote machines ssh updates install")}
					{!disabled.includes("backups") &&
						link(
							"data",
							"Data & Backup",
							Archive01Icon,
							"keychain credentials storage restore diagnostics local traces",
						)}
				</SettingsGroup>
				<p role="status" className="settings-empty">
					{t("No matching settings")}
				</p>
			</div>
		</nav>
	);
}
