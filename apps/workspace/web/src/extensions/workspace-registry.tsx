import { defineMessages, MessageRegistry } from "@tome/kit/messages";
import { useLanguage, useMessage, useMessages } from "@/lib/language";
import { WorkspaceOutlet, places, controls } from "./workspace-parts";
import { WorkspaceLayers } from "./workspace-layers";
import { ControlDefinitionError, trackControls } from "./workspace-feedback";
import { assignWorkspace, unlinkProjectViews } from "../../../plugins/workspace/web/project-view";
import { indexWorkspaces, installedName, moduleName, installedPrefix, layoutPrefix as prefix } from "./workspace-files";
import { useQuery, queryOptions } from "@tanstack/react-query";
import { readPreference } from "@/lib/device-preferences";
import { isInputHandlerList } from "./workspace-input";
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
	defineMessages,
	useLanguage,
	useMessage,
	useMessages,
	useDeviceTheme,
	useWorkspaceInfo,
	WorkspaceOutlet,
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
	...controls,
	AbovePrompt: true,
	Backdrop: true,
} satisfies Record<
	Exclude<
		keyof Workspace,
		keyof typeof standard | "commands" | "inputHandlers" | "parts" | "messages" | "translations"
	>,
	true
>;

function isWorkspaceExtension(value: unknown): value is WorkspaceExtension {
	if (!value || typeof value !== "object" || !Object.keys(value).length) return false;
	return Object.entries(value).every(([key, component]) => {
		if (key === "messages") {
			if (!Array.isArray(component)) return false;
			try {
				const registry = new MessageRegistry();
				for (const definition of component) registry.register(definition);
				return true;
			} catch {
				return false;
			}
		}
		if (key === "translations")
			return (
				Array.isArray(component) &&
				component.every(
					(item) =>
						item &&
						typeof item.namespace === "string" &&
						typeof item.language === "string" &&
						item.messages &&
						typeof item.messages === "object" &&
						!Array.isArray(item.messages) &&
						(item.override === undefined || typeof item.override === "boolean"),
				)
			);
		if (key === "inputHandlers") return isInputHandlerList(component);
		if (key === "commands") return isWorkspaceCommandList(component);
		if (key === "parts")
			return (
				Array.isArray(component) &&
				component.length > 0 &&
				Array.from(component).every(
					(part) =>
						part &&
						typeof part.slot === "string" &&
						Object.hasOwn(places, part.slot) &&
						(part.replace === undefined || (part.replace === true && Object.hasOwn(controls, part.slot))) &&
						isComponent(part.render) &&
						(part.order === undefined || Number.isFinite(part.order)),
				)
			);
		return (Object.hasOwn(standard, key) || Object.hasOwn(optionalViews, key)) && isComponent(component);
	});
}

async function loadModule(source: string | null, signal?: AbortSignal, hostName?: string): Promise<WorkspaceExtension> {
	if (!source) throw new Error("Workspace unavailable.");
	const url = URL.createObjectURL(new Blob([source], { type: "text/javascript" }));
	if (hostName && signal) trackControls(url, hostName, signal);
	const revoke = () => URL.revokeObjectURL(url);
	signal?.addEventListener("abort", revoke, { once: true });
	try {
		const module: { default?: unknown; apiVersion?: unknown } = await import(/* @vite-ignore */ url);
		signal?.throwIfAborted();
		if (module.apiVersion !== undefined && module.apiVersion !== workspaceApi.version)
			throw new ControlDefinitionError("Unsupported workspace API version.");
		if (typeof module.default !== "function")
			throw new ControlDefinitionError("Export a default function from the workspace module.");
		const parts: unknown = module.default({ ...workspaceApi, ui: { ...workspaceApi.ui } });
		if (!isWorkspaceExtension(parts))
			throw new ControlDefinitionError("Expected valid workspace controls, messages, input handlers or commands.");
		return parts;
	} finally {
		signal?.removeEventListener("abort", revoke);
		revoke();
	}
}

// Suspense retries must reuse the same promise and component identities.
const modules = new Map<string, Promise<Workspace>>();
async function loadWorkspace(id: string): Promise<Workspace> {
	const load = bundledWorkspaces.get(id);
	const extension = load ? (await load()).default : await loadModule(localStorage.getItem(prefix + installedName(id)));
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

export function ChatWorkspace({ children, info, manager }: PageProps & { info: WorkspaceInfo; manager: boolean }) {
	const base = info.workspaceId ? React.use(resolveWorkspace(info.workspaceId)) : standard;
	return (
		<Location.Provider value={info}>
			<WorkspaceLayers base={base} info={info} manager={manager} load={loadModule}>
				{children}
			</WorkspaceLayers>
		</Location.Provider>
	);
}

export function WorkspaceNavigation(props: React.ComponentProps<typeof Desktop>) {
	const { Navigation } = React.useContext(Selection) ?? standard;
	return <Navigation {...props} />;
}
