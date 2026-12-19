import { applyToolChanges, parentAllowsTool, type ToolChanges } from "@tome/shared";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api } from "@/lib/workspace-api";
import { ToolPermissions } from "./tool-permissions";
import { Button, Modal } from "@/components/ui/primitives";

export function AgentToolDialog({ agentId, close }: { agentId: string; close: () => void }) {
	const [changes, setChanges] = useState<ToolChanges>({});
	const [saving, setSaving] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const cache = useQueryClient();
	const query = useQuery({ queryKey: ["bootstrap"], queryFn: api.bootstrap });
	const agent = query.data?.agents.find((item) => item.id === agentId);
	const parent = agent?.defaults && query.data?.agents.find((item) => item.id === agent.defaults?.parentId);
	const save = async () => {
		setSaving(true);
		setError(null);
		try {
			await api.changeTools(agentId, changes);
			await Promise.all([
				cache.invalidateQueries({ queryKey: ["bootstrap"] }),
				cache.invalidateQueries({ queryKey: ["agent", agentId] }),
				cache.invalidateQueries({ queryKey: ["channel"] }),
			]);

			close();
		} catch (reason) {
			setError(reason instanceof Error ? reason.message : String(reason));
		} finally {
			setSaving(false);
		}
	};
	return (
		<Modal
			open
			onOpenChange={(open) => {
				if (!open) close();
			}}
			title="Tool access"
			description={
				parent
					? `${agent?.name} inherits restrictions from ${parent.name}.`
					: agent
						? `Permissions apply to all chats with ${agent.name}.`
						: "Manage this agent’s tools."
			}
		>
			{agent && query.data ? (
				<ToolPermissions
					enabled={applyToolChanges(agent.enabledTools, changes)}
					canPreview={
						!agent.projectMachine &&
						!query.data.disabledApps?.some((name) => name === "preview" || name === "computer")
					}
					canEnable={(name) => parentAllowsTool(agent, parent, name)}
					extensions={query.data.extensionTools}
					disabledExtensions={query.data.disabledExtensions}
					savedTools={query.data.savedTools?.filter((t) => t.agentId === agent.id)}
					onChange={(name, value) =>
						setChanges((prev) => {
							const next = { ...prev };
							if (value === agent.enabledTools.includes(name)) delete next[name];
							else next[name] = value;
							return next;
						})
					}
				/>
			) : (
				<p role="status">{query.isError ? "Could not load tools." : "Loading tools…"}</p>
			)}
			{error && (
				<p role="alert" className="text-xs text-destructive">
					{error}
				</p>
			)}
			<div className="mt-4 grid grid-cols-2 items-center gap-2 sm:flex sm:justify-end">
				<Button variant="outline" disabled={saving} onClick={close}>
					Cancel
				</Button>
				<Button disabled={!agent || saving || !Object.keys(changes).length} onClick={() => void save()}>
					{saving ? "Saving…" : "Save tools"}
				</Button>
			</div>
		</Modal>
	);
}
