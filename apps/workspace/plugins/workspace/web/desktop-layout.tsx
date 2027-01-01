import { stackedPanels } from "./panel-placement";
import { useLayout } from "./layout";
import { useSceneActivity } from "../../appearance/web/workspace-backdrop";
import type { WorkspaceSlots } from "@/extensions/workspace-context";
export function DesktopLayout({ header, transcript, messageInput, pane, busy, replyId }: WorkspaceSlots) {
	useSceneActivity(busy, replyId);
	const stacked = stackedPanels(useLayout().current.panelSide);
	return (
		<div className={`flex h-full min-h-0 w-full overflow-clip${stacked ? " md:flex-col" : ""}`}>
			<div data-chat-column="" className="@container/chat flex min-w-0 min-h-0 flex-1 flex-col">
				{header}
				{transcript}
				{messageInput}
			</div>
			{pane}
		</div>
	);
}
