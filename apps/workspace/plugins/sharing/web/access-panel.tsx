import { InvitationLink, useInvitationLink } from "./invitation-link";
import { useLabels, useLanguage } from "@/lib/language";
import {
	SharedDiscussionSchema,
	DiscussionReaderSchema,
	type Invite,
	type Member,
	type MemberChange,
	type SharedDiscussion,
	type SessionGrant,
} from "@tome/shared";
import { Type } from "typebox";
import { EffectiveAccess } from "./member-access";
import { InheritedAccess } from "./inherited-access";
import { SessionPermissions } from "./session-permissions";
import { ResponseError } from "@tome/kit/client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { lazy, Suspense, useCallback, useState } from "react";
import { requestJson, requestData } from "@/lib/http-client";
import { type DiscussionDraft, Discussion } from "./discussion";
import { Button, Input, Modal } from "@/components/ui/primitives";
import { WorkspaceOutlet } from "@/extensions/workspace-parts";
import { isPairedDevice } from "@/lib/session-token";
const SharingManagementPanel = lazy(() => import("./sharing-management"));

function Role({
	role,
	label,
	disabled,
	onChange,
}: {
	role: Invite["role"];
	label: string;
	disabled: boolean;
	onChange: (next: Invite["role"]) => void;
}) {
	const t = useLabels();

	return (
		<select
			className="rounded-lg border border-border bg-background px-2 py-2 text-sm"
			aria-label={label}
			value={role}
			disabled={disabled}
			onChange={(e) => onChange(e.target.value === "viewer" ? "viewer" : "collaborator")}
		>
			<option value="viewer">{t("Viewer")}</option>
			<option value="collaborator">{t("Collaborator")}</option>
		</select>
	);
}

export interface SharingPanelProps {
	saved: DiscussionDraft;
	channelId: string;
	answer?: string;
	manage: () => void;
	accessOpen: boolean;
	addToChat: (body: string) => void;
}
function useDiscussion(channelId: string, manage: boolean) {
	const path = `/api/channels/${encodeURIComponent(channelId)}/sharing`;

	return useQuery({
		queryKey: ["sharing", channelId],
		queryFn: () => requestData(SharedDiscussionSchema, path),
		refetchInterval: manage ? 3000 : 30000,
		retry: false,
	});
}

export default function SharingPanel({ saved, channelId, answer, addToChat, manage, accessOpen }: SharingPanelProps) {
	const t = useLabels();

	const path = `/api/channels/${encodeURIComponent(channelId)}/sharing`;
	const { data, error, refetch } = useDiscussion(channelId, false);
	return (
		<>
			<div className="flex items-center justify-between gap-3 border-b border-border px-4 py-3">
				<div className="min-w-0">
					<h2 className="text-sm font-semibold">{t("Shared discussion")}</h2>
				</div>
				<Button size="sm" variant="outline" onClick={manage}>
					{t("Manage access")}
				</Button>
			</div>
			{error && (
				<p className="p-3 text-sm text-destructive" role="alert">
					{t("Could not refresh messages.")}{" "}
					<button type="button" onClick={() => void refetch()}>
						{t("Retry")}
					</button>
				</p>
			)}
			{data && (
				<Discussion
					key={channelId}
					saved={saved}
					visible={!accessOpen}
					report={(through, signal) =>
						requestData(Type.Array(DiscussionReaderSchema), `${path}/presence`, {
							method: "POST",
							body: JSON.stringify({ through }),
							signal,
						})
					}
					posts={data.posts}
					addToChat={addToChat}
					{...(answer !== undefined && { answer })}
					send={async (body, nonce) => {
						await requestJson(`${path}/messages`, { method: "POST", body: JSON.stringify({ body, nonce }) });
						await refetch();
					}}
				/>
			)}
		</>
	);
}

export function ShareDialog({
	channelId,
	close,
	discuss,
}: {
	channelId: string;
	close: () => void;
	discuss: () => void;
}) {
	const { t, locale } = useLanguage();

	const path = `/api/channels/${encodeURIComponent(channelId)}/sharing`;
	const { data, error, refetch } = useDiscussion(channelId, true);
	const client = useQueryClient();
	const [selected, select] = useState("");
	const [draft, propose] = useState<MemberChange>();
	const focusName = useCallback((input: HTMLInputElement | null) => input?.focus(), []);
	const [invite, setInvite] = useState(false);
	const [name, setName] = useState("");
	const [role, setRole] = useState<Invite["role"]>("viewer");
	const [online, setOnline] = useState(false);
	const temporary = data?.guestLinks === "only" || online;
	const invitation = useInvitationLink();
	const { link, setLink } = invitation;
	const [scope, setScope] = useState<"workspace" | "project" | "conversation">("project");
	const [limits, setLimits] = useState<SharedDiscussion["project"]>();
	const [busy, setBusy] = useState(false);
	const [problem, setProblem] = useState("");
	async function toggleAccess(member: string, id: string, access: string, actions?: string[]) {
		const grant = access !== "none";
		if (busy) return;
		setBusy(true);
		setProblem("");
		try {
			await requestJson(`${path}/members/${member}/${id}`, {
				method: grant ? "PUT" : "DELETE",
				...(grant ? { body: JSON.stringify({ access, actions }) } : {}),
			});
			await refetch({ throwOnError: true });
		} catch (e) {
			setProblem(e instanceof Error ? e.message : t("Check access and retry."));
		} finally {
			setBusy(false);
		}
	}
	async function change(member?: Member, next?: Invite["role"] | SessionGrant, control = "none", history = "none") {
		if (busy) return;
		setBusy(true);
		setProblem("");
		setLink(undefined);
		try {
			if (member && typeof next === "object")
				await requestJson(`${path}/members/${member.id}/session`, { method: "PUT", body: JSON.stringify(next) });
			else if (member) {
				const expected = {
					role: member.role,
					control: member.control ?? "none",
					history: member.history ?? "none",
				};
				await requestJson(
					`${path}/members/${member.id}`,
					next
						? { method: "PATCH", body: JSON.stringify({ role: next, control, history, expected }) }
						: { method: "DELETE" },
				);
			} else {
				const result = await requestData(
					Type.Object({ url: Type.String() }),
					temporary ? `${path}?online=1` : path,
					{
						method: "POST",
						body: JSON.stringify({ name, role }),
					},
				);
				setLink({ url: result.url });
				setName("");
				setRole("viewer");
			}
			await Promise.all([refetch({ throwOnError: true }), client.invalidateQueries({ queryKey: ["bootstrap"] })]);
		} catch (e) {
			setProblem(e instanceof Error ? e.message : t("Could not change access."));
			if (member && e instanceof ResponseError && e.status === 409) await refetch();
		} finally {
			setBusy(false);
		}
	}
	async function limit(key: keyof SharedDiscussion["project"], value: boolean) {
		if (!data || busy) return;
		setBusy(true);
		setProblem("");
		setLimits({ ...data[scope], [key]: value });
		try {
			await requestJson(`${path}/${scope}`, { method: "PATCH", body: JSON.stringify({ [key]: value }) });
			await client.invalidateQueries({ queryKey: ["sharing"] });
		} catch (error) {
			setProblem(error instanceof Error ? error.message : t("Could not update project access."));
		} finally {
			setBusy(false);
			setLimits(undefined);
		}
	}
	function permissions(member: { id: string; name: string }) {
		return (
			<>
				{data?.resources?.map((resource) => {
					const { actions } = resource;
					const selection = resource.actionGrants[member.id];
					const path = `resources/${resource.extension}/${resource.id}`;
					const access = resource.grants[member.id] ?? "none";
					return (
						<div key={path} className="w-full">
							<label className="flex w-full items-center justify-between gap-2 text-xs">
								<span className="truncate">
									{resource.title} · {resource.extension}
									{actions && (
										<span className="block text-muted-foreground">
											{actions.map((action) => action.label).join(", ")}
										</span>
									)}
								</span>
								<select
									aria-label={t("{item} for {name}", { item: resource.title, name: member.name })}
									disabled={busy}
									value={access}
									onChange={(e) => void toggleAccess(member.id, path, e.target.value)}
								>
									<option value="none">{t("No individual grant")}</option>
									<option value="blocked">{t("Block for this person")}</option>
									<option value="read">{resource.kind === "download" ? t("Download") : t("Read")}</option>
									{resource.editable && <option value="edit">{t("Edit as collaborator")}</option>}
								</select>
							</label>
							{actions && access === "edit" && (
								<fieldset className="space-y-1 text-xs" disabled={busy}>
									<legend>{t("Allowed actions for {name}", { name: member.name })}</legend>
									{actions.map(({ id, label }) => (
										<label className="flex gap-2" key={id}>
											<input
												type="checkbox"
												checked={!selection || selection.includes(id)}
												onChange={(e) => {
													const active = selection ?? actions.map((a) => a.id);
													const next = e.target.checked
														? [...active, id]
														: active.filter((key) => key !== id);
													void toggleAccess(
														member.id,
														path,
														next.length ? "edit" : "read",
														next.length ? next : undefined,
													);
												}}
											/>
											{label}
										</label>
									))}
									{selection && (
										<button
											type="button"
											className="underline"
											onClick={() => void toggleAccess(member.id, path, "edit")}
										>
											{t("Allow all current and future actions")}
										</button>
									)}
								</fieldset>
							)}
						</div>
					);
				})}
				{data?.files?.length ? (
					<details className="w-full text-xs">
						<summary className="cursor-pointer py-1">{t("Files for {name}", { name: member.name })}</summary>
						<p className="my-2 text-muted-foreground">
							{t("Allow downloads of selected attachments. Removing access cannot recall a saved copy.")}
						</p>
						<div className="max-h-36 overflow-auto">
							{data.files.map((file) => (
								<label key={file.id} className="flex gap-2 py-2">
									<span className="truncate">{file.filename}</span>
									<select
										className="ms-auto rounded-md border bg-background px-2 py-1"
										disabled={busy}
										value={
											file.blocked.includes(member.id)
												? "blocked"
												: file.members.includes(member.id)
													? "read"
													: "none"
										}
										onChange={(e) => void toggleAccess(member.id, `files/${file.id}`, e.target.value)}
									>
										<option value="none">{t("No individual grant")}</option>
										<option value="blocked">{t("Block for this person")}</option>
										<option value="read">{t("Download")}</option>
									</select>
								</label>
							))}
						</div>
					</details>
				) : null}
			</>
		);
	}

	const people = data
		? [...data.members, ...data.inheritedMembers].sort(
				(a, b) => Number(b.online) - Number(a.online) || a.name.localeCompare(b.name),
			)
		: [];
	return (
		<Modal
			open
			title={t("Share")}
			onOpenChange={(open) => {
				if (!open) close();
			}}
		>
			{error && (
				<p role="alert" className="text-sm text-destructive">
					{t("Could not refresh access.")}{" "}
					<button type="button" className="underline" onClick={() => void refetch()}>
						{t("Retry")}
					</button>
				</p>
			)}
			{problem && (
				<p role="alert" className="mb-3 text-sm text-destructive">
					{problem}
				</p>
			)}
			{data?.lastGuestRequest && (
				<p className="mb-3 text-xs text-muted-foreground" role="status">
					{data.lastGuestRequest.delivery === "steer" ? t("Last guest instruction") : t("Last guest follow-up")} ·{" "}
					{data.lastGuestRequest.name}
				</p>
			)}

			<div className="mb-3 flex items-center justify-between gap-2">
				<Button
					size="sm"
					aria-expanded={invite}
					disabled={busy || !data}
					onClick={() => {
						setInvite(!invite);
						setOnline(false);
						setProblem("");
						select("");
						propose(undefined);
						setLink(undefined);
					}}
				>
					{t("Invite people")}
				</Button>
				<Button size="sm" variant="ghost" onClick={discuss}>
					{t("Open discussion")}
				</Button>
			</div>
			{invite && (
				<div className="mb-4">
					<p className="mb-3 text-xs text-muted-foreground">
						{t(
							"Viewers can read previous posts. Collaborators can reply. You decide who can steer or see a preview.",
						)}
					</p>
					<form
						className="flex flex-wrap gap-2"
						onSubmit={(e) => {
							e.preventDefault();
							void change();
						}}
					>
						{(data?.guestLinks === "optional" || (online && !data?.guestLinks)) && (
							<label className="w-full flex items-center gap-2 py-1 text-sm">
								<input
									type="checkbox"
									checked={online}
									disabled={busy}
									onChange={(e) => {
										setOnline(e.target.checked);
										setLink(undefined);
									}}
								/>
								{t("Join without a VPN")}
							</label>
						)}
						{temporary && (
							<p className="text-xs text-muted-foreground w-full">
								{data?.guestLinks
									? t("Cloudflare can read shared traffic. This invitation ends when guest links stop.")
									: t("Guest links ended. Clear this option to use the private address.")}
							</p>
						)}
						<Input
							className="min-w-28 flex-1"
							placeholder={t("Name")}
							aria-label={t("Guest name")}
							ref={focusName}
							maxLength={48}
							value={name}
							onChange={(e) => setName(e.target.value)}
							disabled={busy}
						/>
						<Role label={t("Guest role")} role={role} onChange={setRole} disabled={busy} />
						<Button type="submit" disabled={busy || !name.trim() || (temporary && !data?.guestLinks)}>
							{t("Create link")}
						</Button>
					</form>
					{link && (
						<div className="mt-4 rounded-xl bg-muted p-3 text-sm">
							<p>
								{t(
									"Send this one-use link privately. It expires in 24 hours. Guest access lasts up to seven days.",
								)}
							</p>
							<InvitationLink label={t("Invitation link")} invitation={invitation} />
						</div>
					)}
				</div>
			)}
			{data && !people.length && !invite && (
				<p className="py-4 text-sm text-muted-foreground">{t("Only you have access.")}</p>
			)}
			{data &&
				people.map((member) => {
					const inherited = "source" in member;
					const expanded = selected === member.id;
					const blocked = !inherited && member.blocked;
					const posting =
						data.effective.posting &&
						(inherited ? member.role : (member.effectiveRole ?? member.role)) === "collaborator";
					const role = posting ? t("Collaborator") : t("Viewer");
					const steer = !inherited && member.steer;
					const preview = !inherited && member.preview;
					return (
						<div key={member.id} className="border-t border-border">
							<button
								type="button"
								className="w-full flex items-center gap-3 py-3 text-start rounded-md hover:bg-muted focus-visible:outline-ring"
								aria-expanded={expanded}
								disabled={busy}
								onClick={() => {
									select(expanded ? "" : member.id);
									propose(undefined);
									setInvite(false);
									setLink(undefined);
								}}
							>
								<span
									aria-hidden
									className="grid size-8 shrink-0 place-items-center rounded-full bg-muted text-sm font-semibold"
								>
									{[...member.name][0]?.toUpperCase()}
								</span>
								<span className="min-w-0 flex-1">
									<span className="block truncate text-sm font-medium">
										<span className="sr-only">{t("Permissions for")} </span>
										{member.name}
									</span>
									<span className="block text-xs text-muted-foreground">
										{member.online && (
											<span aria-hidden className="me-1 inline-block size-1.5 rounded-full bg-emerald-500" />
										)}
										{blocked
											? t("Blocked")
											: member.online
												? t("Here now")
												: member.joined
													? t("Joined")
													: t("Invited")}
										{inherited ? ` ${t("· Via rule")}` : ""}
									</span>
								</span>
								{!blocked && (
									<span className="text-xs text-end text-muted-foreground">
										{steer
											? posting && data.effective.history
												? t("Can steer")
												: t("Steering paused")
											: role}
										{preview && (
											<span className="block">
												{!data.effective.history
													? t("Preview paused")
													: preview === "edit" && posting
														? t("Can use preview")
														: t("Can watch preview")}
											</span>
										)}
									</span>
								)}
								<span aria-hidden className={`text-muted-foreground ${expanded ? "rotate-90" : ""}`}>
									›
								</span>
							</button>
							{expanded && (
								<div className="space-y-3 pb-4 text-xs">
									{!inherited && !member.managed && !member.resourceOnly && (
										<div className="flex items-center justify-between">
											{t("Role")}
											<Role
												label={t("Role for {name}", { name: member.name })}
												disabled={busy}
												role={draft?.kind === "direct" ? draft.role : member.role}
												onChange={(next) =>
													propose(next === member.role ? undefined : { kind: "direct", role: next })
												}
											/>
										</div>
									)}
									{(!busy || draft) && (
										<EffectiveAccess
											path={path}
											member={member}
											viewer={
												!inherited &&
												!member.managed &&
												(draft?.kind === "direct" ? draft.role : member.role) === "viewer"
											}
											key={JSON.stringify(draft)}
											change={draft}
											propose={propose}
											refresh={() =>
												Promise.all([refetch(), client.invalidateQueries({ queryKey: ["bootstrap"] })])
											}
										/>
									)}
									{inherited ? (
										<p className="text-muted-foreground">
											{t("Invited in {source}. Change the rule under People and groups.", {
												source: member.source || t("another chat"),
											})}
										</p>
									) : member.resourceOnly ? (
										<p>{t("Only the linked item is shared. Change its role under Manage invitations.")}</p>
									) : (
										<>
											{member.managed && (
												<p>{t("Manage the role for this link under Manage invitations.")}</p>
											)}
											<label className="flex items-center justify-between">
												{t("Chat history")}
												<select
													aria-label={t("Chat history for {name}", { name: member.name })}
													className="rounded-md border border-border bg-background p-1 text-xs"
													disabled={busy}
													value={member.history ?? "none"}
													onChange={(e) =>
														void change(member, member.role, member.control, e.target.value)
													}
												>
													<option value="none">{t("Keep chat private")}</option>
													<option value="answers">{t("Share replies")}</option>
													<option value="conversation">{t("Share both sides")}</option>
												</select>
											</label>
											<label className="flex items-center justify-between">
												{t("Task access")}
												<select
													aria-label={t("Task access for {name}", { name: member.name })}
													className="rounded-md border border-border bg-background p-1 text-xs"
													disabled={busy}
													value={member.control ?? "none"}
													onChange={(event) =>
														void change(member, member.role, event.target.value, member.history)
													}
												>
													<option value="none">
														{steer && posting && data.effective.history
															? t("Status with steering")
															: t("No task access")}
													</option>
													<option value="status">{t("See task status")}</option>
													<option value="stop">{t("See status and stop")}</option>
												</select>
											</label>
											<SessionPermissions
												member={member}
												effective={data.effective}
												{...(data.previewId !== undefined && { previewId: data.previewId })}
												busy={busy}
												save={(grant) => change(member, grant)}
											/>
										</>
									)}
									{(inherited || !member.resourceOnly) && (data.resources?.length || data.files.length) ? (
										<details>
											<summary className="cursor-pointer py-2 font-medium">
												{t("Files and shared items")}
											</summary>
											<div className="space-y-2">{permissions(member)}</div>
										</details>
									) : null}
									{!inherited && (
										<div className="flex items-center justify-between">
											<span className="text-muted-foreground">
												{t("Expires {date}", { date: new Date(member.expires).toLocaleDateString(locale) })}
											</span>
											<Button
												size="sm"
												variant="ghost"
												disabled={busy}
												aria-label={t("Remove {name}", { name: member.name })}
												onClick={() => void change(member)}
											>
												{t("Remove")}
											</Button>
										</div>
									)}
								</div>
							)}
						</div>
					);
				})}
			<div className="pt-2 mt-1 border-t border-border">
				{data && (
					<Suspense fallback={null}>
						<SharingManagementPanel
							path={path}
							temporary={data.guestLinks === "only"}
							request={requestJson}
							refresh={() => {
								void refetch();
								void client.invalidateQueries({ queryKey: ["bootstrap"] });
							}}
						/>
					</Suspense>
				)}
				{data && <InheritedAccess data={data} path={path} refresh={() => refetch({ throwOnError: true })} />}
				{data?.project && (
					<details className="text-xs text-muted-foreground py-2">
						<summary className="cursor-pointer font-medium">{t("Project limits")}</summary>
						<select
							className="w-full rounded-md bg-muted p-2 mt-2"
							aria-label={t("Permission scope")}
							disabled={busy}
							value={scope}
							onChange={(event) =>
								setScope(
									event.target.value === "workspace"
										? "workspace"
										: event.target.value === "conversation"
											? "conversation"
											: "project",
								)
							}
						>
							<option value="workspace">{t("Entire workspace")}</option>
							<option value="project">{t("This project and its children")}</option>
							<option value="conversation">{t("Only this conversation")}</option>
						</select>
						<p className="my-2 text-xs text-muted-foreground">
							{scope === "workspace" && `${t("This affects every current and future guest discussion.")} `}
							{t(
								"A restriction pauses existing grants. History also controls notes, previews and extension items.",
							)}
						</p>
						{(["posting", "history", "downloads", "stop"] as const).map((key) => (
							<label key={key} className="flex items-center gap-2 py-1">
								<input
									type="checkbox"
									checked={(limits ?? data[scope])[key]}
									disabled={busy}
									onChange={(event) => void limit(key, event.target.checked)}
								/>
								{
									{
										posting: t("Post to discussions"),
										history: t("Read shared history"),
										downloads: t("Download shared files"),
										stop: t("Stop running tasks"),
									}[key]
								}
								{data[scope][key] && !data.effective[key] && (
									<span className="text-xs text-muted-foreground">{t("Blocked elsewhere")}</span>
								)}
							</label>
						))}
					</details>
				)}
			</div>
			{data && !isPairedDevice() && (
				<div className="mt-3 flex flex-wrap gap-2 empty:hidden">
					<WorkspaceOutlet
						slot="Share"
						value={{
							channelId,
							memberCount: people.length,
							onlineCount: people.filter((member) => member.online).length,
						}}
					/>
				</div>
			)}
		</Modal>
	);
}
