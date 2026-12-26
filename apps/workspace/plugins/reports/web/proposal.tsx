import { useState } from "react";
import { Button } from "@/components/ui/primitives";
import { isPairedDevice } from "@/lib/session-token";
import { useLayout } from "../../workspace/web/layout";
import { useWorkspaceScope } from "../../agents/web/workspace-scope";
import { ReportEditor } from "./report-editor";
import { useReportLabels } from "./messages";

export default function ReportProposal({ content }: { content: string }) {
	const t = useReportLabels();
	const { disabled } = useLayout();
	const { id } = useWorkspaceScope();
	const [state, setState] = useState<"ready" | "open" | "saved">("ready");
	if (disabled.includes("saved-reports") || isPairedDevice()) return null;
	const code = /^ {0,3}```tome-report[ \t]*\r?\n([\s\S]{1,16384}?)\r?\n {0,3}```[ \t]*\r?$/m
		.exec(content)?.[1]
		?.trim();
	if (!code) return null;
	return state === "saved" ? (
		<p role="status" className="text-xs text-muted-foreground">
			{t("saved")}
		</p>
	) : (
		<>
			<Button size="sm" variant="outline" onClick={() => setState("open")}>
				{t("review")}
			</Button>
			{state === "open" && (
				<ReportEditor
					proposal={code}
					profileId={id}
					close={() => setState("ready")}
					saved={() => setState("saved")}
				/>
			)}
		</>
	);
}
