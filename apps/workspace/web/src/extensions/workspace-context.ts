import { createContext, useContext, type ComponentProps, type ComponentType, type ReactNode } from "react";
import type { WorkspaceCommand } from "./workspace-commands";
import type { TranscriptToolCall } from "@tome/shared";
import type { Desktop } from "../../../plugins/workspace/web/desktop";
import type { ChatTranscript } from "../../../plugins/chat/web/chat-transcript";
import type { MessageInput } from "../../../plugins/chat/web/message-input";

export interface WorkspaceScene {
	path?: string;
	busy?: boolean;
	replyId?: string;
}

export interface WorkspaceSlots extends WorkspaceScene {
	header: ReactNode;
	transcript: ReactNode;
	messageInput: ReactNode;
	pane: ReactNode;
}

type Content = { children: ReactNode };
export interface Workspace {
	Home: ComponentType<ComponentProps<typeof import("../../../plugins/home/web/home-page").StartConversation>>;
	Navigation: ComponentType<ComponentProps<typeof Desktop>>;
	Layout: ComponentType<WorkspaceSlots>;
	Transcript: ComponentType<ComponentProps<typeof ChatTranscript>>;
	MessageInput: ComponentType<ComponentProps<typeof MessageInput>>;
	ToolCall?: ComponentType<Content & { tool: TranscriptToolCall; steps: TranscriptToolCall[] }>;
	Message?: ComponentType<Content & { author: "user" | "assistant"; text: string; streaming: boolean }>;
	Spinner?: ComponentType<Content>;
	AbovePrompt?: ComponentType<{ draft: string; busy: boolean; channelId: string | null }>;
	Backdrop?: ComponentType<WorkspaceScene & { surface: "home" | "chat" }>;
	commands?: WorkspaceCommand[];
}

export const Selection = createContext<Workspace | null>(null);
export function useWorkspace() {
	const value = useContext(Selection);
	if (!value) throw new Error("Workspace is unavailable.");
	return value;
}
