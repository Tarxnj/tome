import type { Agent } from "@tome/shared";
import { Add01Icon, Delete02Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";
import { Badge, Button, Input, Modal, PageRows, PageSection } from "@/components/ui/primitives";
import { api } from "@/lib/workspace-api";

export function PermissionRules({ agents }: { agents: Agent[] }) {
	const queryClient = useQueryClient();
	const formId = useId();
	const [ruleModal, setRuleModal] = useState(false);
	const [agentId, setAgentId] = useState("*");
	const [toolName, setToolName] = useState("bash");
	const [scopePattern, setScopePattern] = useState("*");
	const [decision, setDecision] = useState<"allow" | "deny" | "ask">("allow");

	const rulesQuery = useQuery({
		queryKey: ["approval-rules"],
		queryFn: () => api.listApprovalRules(),
	});

	const rules = rulesQuery.data ?? [];

	const createRule = async () => {
		if (!toolName.trim()) return;
		await api.createApprovalRule({
			agentId,
			toolName: toolName.trim(),
			scopePattern: scopePattern.trim() || "*",
			decision,
		});
		setRuleModal(false);
		void queryClient.invalidateQueries({ queryKey: ["approval-rules"] });
	};

	return (
		<PageSection
			action={
				<Button onClick={() => setRuleModal(true)} variant="outline">
					<HugeiconsIcon icon={Add01Icon} size={14} />
					<span>Add rule</span>
				</Button>
			}
			description="Standing rules apply automatically before an agent pauses to ask."
			title={`Standing rules (${rules.length})`}
		>
			{rules.length === 0 ? (
				<p className="text-xs text-muted-foreground">
					No standing rules yet. Choose "Always allow" on an approval card or add a rule above.
				</p>
			) : (
				<PageRows>
					{rules.map((rule) => (
						<div className="flex items-center justify-between gap-4 px-4 py-3" key={rule.id}>
							<div className="min-w-0 space-y-0.5 [overflow-wrap:anywhere]">
								<div className="flex flex-wrap items-center gap-2">
									<Badge
										variant={
											rule.decision === "allow"
												? "success"
												: rule.decision === "deny"
													? "destructive"
													: "warning"
										}
									>
										{rule.decision}
									</Badge>
									<span className="font-mono text-xs font-medium text-foreground">{rule.toolName}</span>
									{rule.legacyMcp && (
										<span className="text-xs text-muted-foreground">
											Applies to all tools that shared this name before the update.
										</span>
									)}
									<span className="font-mono text-xs text-muted-foreground">
										{rule.scopeMatch === "exact" ? "Exact scope" : "Scope pattern"} · {rule.scopePattern}
									</span>
								</div>
								<div className="text-xs text-muted-foreground">
									Agent:{" "}
									{rule.agentName ?? (rule.agentId === "*" ? "All profiles and projects" : rule.agentId)}
								</div>
							</div>
							<Button
								aria-label="Delete rule"
								onClick={async () => {
									await api.deleteApprovalRule(rule.id);
									void queryClient.invalidateQueries({ queryKey: ["approval-rules"] });
								}}
								size="icon-sm"
								variant="ghost"
							>
								<HugeiconsIcon icon={Delete02Icon} size={14} />
							</Button>
						</div>
					))}
				</PageRows>
			)}
			<Modal onOpenChange={setRuleModal} open={ruleModal} title="Add standing approval rule">
				<form
					className="space-y-4"
					onSubmit={(e) => {
						e.preventDefault();
						void createRule();
					}}
				>
					<div className="space-y-1.5">
						<label className="text-xs font-medium text-foreground" htmlFor={`${formId}-applies-to-agent`}>
							Applies to agent
						</label>
						<select
							id={`${formId}-applies-to-agent`}
							className="h-9 w-full rounded-md border border-input bg-card px-3 text-sm text-foreground outline-none"
							onChange={(e) => setAgentId(e.target.value)}
							value={agentId}
						>
							<option value="*">All profiles and projects</option>
							{agents.map((b) => (
								<option key={b.id} value={b.id}>
									{b.name}
								</option>
							))}
						</select>
					</div>
					<div className="space-y-1.5">
						<label className="text-xs font-medium text-foreground" htmlFor={`${formId}-tool-name`}>
							Tool name
						</label>
						<Input
							id={`${formId}-tool-name`}
							onChange={(e) => setToolName(e.target.value)}
							placeholder="bash, write, edit, web_fetch, or *"
							value={toolName}
						/>
					</div>
					<div className="space-y-1.5">
						<label className="text-xs font-medium text-foreground" htmlFor={`${formId}-scope-pattern`}>
							Scope pattern
						</label>
						<Input
							id={`${formId}-scope-pattern`}
							onChange={(e) => setScopePattern(e.target.value)}
							placeholder="* or command/domain prefix (e.g. git, example.com)"
							value={scopePattern}
						/>
					</div>
					<div className="space-y-1.5">
						<label className="text-xs font-medium text-foreground" htmlFor={`${formId}-decision`}>
							Decision
						</label>
						<select
							id={`${formId}-decision`}
							className="h-9 w-full rounded-md border border-input bg-card px-3 text-sm text-foreground outline-none"
							onChange={(e) => setDecision(e.target.value as "allow" | "deny" | "ask")}
							value={decision}
						>
							<option value="allow">Allow automatically</option>
							<option value="ask">Always ask</option>
							<option value="deny">Always deny</option>
						</select>
					</div>
					<div className="flex justify-end gap-2">
						<Button onClick={() => setRuleModal(false)} variant="outline">
							Cancel
						</Button>
						<Button type="submit">Save rule</Button>
					</div>
				</form>
			</Modal>
		</PageSection>
	);
}
