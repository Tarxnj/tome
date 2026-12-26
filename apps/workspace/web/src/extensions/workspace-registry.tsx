import { assignWorkspace, unlinkProjectViews } from "../../../plugins/workspace/web/project-view";
import { indexWorkspaces, installedName, moduleName, installedPrefix } from "./workspace-files";
import { useQuery, queryOptions } from "@tanstack/react-query";
import { readPreference } from "@/lib/device-preferences";
import { isWorkspaceCommandList } from "./workspace-commands";
import { Badge, Button, Input, Textarea, Switch, Modal, PageCard } from "../components/ui/primitives";
import { StartConversation } from "../../../plugins/home/web/home-page";
import { Desktop } from "../../../plugins/workspace/web/desktop";
import * as React from "react";
import { Location, Selection, useWorkspaceInfo, type Workspace, type WorkspaceInfo } from "./workspace-context";
import { DesktopLayout } from "../../../plugins/workspace/web/desktop-layout";
import { useDeviceTheme } from "../../../plugins/appearance/web/theme";

import { MessageInput } from "../../../plugins/chat/web/message-input";

export type WorkspaceExtension = Partial<Workspace>;

export const chatViews = queryOptions({
	queryKey: ["chat-views"],
	queryFn: async () => {
		const [{ ChannelPage }, { ChatTranscript }] = await Promise.all([
			import("../../../plugins/chat/web/channel-page"),
			import("../../../plugins/chat/web/chat-transcript"),
		]);
		return { ChannelPage, ChatTranscript };
	},
	staleTime: "static",
	throwOnError: true,
});
function ChatTranscript(props: React.ComponentProps<Workspace["Transcript"]>) {
	const { data } = useQuery(chatViews);
	return data ? <data.ChatTranscript {...props} /> : null;
}
const standard = {
	Home: StartConversation,
	Navigation: Desktop,
	Layout: DesktopLayout,
	Transcript: ChatTranscript,
	MessageInput,
};
type PageProps = { children: React.ReactNode };
const files = import.meta.glob<{ default: WorkspaceExtension }>("./workspaces/*.tsx");
export const bundledWorkspaces = indexWorkspaces(files);
const key = "tome.workspace";
const prefix = `${key}.module.`;
export function installedWorkspaces() {
	try {
		return Object.keys(localStorage)
			.filter((k) => k.startsWith(prefix) && moduleName.test(k.slice(prefix.length)))
			.sort()
			.map((k) => installedPrefix + k.slice(prefix.length));
	} catch {
		return [];
	}
}
export function currentWorkspace(override?: string) {
	const id = override ?? readPreference(key);
	return id && (bundledWorkspaces.has(id) || installedWorkspaces().includes(id)) ? id : "";
}
export function resetWorkspace() {
	localStorage.removeItem(key);
}
export function selectWorkspace(id: string) {
	if (id) localStorage.setItem(key, id);
	else resetWorkspace();
}
export type WorkspaceTarget = "device" | "unchanged" | { projectId: string };
export function installWorkspace(name: string, source: string, target: WorkspaceTarget) {
	if (!moduleName.test(name)) throw new Error("Invalid workspace name.");
	const id = installedPrefix + name;
	const file = prefix + name;
	const previous = localStorage.getItem(file);
	localStorage.setItem(file, source);
	try {
		if (target === "device") selectWorkspace(id);
		else if (target !== "unchanged") assignWorkspace(target.projectId, id);
	} catch (error) {
		if (previous === null) localStorage.removeItem(file);
		else localStorage.setItem(file, previous);
		throw error;
	}
	modules.delete(id);
	return id;
}
export function removeWorkspace(id: string) {
	const name = installedName(id);
	if (!name) return;
	unlinkProjectViews("workspace", id);
	if (currentWorkspace() === id) resetWorkspace();
	localStorage.removeItem(prefix + name);
	modules.delete(id);
}

const workspaceApi = {
	version: 1 as const,
	useDeviceTheme,
	useWorkspaceInfo,
	React,
	...standard,
	ui: { Badge, Button, Input, Textarea, Switch, Modal, PageCard },
};

function isComponent(value: unknown) {
	if (typeof value === "function") return true;
	if (!value || typeof value !== "object" || !("$$typeof" in value)) return false;
	return (
		value.$$typeof === Symbol.for("react.memo") ||
		value.$$typeof === Symbol.for("react.forward_ref") ||
		value.$$typeof === Symbol.for("react.lazy")
	);
}

const optionalViews = {
	ModelPicker: true,
	ThinkingLevelMenu: true,
	CommandMenu: true,
	CommandPalette: true,
	ProjectPicker: true,
	ProfilePicker: true,
	TomeMenu: true,
	ThreadSidebar: true,
	ThreadMenu: true,
	SettingsRow: true,
	ReplyStatus: true,
	SettingsMenu: true,
	SettingsSection: true,
	Setting: true,
	ToolCall: true,
	Message: true,
	Spinner: true,
	AbovePrompt: true,
	Backdrop: true,
} satisfies Record<Exclude<keyof Workspace, keyof typeof standard | "commands">, true>;

function isWorkspaceExtension(value: unknown): value is WorkspaceExtension {
	if (!value || typeof value !== "object" || !Object.keys(value).length) return false;
	return Object.entries(value).every(([key, component]) =>
		key === "commands"
			? isWorkspaceCommandList(component)
			: (Object.hasOwn(standard, key) || Object.hasOwn(optionalViews, key)) && isComponent(component),
	);
}

async function loadInstalled(id: string): Promise<WorkspaceExtension> {
	const source = localStorage.getItem(prefix + installedName(id));
	if (!source) throw new Error("Workspace unavailable.");
	const url = URL.createObjectURL(new Blob([source], { type: "text/javascript" }));
	try {
		const module: { default?: unknown; apiVersion?: unknown } = await import(/* @vite-ignore */ url);
		if (module.apiVersion !== undefined && module.apiVersion !== workspaceApi.version)
			throw new Error("Unsupported workspace API version.");
		if (typeof module.default !== "function") throw new Error("Export a default function from the workspace module.");
		const parts: unknown = module.default({ ...workspaceApi, ui: { ...workspaceApi.ui } });
		if (!isWorkspaceExtension(parts))
			throw new Error("Expected supported workspace components or valid named commands.");
		return parts;
	} finally {
		URL.revokeObjectURL(url);
	}
}

// Suspense retries must reuse the same promise and component identities.
const modules = new Map<string, Promise<Workspace>>();
async function loadWorkspace(id: string): Promise<Workspace> {
	const load = bundledWorkspaces.get(id);
	const extension = load ? (await load()).default : await loadInstalled(id);
	return { ...standard, ...extension };
}
function resolveWorkspace(id: string) {
	let pending = modules.get(id);
	if (!pending) {
		pending = loadWorkspace(id);
		modules.set(id, pending);
	}
	return pending;
}

export function ChatWorkspace({ children, info }: PageProps & { info: WorkspaceInfo }) {
	const value = info.workspaceId ? React.use(resolveWorkspace(info.workspaceId)) : standard;
	return (
		<Location.Provider value={info}>
			<Selection.Provider value={value}>{children}</Selection.Provider>
		</Location.Provider>
	);
}

export function WorkspaceNavigation(props: React.ComponentProps<typeof Desktop>) {
	const { Navigation } = React.useContext(Selection) ?? standard;
	return <Navigation {...props} />;
}
