import { useLabels } from "@/lib/language";
import { applyToolChanges, parentAllowsTool, type ToolChanges, type Agent, type BootstrapData } from "@tome/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api } from "@/lib/workspace-api";
import { type ToolGroupName, ToolPermissions } from "./tool-permissions";
import { Button, Modal } from "@/components/ui/primitives";

type Edit = { action: "remove"; name: string } | { action: "save"; changes: ToolChanges };

export function agentToolSources(data: BootstrapData, agent: Agent) {
	return {
		shellTools: agent.projectMachine ? ["bash"] : (data.shellTools ?? ["bash"]),
		extensions: data.extensionTools,
		disabledExtensions: data.disabledExtensions,
		savedTools: data.savedTools.filter((tool) => tool.agentId === agent.id),
	};
}

export function AgentToolDialog({
	agentId,
	category,
	close,
}: {
	agentId: string;
	category?: ToolGroupName;
	close: () => void;
}) {
	const t = useLabels();

	const [changes, setChanges] = useState<ToolChanges>({});
	const cache = useQueryClient();
	const query = useQuery({ queryKey: ["bootstrap"], queryFn: api.bootstrap });
	const agent = query.data?.agents.find((item) => item.id === agentId);
	const parent = agent?.defaults && query.data?.agents.find((item) => item.id === agent.defaults?.parentId);
	const edit = useMutation({
		mutationFn: (action: Edit) =>
			action.action === "remove"
				? api.deleteSavedTool(agentId, action.name)
				: api.changeTools(agentId, action.changes),
		onSuccess: async (_, action) => {
			if (action.action === "remove")
				setChanges((current) => {
					const next = { ...current };
					delete next[action.name];
					return next;
				});
			await Promise.all([
				cache.invalidateQueries({ queryKey: ["bootstrap"] }),
				cache.invalidateQueries({ queryKey: ["agent", agentId] }),
				cache.invalidateQueries({ queryKey: ["channel"] }),
			]);

			if (action.action === "save") close();
		},
	});
	const saving = edit.isPending;
	return (
		<Modal
			open
			onOpenChange={(open) => {
				if (!open && !saving) close();
			}}
			title={category ? t(category) : t("Tool access")}
			description={
				parent
					? t("{name} inherits restrictions from {parent}.", { name: agent?.name ?? "tome", parent: parent.name })
					: agent
						? t("Permissions apply to all chats with {name}.", { name: agent.name })
						: t("Manage this agent’s tools.")
			}
		>
			{agent && query.data ? (
				<fieldset className="min-w-0" disabled={saving}>
					<ToolPermissions
						onRemove={(name) => edit.mutate({ action: "remove", name })}
						enabled={applyToolChanges(agent.enabledTools, changes)}
						{...agentToolSources(query.data, agent)}
						{...(category && { category })}
						canEnable={(name) => parentAllowsTool(agent, parent, name)}
						onChange={(name, value) =>
							setChanges((prev) => {
								const next = { ...prev };
								if (value === agent.enabledTools.includes(name)) delete next[name];
								else next[name] = value;
								return next;
							})
						}
					/>
				</fieldset>
			) : (
				<p role="status">{query.isError ? t("Could not load tools.") : t("Loading tools…")}</p>
			)}
			{edit.error && (
				<p role="alert" className="text-xs text-destructive">
					{edit.error.message}
				</p>
			)}
			<div className="mt-4 flex flex-wrap items-center justify-end gap-2 max-sm:[&>button]:grow">
				<Button variant="outline" disabled={saving} onClick={close}>
					{t("Cancel")}
				</Button>
				<Button
					disabled={!agent || saving || !Object.keys(changes).length}
					onClick={() => edit.mutate({ action: "save", changes })}
				>
					{saving ? (edit.variables.action === "remove" ? t("Removing…") : t("Saving…")) : t("Save tools")}
				</Button>
			</div>
		</Modal>
	);
}
