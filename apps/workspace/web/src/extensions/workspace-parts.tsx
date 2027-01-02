import {
	Component,
	createContext,
	createElement,
	Suspense,
	useContext,
	type ComponentType,
	type ReactNode,
} from "react";
import type { AgentRequest, ChannelDetail, SubagentRunSummary } from "@tome/shared";
import type { Controls, PromptProps } from "./workspace-context";

type Navigate = { navigate: (path: string) => void };
type PanelProps = {
	channelId: string;
	active: string;
	panels: readonly { id: string; label: string }[];
	show: (id: string) => void;
};
export type WorkspacePlaces = Controls & {
	Sidebar: Navigate;
	Home: Navigate;
	ChatHeader: Navigate & { channelId: string };
	PanelActions: PanelProps;
	PanelHeader: PanelProps;
	AbovePrompt: PromptProps;
	PromptActions: PromptProps;
	PromptFooter: PromptProps;
	Steps: { channelId: string; replyId: string | null; active: boolean };
	DeviceAccess: {
		connected: boolean;
		pairing: boolean;
		pairedDevices: number;
		pendingDevices: number;
		guestAccess: boolean;
	};
	Share: { channelId: string; memberCount: number; onlineCount: number };
	Subagents: {
		channelId: string | null;
		runs: readonly SubagentRunSummary[];
		openThread?: (id: string) => void;
	};
	Queue: {
		channelId: string | null;
		message: NonNullable<ChannelDetail["messageQueue"]>[number] | AgentRequest;
		delivery: "steer" | "followUp";
		status: "queued" | "unanswered";
	};
};
type Place = keyof WorkspacePlaces;
type Part<K extends Place> = {
	slot: K;
	render: ComponentType<WorkspacePlaces[K] & { children?: ReactNode }>;
	order?: number;
	replace?: K extends keyof Controls ? true : never;
};
export type WorkspacePart = { [K in Place]: Part<K> }[Place];

export const controls = {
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
	Message: true,
	ToolCall: true,
	Spinner: true,
	FilePreview: true,
	PhoneNavigation: true,
	TitleBar: true,
} satisfies Record<keyof Controls, true>;
export const places = {
	...controls,
	Sidebar: true,
	Home: true,
	ChatHeader: true,
	PanelActions: true,
	PanelHeader: true,
	AbovePrompt: true,
	PromptActions: true,
	PromptFooter: true,
	Steps: true,
	DeviceAccess: true,
	Share: true,
	Subagents: true,
	Queue: true,
} satisfies Record<Place, true>;

type Mounted = { key: string; part: WorkspacePart; failed: (error: unknown) => void };
export const Additions = createContext<ReadonlyMap<Place, Mounted[]> | null>(null);
export function indexParts(
	sources: { name: string; parts: readonly (WorkspacePart | null)[] }[],
	fail: (part: WorkspacePart, error: unknown) => void,
) {
	const slots = new Map<Place, Mounted[]>();
	for (const { name, parts } of sources) {
		for (const [index, part] of parts.entries()) {
			// Keep the original index when a sibling fails so React never reuses its boundary.
			if (!part) continue;
			const entries = slots.get(part.slot) ?? [];
			entries.push({ key: `${name}.${index}`, part, failed: (error) => fail(part, error) });
			slots.set(part.slot, entries);
		}
	}
	// Equal priorities keep the deterministic module and declaration order.
	for (const entries of slots.values()) entries.sort((a, b) => (a.part.order ?? 0) - (b.part.order ?? 0));
	return slots;
}

class PartBoundary extends Component<{ children: ReactNode; failed: (error: unknown) => void }> {
	override state = { failed: false };
	static getDerivedStateFromError() {
		return { failed: true };
	}
	override componentDidCatch(error: unknown) {
		this.props.failed(error);
	}
	override render() {
		return this.state.failed ? null : this.props.children;
	}
}

function at<K extends Place>(part: WorkspacePart, slot: K): part is WorkspacePart & Part<K> {
	return part.slot === slot;
}

export function WorkspaceOutlet<K extends Place>({
	slot,
	value,
	children,
}: {
	slot: K;
	value: WorkspacePlaces[K];
	children?: ReactNode;
}) {
	const rows = useContext(Additions)?.get(slot);
	const replacement = rows?.find(({ part }) => part.replace);
	function mount({ key, part, failed }: Mounted) {
		if (!at(part, slot)) return null;
		const fallback = part.replace ? children : undefined;
		return (
			<PartBoundary key={key} failed={failed}>
				<Suspense fallback={fallback}>
					{createElement<WorkspacePlaces[K] & { children?: ReactNode }>(part.render, value, fallback)}
				</Suspense>
			</PartBoundary>
		);
	}
	// Keep the main view at a stable position as independent controls come and go.
	return (
		<>
			{replacement ? mount(replacement) : children}
			{rows?.map((row) => !row.part.replace && mount(row))}
		</>
	);
}
