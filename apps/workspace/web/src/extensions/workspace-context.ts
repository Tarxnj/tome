import { WorkspaceOutlet, type WorkspacePart, type WorkspacePlaces } from "./workspace-parts";
import type { CommandPalette } from "../components/command-palette";
import type { SettingsRowProps } from "../components/ui/settings-rows";
import type { ThreadMenuProps } from "../../../plugins/workspace/web/thread-list";
import type { ProfilePickerProps } from "../../../plugins/agents/web/profile-picker";
import type { ModelPickerProps } from "../../../plugins/providers/web/model-picker";
import type { ThinkingLevelMenuProps } from "../../../plugins/providers/web/thinking-level";
import type { CommandMenuProps } from "../../../plugins/chat/web/command-menu";
import type { ProjectPickerProps } from "../../../plugins/projects/web/project-picker";
import type { TomeMenuProps } from "../../../plugins/agents/web/tome-menu";
import type { ThreadSidebarProps } from "../../../plugins/workspace/web/thread-sidebar";
import type { ReplyStatusProps } from "../../../plugins/chat/web/reasoning-summary";
import type { SettingsMenuProps } from "../pages/settings-index";
import type { SettingsSectionProps } from "../pages/settings-page";
import type { StartConversation } from "../../../plugins/home/web/home-page";
import {
	createContext,
	createElement,
	useContext,
	type ComponentProps,
	type ComponentType,
	type ReactNode,
} from "react";
import type { InputHandler } from "./workspace-input";
import type { WorkspaceCommand } from "./workspace-commands";
import type { MessageDefinition, TranslationContribution } from "@tome/kit/messages";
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
export type Controls = {
	ModelPicker: ModelPickerProps;
	ThinkingLevelMenu: ThinkingLevelMenuProps;
	CommandMenu: CommandMenuProps;
	CommandPalette: ComponentProps<typeof CommandPalette>;
	ProjectPicker: ProjectPickerProps;
	ProfilePicker: ProfilePickerProps;
	TomeMenu: TomeMenuProps;
	ThreadSidebar: ThreadSidebarProps;
	ThreadMenu: ThreadMenuProps;
	SettingsRow: SettingsRowProps;
	ReplyStatus: ReplyStatusProps;
	SettingsMenu: SettingsMenuProps;
	SettingsSection: SettingsSectionProps;
	Setting: SettingProps;
	Message: { author: "user" | "assistant"; text: string; streaming: boolean };
	ToolCall: { tool: TranscriptToolCall; steps: TranscriptToolCall[] };
	Spinner: { retrying: boolean };
	FilePreview: { channelId: string; path: string; content: string; truncated: boolean };
	PhoneNavigation: {
		items: readonly { id: string; label: string; active: boolean; onClick: () => void }[];
		close: () => void;
	};
	TitleBar: { channelId: string; title: string; phone: boolean; navigate: (path: string) => void };
};
type ControlSlots = { [K in keyof Controls]?: ComponentType<Controls[K] & Content> };

type Field<Name extends string, Value> = {
	field: Name;
	label: string;
	value: Value;
	saving: boolean;
	onChange: (value: Value) => void;
};
type ChoiceField =
	| "font"
	| "bubbles"
	| "textSize"
	| "readingWidth"
	| "chatActivity"
	| "motion"
	| "sound"
	| "language"
	| "mode"
	| "wallpaper";
type SettingProps =
	| Field<"userName" | "defaultWorkspaceDir", string>
	| Field<"conversationView" | "askFirst", boolean>
	| (Field<"chatBlur" | "chatVisibility", number> & { min: number; max: number; disabled: boolean })
	| (Field<ChoiceField, string> & {
			choices: readonly string[];
	  });

export type PromptProps = {
	draft: string;
	busy: boolean;
	channelId: string | null;
	disabled: boolean;
	replaceDraft: (text: string) => void;
	insertText: (text: string) => void;
	uploading: boolean;
	attachFiles?: (files: FileList | readonly File[]) => Promise<void>;
};

export interface Workspace extends ControlSlots {
	messages?: readonly MessageDefinition[];
	translations?: readonly TranslationContribution[];
	parts?: WorkspacePart[];
	Home: ComponentType<ComponentProps<typeof StartConversation>>;
	Navigation: ComponentType<ComponentProps<typeof Desktop>>;
	Layout: ComponentType<WorkspaceSlots>;
	Transcript: ComponentType<ComponentProps<typeof ChatTranscript>>;
	MessageInput: ComponentType<ComponentProps<typeof MessageInput>>;
	AbovePrompt?: ComponentType<PromptProps>;
	Backdrop?: ComponentType<WorkspaceScene & { surface: "home" | "chat" }>;
	commands?: WorkspaceCommand[];
	inputHandlers?: readonly InputHandler[];
}

export interface WorkspaceInfo {
	workspaceId: string;
	profileId: string;
	projectId: string | null;
	channelId: string | null;
}
export const Location = createContext<WorkspaceInfo | null>(null);
export function useWorkspaceInfo() {
	const value = useContext(Location);
	if (!value) throw new Error("Workspace information is unavailable.");
	return value;
}

export const Selection = createContext<Workspace | null>(null);
export function useWorkspace() {
	const value = useContext(Selection);
	if (!value) throw new Error("Workspace is unavailable.");
	return value;
}

export function WorkspaceView<K extends keyof Controls>({
	slot,
	value,
	children,
}: {
	slot: K;
	value: WorkspacePlaces[K];
	children?: ReactNode;
}) {
	const slots: ControlSlots | null = useContext(Selection);
	const Override = slots?.[slot];
	const view = Override ? createElement<Controls[K] & Content>(Override, { key: slot, ...value, children }) : children;
	return createElement(WorkspaceOutlet<K>, { slot, value }, view);
}
export function workspaceControl<K extends keyof Controls>(slot: K, Standard: ComponentType<Controls[K]>) {
	return function Control(props: WorkspacePlaces[K]) {
		return createElement(WorkspaceView<K>, { slot, value: props }, createElement(Standard, props));
	};
}
export function WorkspaceChoice<T extends string>({
	choices,
	onChange,
	saving = false,
	...rest
}: Content & {
	field: ChoiceField;
	label: string;
	value: string;
	choices: readonly T[];
	onChange: (value: T) => void;
	saving?: boolean;
}) {
	return createElement(WorkspaceSetting, {
		...rest,
		choices,
		saving,
		onChange: (next: string) => {
			const choice = choices.find((option) => option === next);
			if (!saving && choice !== undefined) onChange(choice);
		},
	});
}

export function WorkspaceSetting({ children, ...value }: SettingProps & Content) {
	return createElement(WorkspaceView<"Setting">, { slot: "Setting", value }, children);
}
