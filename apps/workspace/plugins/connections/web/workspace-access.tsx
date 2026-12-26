import { useLabels } from "@/lib/language";
import { useWorkspaceScope } from "../../agents/web/workspace-scope";
import type { Agent } from "@tome/shared";

export function AppWorkspaceAccess({
	agents,
	ids,
	onChange,
	disabled,
}: {
	agents: Agent[];
	ids: string[];
	onChange: (ids: string[]) => void;
	disabled?: boolean;
}) {
	const t = useLabels();

	const { id: personalId } = useWorkspaceScope();
	return (
		<fieldset className="space-y-2 text-xs" disabled={disabled}>
			<legend className="mb-1 font-medium">{t("Workspace access")}</legend>
			<label className="flex items-center gap-2">
				<input
					type="checkbox"
					checked={ids.length === 0}
					disabled={agents.length === 0}
					onChange={(event) => onChange(event.target.checked ? [] : [personalId])}
				/>{" "}
				{t("All profiles and projects")}
			</label>
			{ids.length > 0 && (
				<p className="text-muted-foreground">{t("For project chats, select both the profile and the project.")}</p>
			)}
			{ids.length > 0 &&
				agents.map((agent) => (
					<label key={agent.id} className="flex items-center gap-2">
						<input
							type="checkbox"
							checked={ids.includes(agent.id)}
							disabled={ids.length === 1 && ids[0] === agent.id}
							onChange={(event) =>
								onChange(event.target.checked ? [...ids, agent.id] : ids.filter((id) => id !== agent.id))
							}
						/>
						{agent.name}
					</label>
				))}
		</fieldset>
	);
}
