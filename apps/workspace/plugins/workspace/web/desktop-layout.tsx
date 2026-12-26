import { useSceneActivity } from "../../appearance/web/workspace-backdrop";
import type { WorkspaceSlots } from "@/extensions/workspace-context";
export function DesktopLayout({ header, transcript, messageInput, pane, busy, replyId }: WorkspaceSlots) {
	useSceneActivity(busy, replyId);
	return (
		<div className="flex h-full min-h-0 w-full overflow-clip">
			<div data-chat-column="" className="@container/chat flex min-w-0 flex-1 flex-col">
				{header}
				{transcript}
				{messageInput}
			</div>
			{pane}
		</div>
	);
}
