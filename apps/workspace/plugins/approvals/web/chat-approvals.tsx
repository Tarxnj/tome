import { useLabels } from "@/lib/language";
import { approvalLabels, TOOL_POLICY_MODES, type ToolPolicyMode } from "@tome/shared";

export function ChatApprovals({
	mode,
	inherited,
	onChange,
}: {
	mode: ToolPolicyMode | null;
	inherited: ToolPolicyMode;
	onChange: (value: ToolPolicyMode | null) => void;
}) {
	const t = useLabels();

	return (
		<div className="space-y-2">
			<select
				aria-label={t("Chat approvals")}
				className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm"
				value={mode ?? ""}
				onChange={(event) => onChange(TOOL_POLICY_MODES.find((value) => value === event.target.value) ?? null)}
			>
				<option value="">
					{inherited === "ask_destructive"
						? t("Use workspace setting")
						: t("{mode} (agent default)", { mode: t(approvalLabels[inherited]) })}
				</option>
				{TOOL_POLICY_MODES.map((value) => (
					<option key={value} value={value}>
						{t(approvalLabels[value])}
					</option>
				))}
			</select>
			<p className="text-sm text-muted-foreground">
				{t("Auto-approve includes connected apps. Saved rules and required confirmations still apply.")}
			</p>
		</div>
	);
}
