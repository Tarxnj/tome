import { useQuery, queryOptions } from "@tanstack/react-query";
import { readPreference } from "@/lib/device-preferences";
import { isWorkspaceCommandList } from "./workspace-commands";
import { Badge, Button, Input, Textarea, Switch, Modal, PageCard } from "../components/ui/primitives";
import { StartConversation } from "../../../plugins/home/web/home-page";
import { Desktop } from "../../../plugins/workspace/web/desktop";
import * as React from "react";
import { Selection, type Workspace } from "./workspace-context";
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
export const bundledWorkspaces = new Map(
	Object.entries(files).map(([path, load]) => [path.slice("./workspaces/".length, -4), load] as const),
);
const key = "tome.workspace";
const prefix = `${key}.module.`;
const installed = "local:";
export const moduleName = /^[a-z][a-z0-9-]{0,47}$/;
export function installedName(id: string) {
	const name = id.slice(installed.length);
	return id.startsWith(installed) && moduleName.test(name) ? name : "";
}

export function installedWorkspaces() {
	try {
		return Object.keys(localStorage)
			.filter((k) => k.startsWith(prefix) && moduleName.test(k.slice(prefix.length)))
			.sort()
			.map((k) => installed + k.slice(prefix.length));
	} catch {
		return [];
	}
}
export function currentWorkspace() {
	const id = readPreference(key);
	return id && (bundledWorkspaces.has(id) || installedWorkspaces().includes(id)) ? id : "";
}
export function resetWorkspace() {
	localStorage.removeItem(key);
}
export function selectWorkspace(id: string) {
	if (id) localStorage.setItem(key, id);
	else resetWorkspace();
}
export function installWorkspace(name: string, source: string) {
	if (!moduleName.test(name)) throw new Error("Invalid workspace name.");
	const id = installed + name;
	localStorage.setItem(prefix + name, source);
	providers.delete(id);
	selectWorkspace(id);
	return id;
}
export function removeWorkspace(id: string) {
	const name = installedName(id);
	if (!name) return;
	if (currentWorkspace() === id) resetWorkspace();
	localStorage.removeItem(prefix + name);
	providers.delete(id);
}

const workspaceApi = {
	version: 1 as const,
	useDeviceTheme,
	React,
	...standard,
	ui: { Badge, Button, Input, Textarea, Switch, Modal, PageCard },
};
type WorkspaceFactory = (api: typeof workspaceApi) => WorkspaceExtension;
async function loadInstalled(id: string): Promise<WorkspaceExtension> {
	const source = localStorage.getItem(prefix + installedName(id));
	if (!source) throw new Error("Workspace unavailable.");
	const url = URL.createObjectURL(new Blob([source], { type: "text/javascript" }));
	try {
		const module: { default: WorkspaceFactory; apiVersion?: unknown } = await import(/* @vite-ignore */ url);
		if (module.apiVersion !== undefined && module.apiVersion !== workspaceApi.version)
			throw new Error("Unsupported workspace API version.");
		const parts = module.default({ ...workspaceApi, ui: { ...workspaceApi.ui } });
		if (
			!parts ||
			!Object.keys(parts).length ||
			Object.entries(parts).some(([key, component]) =>
				key === "commands"
					? !isWorkspaceCommandList(component)
					: (!Object.hasOwn(standard, key) &&
							!["ToolCall", "Message", "Spinner", "AbovePrompt", "Backdrop"].includes(key)) ||
						typeof component !== "function",
			)
		)
			throw new Error("Expected supported workspace components or valid named commands.");
		return parts;
	} finally {
		URL.revokeObjectURL(url);
	}
}

// Suspense retries an initial render from scratch. Keep the same lazy component across retries.
const providers = new Map<string, ReturnType<typeof createProvider>>();
function selectedProvider() {
	const id = currentWorkspace();
	if (!id) return null;
	let provider = providers.get(id);
	if (!provider) {
		provider = createProvider(id);
		providers.set(id, provider);
	}
	return provider;
}
function createProvider(id: string) {
	const load = bundledWorkspaces.get(id);
	return React.lazy(async () => {
		const extension = load ? (await load()).default : await loadInstalled(id);
		const value = { ...standard, ...extension };
		return {
			default: ({ children }: PageProps) => <Selection.Provider value={value}>{children}</Selection.Provider>,
		};
	});
}

export function ChatWorkspace({ children }: PageProps) {
	const [Provider] = React.useState(selectedProvider);
	return Provider ? (
		<Provider>{children}</Provider>
	) : (
		<Selection.Provider value={standard}>{children}</Selection.Provider>
	);
}
