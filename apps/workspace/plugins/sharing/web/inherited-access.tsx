import { useLabels } from "@/lib/language";
import type { AccessRule, Audience, SharedDiscussion } from "@tome/shared";
import { useState } from "react";
import { Button, Input } from "@/components/ui/primitives";
import { requestJson } from "@/lib/http-client";

export function InheritedAccess({
	data,
	path,
	refresh,
}: {
	data: SharedDiscussion;
	path: string;
	refresh: () => Promise<unknown>;
}) {
	const t = useLabels();

	const [members, setMembers] = useState<string[]>([]);
	const [group, setGroup] = useState("");
	const [scope, setScope] = useState<AccessRule["scope"]>("conversation");
	const [role, setRole] = useState<AccessRule["role"]>("viewer");
	const [saving, setSaving] = useState(false);
	const [error, setError] = useState("");
	const people = data.people ?? [];
	const items = [
		...data.files.map((f) => ({ extension: "file", id: f.id, title: f.filename, editable: false })),
		...(data.resources ?? []),
	];
	async function save(body: AccessRule | Audience) {
		setSaving(true);
		setError("");
		try {
			await requestJson(path + ("role" in body ? "/access" : "/audience"), {
				method: "PUT",
				body: JSON.stringify(body),
			});
			await refresh();
			setMembers([]);
			setGroup("");
		} catch (e) {
			setError(e instanceof Error ? e.message : t("Could not save access."));
		} finally {
			setSaving(false);
		}
	}
	const select = "min-w-0 rounded-md bg-muted px-2 py-1.5 text-xs";
	return (
		<details className="text-xs text-muted-foreground py-2">
			<summary className="cursor-pointer font-medium">{t("People and groups")}</summary>
			<fieldset disabled={saving} className="grid gap-3 pt-3">
				<p className="text-xs text-muted-foreground">
					{t(
						"Share discussion titles, posts and published items. Editors can post and edit shared content. These rules do not grant agent, preview or approval access.",
					)}
				</p>
				{data.rules?.map((rule) => (
					<div
						key={JSON.stringify([rule.group, rule.scope, rule.sourceProject?.id, rule.role, rule.members])}
						className="flex items-center justify-between gap-2"
					>
						<span className="break-words text-xs">
							{rule.group && <strong>{rule.group} · </strong>}
							{rule.members.map((id) => people.find((p) => p.id === id)?.name).join(", ")} ·{" "}
							{t(rule.role === "blocked" ? "Blocked" : rule.role === "editor" ? "Editor" : "Viewer")} ·{" "}
							{rule.inherited
								? t("from {project}", { project: rule.sourceProject?.name ?? t("parent project") })
								: t(
										rule.scope === "workspace"
											? "Entire workspace"
											: rule.scope === "project"
												? "Project and children"
												: "This discussion",
									)}
						</span>
						{!rule.inherited && (
							<Button
								size="sm"
								variant="outline"
								onClick={() =>
									void save({ scope: rule.scope, role: "remove", members: rule.members, group: rule.group })
								}
							>
								{t("Remove")}
							</Button>
						)}
					</div>
				))}
				{people.length > 0 ? (
					<>
						<div className="grid gap-1 max-h-36 overflow-auto">
							{people.map((person) => (
								<label key={person.id} className="flex items-center gap-2">
									<input
										type="checkbox"
										checked={members.includes(person.id)}
										onChange={(e) =>
											setMembers(
												e.target.checked ? [...members, person.id] : members.filter((m) => m !== person.id),
											)
										}
									/>
									{person.name} <span className="truncate text-xs text-muted-foreground">{person.source}</span>
								</label>
							))}
						</div>
						<Input
							aria-label={t("Access group name")}
							placeholder={members.length > 1 ? t("Name this group") : t("Group name (optional)")}
							maxLength={48}
							value={group}
							onChange={(e) => setGroup(e.target.value)}
						/>
						<div className="flex flex-wrap gap-2">
							<select
								aria-label={t("Share scope")}
								className={select}
								value={scope}
								onChange={(e) =>
									setScope(
										e.target.value === "workspace"
											? "workspace"
											: e.target.value === "project"
												? "project"
												: "conversation",
									)
								}
							>
								<option value="conversation">{t("This discussion")}</option>
								<option value="project">{t("Project and children")}</option>
								<option value="workspace">{t("Entire workspace")}</option>
							</select>
							<select
								aria-label={t("Scope role")}
								className={select}
								value={role}
								onChange={(e) =>
									setRole(
										e.target.value === "editor"
											? "editor"
											: e.target.value === "blocked"
												? "blocked"
												: "viewer",
									)
								}
							>
								<option value="viewer">{t("Viewer")}</option>
								<option value="editor">{t("Editor")}</option>
								<option value="blocked">{t("Block")}</option>
							</select>
							<Button
								size="sm"
								disabled={!members.length || (members.length > 1 && !group.trim())}
								onClick={() => void save({ members, group, scope, role })}
							>
								{t("Apply")}
							</Button>
						</div>
						<p className="text-xs text-muted-foreground">
							{t(
								"Project and workspace rules include future discussions. A block wins. Viewer also pauses posting, editing and steering on the original invitation.",
							)}
						</p>
					</>
				) : (
					<p>{t("Invite a person first.")}</p>
				)}
				{items.length > 0 && (
					<>
						<strong className="text-xs">{t("Available to everyone in this discussion")}</strong>
						{items.map((item) => (
							<label className="flex justify-between items-center gap-2" key={`${item.extension}/${item.id}`}>
								<span className="truncate">{item.title}</span>
								<select
									className={select}
									value={
										data.audience?.find((g) => g.extension === item.extension && g.id === item.id)?.access ??
										"private"
									}
									onChange={(e) =>
										void save({
											extension: item.extension,
											id: item.id,
											access:
												e.target.value === "edit" ? "edit" : e.target.value === "read" ? "read" : "private",
										})
									}
								>
									<option value="private">{t("Individual grants only")}</option>
									<option value="read">{t("View")}</option>
									{item.editable && <option value="edit">{t("Editors can edit")}</option>}
								</select>
							</label>
						))}
					</>
				)}
				{error && (
					<p role="alert" className="text-xs text-destructive">
						{error}
					</p>
				)}
			</fieldset>
		</details>
	);
}
