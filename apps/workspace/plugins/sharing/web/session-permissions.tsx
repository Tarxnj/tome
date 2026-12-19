import { useState } from "react";
import type { Member, SessionGrant, SharedDiscussion } from "@tome/shared";

export function SessionPermissions({
	member,
	previewId,
	effective,
	busy,
	save,
}: {
	member: Member;
	previewId?: string;
	effective: SharedDiscussion["effective"];
	busy: boolean;
	save: (grant: SessionGrant) => Promise<void>;
}) {
	const [pending, setPending] = useState<boolean>();
	if (!member.joined || member.blocked) return null;
	const edit = (member.effectiveRole ?? member.role) === "collaborator" && effective.posting;
	const enabled = edit && effective.history && member.history !== "none";
	return (
		<div className="w-full space-y-2 text-xs">
			<label className="flex items-center gap-2 py-1">
				<input
					type="checkbox"
					aria-label={`Allow ${member.name} to steer`}
					checked={pending ?? member.steer}
					disabled={busy || (!enabled && !member.steer)}
					onChange={async (e) => {
						const steer = e.target.checked;
						setPending(steer);
						try {
							await save({ steer });
						} finally {
							setPending(undefined);
						}
					}}
				/>
				<span>Send and steer the agent{member.steer && !enabled ? " · paused" : ""}</span>
			</label>
			<p className="text-muted-foreground">
				{enabled
					? "Only allow trusted people. The agent can use your tools, private context and model credits."
					: "Choose Collaborator and share replies or both sides. Sharing rules and limits must allow posting and history."}
			</p>
			{previewId && (
				<>
					<label className="flex items-center justify-between gap-2">
						Live preview
						<select
							className="rounded-md border border-border bg-background p-2"
							aria-label={`Preview for ${member.name}`}
							value={member.preview ?? "none"}
							disabled={busy}
							onChange={(e) =>
								save({
									previewId,
									preview: e.target.value === "edit" ? "edit" : e.target.value === "read" ? "read" : "none",
								})
							}
						>
							<option value="none">Private</option>
							<option value="read" disabled={!effective.history}>
								Watch
							</option>
							<option value="edit" disabled={!effective.history || !edit}>
								Interact
							</option>
						</select>
					</label>
					<p className="text-muted-foreground">
						{!effective.history
							? "Preview paused by sharing limits."
							: !edit && member.preview === "edit"
								? "Watch only while posting is restricted."
								: "One shared screen. Changes affect everyone. Access ends when this preview stops."}
					</p>
				</>
			)}
		</div>
	);
}
