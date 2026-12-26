import { invalidBashScope } from "../command-scope";
import { useLabels } from "@/lib/language";
import type { Agent, ApprovalRule } from "@tome/shared";
import { Add01Icon, Delete02Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";
import { Badge, Button, Input, Modal, PageRows, PageSection } from "@/components/ui/primitives";
import { api } from "@/lib/workspace-api";

export function PermissionRules({ agents }: { agents: Agent[] }) {
	const t = useLabels();

	const queryClient = useQueryClient();
	const [ruleModal, setRuleModal] = useState(false);
	const refresh = () => queryClient.invalidateQueries({ queryKey: ["approval-rules"] });
	const remove = useMutation({ mutationFn: api.deleteApprovalRule, onSuccess: refresh });
	const rulesQuery = useQuery({
		queryKey: ["approval-rules"],
		queryFn: api.listApprovalRules,
		retry: false,
	});

	const rules = rulesQuery.data ?? [];

	return (
		<PageSection
			action={
				<Button
					disabled={!rulesQuery.isSuccess || remove.isPending}
					onClick={() => {
						remove.reset();
						setRuleModal(true);
					}}
					variant="outline"
				>
					<HugeiconsIcon icon={Add01Icon} size={14} />
					<span>{t("Add rule")}</span>
				</Button>
			}
			description={t("Standing rules apply automatically before an agent pauses to ask.")}
			title={rulesQuery.isSuccess ? t("Standing rules ({count})", { count: rules.length }) : t("Standing rules")}
		>
			{remove.isError && (
				<p role="alert" className="text-sm text-destructive">
					{remove.error.message}
				</p>
			)}
			{rulesQuery.isPending ? (
				<p role="status">{t("Loading standing rules…")}</p>
			) : rulesQuery.isError ? (
				<div className="flex flex-wrap items-center gap-2 text-sm" role="alert">
					{t("Could not load standing rules.")}
					<Button variant="outline" size="sm" onClick={() => void rulesQuery.refetch()}>
						{t("Retry loading rules")}
					</Button>
				</div>
			) : rules.length === 0 ? (
				<p className="text-xs text-muted-foreground">
					{t('No standing rules yet. Choose "Always allow" on an approval card or add a rule above.')}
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
											{t("Applies to all tools that shared this name before the update.")}
										</span>
									)}
									<span className="font-mono text-xs text-muted-foreground">
										{rule.scopeMatch === "exact" ? t("Exact scope") : t("Scope pattern")} ·{" "}
										{rule.scopePattern}
									</span>
									{rule.scopeMatch === "pattern" && invalidBashScope(rule.toolName, rule.scopePattern) && (
										<span className="text-xs text-destructive">
											{t("This rule can’t match a Bash command.")}
										</span>
									)}
								</div>
								<div className="text-xs text-muted-foreground">
									{t("Agent:")}{" "}
									{rule.agentName ?? (rule.agentId === "*" ? t("All profiles and projects") : rule.agentId)}
								</div>
							</div>
							<Button
								aria-label={t("Delete rule")}
								disabled={remove.isPending}
								onClick={() => remove.mutate(rule.id)}
								size="icon-sm"
								variant="ghost"
							>
								<HugeiconsIcon icon={Delete02Icon} size={14} />
							</Button>
						</div>
					))}
				</PageRows>
			)}
			{ruleModal && <NewRule agents={agents} close={() => setRuleModal(false)} refresh={refresh} />}
		</PageSection>
	);
}

function NewRule({ agents, close, refresh }: { agents: Agent[]; close: () => void; refresh: () => Promise<void> }) {
	const t = useLabels();

	const formId = useId();

	const [agentId, setAgentId] = useState("*");
	const [toolName, setToolName] = useState("bash");
	const [scopePattern, setScopePattern] = useState("*");
	const [decision, setDecision] = useState<ApprovalRule["decision"]>("ask");

	const save = useMutation({
		mutationFn: api.createApprovalRule,
		onSuccess: async () => {
			await refresh();
			close();
		},
	});
	const tool = toolName.trim();
	const pattern = scopePattern.trim();
	const invalidScope = invalidBashScope(tool, pattern);
	const valid = tool && pattern && !invalidScope && (agentId === "*" || agents.some((a) => a.id === agentId));
	return (
		<Modal
			onOpenChange={(open) => {
				if (!open && !save.isPending) close();
			}}
			open
			title={t("Add standing approval rule")}
		>
			<form
				onSubmit={(e) => {
					e.preventDefault();
					if (valid && !save.isPending) save.mutate({ agentId, toolName: tool, scopePattern: pattern, decision });
				}}
			>
				<fieldset className="min-w-0 space-y-4" disabled={save.isPending}>
					<div className="space-y-1.5">
						<label className="text-xs font-medium text-foreground" htmlFor={`${formId}-applies-to-agent`}>
							{t("Applies to agent")}
						</label>
						<select
							id={`${formId}-applies-to-agent`}
							className="h-9 w-full rounded-md border border-input bg-card px-3 text-sm text-foreground outline-none"
							onChange={(e) => setAgentId(e.target.value)}
							value={agentId}
						>
							<option value="*">{t("All profiles and projects")}</option>
							{agents.map((b) => (
								<option key={b.id} value={b.id}>
									{b.name}
								</option>
							))}
						</select>
					</div>
					<div className="space-y-1.5">
						<label className="text-xs font-medium text-foreground" htmlFor={`${formId}-tool-name`}>
							{t("Tool name")}
						</label>
						<Input
							id={`${formId}-tool-name`}
							onChange={(e) => setToolName(e.target.value)}
							placeholder={t("bash, write, edit, web_fetch, or *")}
							value={toolName}
						/>
					</div>
					<div className="space-y-1.5">
						<label className="text-xs font-medium text-foreground" htmlFor={`${formId}-scope-pattern`}>
							{t("Scope pattern")}
						</label>
						<Input
							id={`${formId}-scope-pattern`}
							onChange={(e) => setScopePattern(e.target.value)}
							aria-invalid={invalidScope}
							aria-describedby={tool === "bash" ? `${formId}-scope-hint` : undefined}
							placeholder={t("Exact scope or prefix*")}
							value={scopePattern}
						/>
						{tool === "bash" && (
							<p
								id={`${formId}-scope-hint`}
								role={invalidScope ? "alert" : undefined}
								className={invalidScope ? "text-xs text-destructive" : "text-xs text-muted-foreground"}
							>
								{invalidScope
									? t(
											"This pattern can’t match. Use a saved exact scope or a lowercase program name like echo.",
										)
									: t("A name like echo covers many commands. Git uses a separate scope for each command.")}
							</p>
						)}
					</div>
					<div className="space-y-1.5">
						<label className="text-xs font-medium text-foreground" htmlFor={`${formId}-decision`}>
							{t("Decision")}
						</label>
						<select
							id={`${formId}-decision`}
							className="h-9 w-full rounded-md border border-input bg-card px-3 text-sm text-foreground outline-none"
							onChange={(e) => {
								const { value } = e.currentTarget;
								if (value === "allow" || value === "deny" || value === "ask") setDecision(value);
							}}
							value={decision}
						>
							<option value="allow">{t("Allow automatically")}</option>
							<option value="ask">{t("Always ask")}</option>
							<option value="deny">{t("Always deny")}</option>
						</select>
					</div>
					<div className="flex justify-end gap-2">
						<Button type="button" onClick={close} variant="outline">
							{t("Cancel")}
						</Button>
						<Button disabled={!valid} type="submit">
							{save.isPending ? t("Saving…") : t("Save rule")}
						</Button>
					</div>
				</fieldset>
				{save.isError && (
					<p role="alert" className="text-sm text-destructive">
						{save.error.message}
					</p>
				)}
			</form>
		</Modal>
	);
}
