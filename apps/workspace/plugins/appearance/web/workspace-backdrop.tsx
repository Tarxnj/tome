import { createContext, useContext, useLayoutEffect, useState, type ReactNode } from "react";
import { useWorkspace, type WorkspaceScene } from "@/extensions/workspace-context";
import { Nocturne } from "./nocturne";
import { useTheme } from "./theme";

const Activity = createContext<(next: WorkspaceScene) => void>(() => {});
export function useSceneActivity(busy?: boolean, replyId?: string) {
	const set = useContext(Activity);
	useLayoutEffect(() => {
		set({ ...(busy !== undefined && { busy }), ...(replyId !== undefined && { replyId }) });
		return () => set({});
	}, [set, busy, replyId]);
}

export function WorkspaceSurface({ path, children }: { path: string; children: ReactNode }) {
	const [activity, set] = useState<WorkspaceScene>({});
	const home = path === "/";
	return (
		<Activity.Provider value={set}>
			<div className="workspace-surface conversation-wallpaper" data-page={home ? "home" : path.split("/")[1]}>
				<WorkspaceBackdrop surface={home ? "home" : "chat"} path={path} {...activity} />
				{children}
			</div>
		</Activity.Provider>
	);
}

export function WorkspaceBackdrop(props: WorkspaceScene & { surface: "home" | "chat"; sample?: boolean }) {
	const { Backdrop } = useWorkspace();
	const theme = useTheme();
	const wallpaper = theme.preview?.wallpaper ?? theme.wallpaper;
	const visibility = theme.preview?.chatVisibility ?? theme.chatVisibility;
	const blur = theme.preview?.chatBlur ?? theme.chatBlur;
	const chat = props.surface === "chat";
	if (chat && !visibility) return null;
	const content =
		!props.sample && Backdrop ? (
			<Backdrop {...props} />
		) : wallpaper === "Nocturne" ? (
			<Nocturne motion={props.sample ? "Still" : (theme.preview?.motion ?? theme.motion)} />
		) : null;

	if (!content && wallpaper === "Plain") return null;
	return (
		<div
			aria-hidden="true"
			inert
			className="chat-scene"
			style={chat ? { opacity: (visibility / 100) * 0.4, filter: blur ? `blur(${blur}px)` : undefined } : undefined}
		>
			{content}
		</div>
	);
}
