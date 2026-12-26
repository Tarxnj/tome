import { tabStorage } from "../../../web/src/lib/device-preferences";
import { channelIdFromPath } from "../../../web/src/lib/workspace-routes";
import type { BootstrapData } from "@tome/shared";
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { threadActivity } from "../../subagents/web/thread-activity";

export function useProfile(data: BootstrapData | undefined, path: string) {
	const [selected, select] = useState(() => tabStorage.read("tome.profile"));
	const [filter, setProjectFilter] = useState("");
	const activeId = channelIdFromPath(path);
	const chat = data?.channels.find((c) => c.id === activeId);
	const enabled = !data?.disabledApps?.includes("agents");
	const preferred = chat?.profileId ?? selected;
	const id =
		enabled && data?.agents.some((a) => a.id === preferred && a.kind === "profile" && !a.hidden)
			? preferred
			: data?.defaultAgentId;
	useEffect(() => {
		if (!id) return;
		tabStorage.write("tome.profile", id);
		if (chat) select(id);
	}, [chat, id]);
	return useMemo(() => {
		if (!data || !id) return;
		const profiles = data.agents.filter((a) => a.kind === "profile" && !a.hidden);
		const chats = data.channels.filter((c) => c.profileId === id);
		const used = new Set(chats.map((c) => c.projectId));
		const projects = data.agents.filter(
			(a) =>
				a.kind === "project" && !a.hidden && ((a.ownerProfileId ?? data.defaultAgentId) === id || used.has(a.id)),
		);
		return {
			id,
			profiles,
			projects,
			filteredProject:
				data.isolateWorkspaces || data.disabledApps?.includes("projects")
					? undefined
					: projects.find((project) => project.id === filter),
			setProjectFilter,
			chats,
			select,
			tree: threadActivity(chats, activeId ?? ""),
			enabled,
			isolateWorkspaces: data.isolateWorkspaces,
		};
	}, [data, id, activeId, enabled, filter]);
}

type Selection = NonNullable<ReturnType<typeof useProfile>>;
const Scope = createContext<Selection | null>(null);
export function WorkspaceScope({ children, value }: { value: Selection; children: ReactNode }) {
	return <Scope.Provider value={value}>{children}</Scope.Provider>;
}

export function useWorkspaceScope() {
	const value = useContext(Scope);
	if (!value) throw new Error("Missing workspace scope");
	return value;
}
