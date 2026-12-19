import { SharedDiscussionSchema, DiscussionReaderSchema } from "@tome/shared";
import { Type } from "typebox";
import { InheritedAccess } from "./inherited-access";
import { SessionPermissions } from "./session-permissions";
import type { Invite, SharedDiscussion, SessionGrant } from "@tome/shared";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useState } from "react";
import { requestJson, requestData } from "@/lib/http-client";
import { type DiscussionDraft, Discussion } from "./discussion";
import { Button, Input, Modal } from "@/components/ui/primitives";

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
	return (
		<select
			className="rounded-lg border border-border bg-background px-2 py-2 text-sm"
			aria-label={label}
			value={role}
			disabled={disabled}
			onChange={(e) => onChange(e.target.value === "viewer" ? "viewer" : "collaborator")}
		>
			<option value="viewer">Viewer</option>
			<option value="collaborator">Collaborator</option>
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
	const path = `/api/channels/${encodeURIComponent(channelId)}/sharing`;
	const { data, error, refetch } = useDiscussion(channelId, false);
	return (
		<>
			<div className="flex items-center justify-between gap-3 border-b border-border px-4 py-3">
				<div className="min-w-0">
					<h2 className="text-sm font-semibold">Shared discussion</h2>
				</div>
				<Button size="sm" variant="outline" onClick={manage}>
					Manage access
				</Button>
			</div>
			{error && (
				<p className="p-3 text-sm text-destructive" role="alert">
					Could not refresh messages.{" "}
					<button type="button" onClick={() => void refetch()}>
						Retry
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
	const path = `/api/channels/${encodeURIComponent(channelId)}/sharing`;
	const { data, error, refetch } = useDiscussion(channelId, true);
	const client = useQueryClient();
	const [selected, select] = useState("");
	const focusName = useCallback((input: HTMLInputElement | null) => input?.focus(), []);
	const [invite, setInvite] = useState(false);
	const [name, setName] = useState("");
	const [role, setRole] = useState<Invite["role"]>("viewer");
	const [online, setOnline] = useState(false);
	const temporary = data?.guestLinks === "only" || online;
	const [link, setLink] = useState("");
	const [copied, setCopied] = useState(false);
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
			setProblem(e instanceof Error ? e.message : "Check access and retry.");
		} finally {
			setBusy(false);
		}
	}
	async function change(member?: string, next?: Invite["role"] | SessionGrant, control = "none", history = "none") {
		if (busy) return;
		setBusy(true);
		setProblem("");
		setCopied(false);
		setLink("");
		try {
			if (member && typeof next === "object")
				await requestJson(`${path}/members/${member}/session`, { method: "PUT", body: JSON.stringify(next) });
			else if (member)
				await requestJson(
					`${path}/members/${member}`,
					next
						? { method: "PATCH", body: JSON.stringify({ role: next, control, history }) }
						: { method: "DELETE" },
				);
			else {
				const result = await requestData(
					Type.Object({ url: Type.String() }),
					temporary ? `${path}?online=1` : path,
					{
						method: "POST",
						body: JSON.stringify({ name, role }),
					},
				);
				setLink(result.url);
				setName("");
				setRole("viewer");
			}
			await Promise.all([refetch({ throwOnError: true }), client.invalidateQueries({ queryKey: ["bootstrap"] })]);
		} catch (e) {
			setProblem(e instanceof Error ? e.message : "Could not change access.");
		} finally {
			setBusy(false);
		}
	}
	async function limit(key: keyof SharedDiscussion["project"], value: boolean) {
		if (!data || busy) return;
		setBusy(true);
		setProblem("");
		const next = { ...data[scope], [key]: value };
		setLimits(next);
		try {
			await requestJson(`${path}/${scope}`, { method: "PUT", body: JSON.stringify(next) });
			await client.invalidateQueries({ queryKey: ["sharing"] });
		} catch (error) {
			setProblem(error instanceof Error ? error.message : "Could not update project access.");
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
									aria-label={`${resource.title} for ${member.name}`}
									disabled={busy}
									value={access}
									onChange={(e) => void toggleAccess(member.id, path, e.target.value)}
								>
									<option value="none">No individual grant</option>
									<option value="blocked">Block for this person</option>
									<option value="read">{resource.kind === "download" ? "Download" : "Read"}</option>
									{resource.editable && <option value="edit">Edit as collaborator</option>}
								</select>
							</label>
							{actions && access === "edit" && (
								<fieldset className="space-y-1 text-xs" disabled={busy}>
									<legend>Allowed actions for {member.name}</legend>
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
											Allow all current and future actions
										</button>
									)}
								</fieldset>
							)}
						</div>
					);
				})}
				{data?.files?.length ? (
					<details className="w-full text-xs">
						<summary className="cursor-pointer py-1">Files for {member.name}</summary>
						<p className="my-2 text-muted-foreground">
							Allow downloads of selected attachments. Removing access cannot recall a saved copy.
						</p>
						<div className="max-h-36 overflow-auto">
							{data.files.map((file) => (
								<label key={file.id} className="flex gap-2 py-2">
									<span className="truncate">{file.filename}</span>
									<select
										className="ml-auto rounded-md border bg-background px-2 py-1"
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
										<option value="none">No individual grant</option>
										<option value="blocked">Block for this person</option>
										<option value="read">Download</option>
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
			title="Share"
			onOpenChange={(open) => {
				if (!open) close();
			}}
		>
			{error && (
				<p role="alert" className="text-sm text-destructive">
					Could not refresh access.{" "}
					<button type="button" className="underline" onClick={() => void refetch()}>
						Retry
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
					{data.lastGuestRequest.delivery === "steer" ? "Last guest instruction" : "Last guest follow-up"} ·{" "}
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
						setLink("");
					}}
				>
					Invite people
				</Button>
				<Button size="sm" variant="ghost" onClick={discuss}>
					Open discussion
				</Button>
			</div>
			{invite && (
				<div className="mb-4">
					<p className="mb-3 text-xs text-muted-foreground">
						Viewers can read previous posts. Collaborators can reply. You decide who can steer or see a preview.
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
										setLink("");
									}}
								/>
								Join without a VPN
							</label>
						)}
						{temporary && (
							<p className="text-xs text-muted-foreground w-full">
								{data?.guestLinks
									? "Cloudflare can read shared traffic. This invitation ends when guest links stop."
									: "Guest links ended. Clear this option to use the private address."}
							</p>
						)}
						<Input
							className="min-w-28 flex-1"
							placeholder="Name"
							aria-label="Guest name"
							ref={focusName}
							maxLength={48}
							value={name}
							onChange={(e) => setName(e.target.value)}
							disabled={busy}
						/>
						<Role label="Guest role" role={role} onChange={setRole} disabled={busy} />
						<Button type="submit" disabled={busy || !name.trim() || (temporary && !data?.guestLinks)}>
							Create link
						</Button>
					</form>
					{link && (
						<div className="mt-4 rounded-xl bg-muted p-3 text-sm">
							<p>
								Send this one-use link privately. It expires in 24 hours. Guest access lasts up to seven days.
							</p>
							<div className="mt-2 flex gap-2">
								<Input
									readOnly
									aria-label="Invitation link"
									value={link}
									onFocus={(e) => e.target.select()}
									className="min-w-0 flex-1"
								/>
								<Button
									onClick={async () => {
										try {
											await navigator.clipboard.writeText(link);
											setProblem("");
											setCopied(true);
										} catch {
											setProblem("Select the link and copy it manually.");
										}
									}}
								>
									{copied ? "Copied" : "Copy link"}
								</Button>
							</div>
						</div>
					)}
				</div>
			)}
			{data && !people.length && !invite && (
				<p className="py-4 text-sm text-muted-foreground">Only you have access.</p>
			)}
			{data &&
				people.map((member) => {
					const inherited = "source" in member;
					const expanded = selected === member.id;
					const blocked = !inherited && member.blocked;
					const posting =
						data.effective.posting &&
						(inherited ? member.role : (member.effectiveRole ?? member.role)) === "collaborator";
					const role = posting ? "Collaborator" : "Viewer";
					const steer = !inherited && member.steer;
					const preview = !inherited && member.preview;
					return (
						<div key={member.id} className="border-t border-border">
							<button
								type="button"
								className="w-full flex items-center gap-3 py-3 text-left rounded-md hover:bg-muted focus-visible:outline-ring"
								aria-expanded={expanded}
								disabled={busy}
								onClick={() => {
									select(expanded ? "" : member.id);
									setInvite(false);
									setLink("");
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
										<span className="sr-only">Permissions for </span>
										{member.name}
									</span>
									<span className="block text-xs text-muted-foreground">
										{member.online && (
											<span aria-hidden className="mr-1 inline-block size-1.5 rounded-full bg-emerald-500" />
										)}
										{blocked ? "Blocked" : member.online ? "Here now" : member.joined ? "Joined" : "Invited"}
										{inherited ? " · Via rule" : ""}
									</span>
								</span>
								{!blocked && (
									<span className="text-xs text-right text-muted-foreground">
										{steer ? (posting && data.effective.history ? "Can steer" : "Steering paused") : role}
										{preview && (
											<span className="block">
												{!data.effective.history
													? "Preview paused"
													: preview === "edit" && posting
														? "Can use preview"
														: "Can watch preview"}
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
									{inherited ? (
										<p className="text-muted-foreground">
											Invited in {member.source || "another chat"}. Change the rule under People and groups.
										</p>
									) : (
										<>
											<div className="flex items-center justify-between">
												Role
												<Role
													label={`Role for ${member.name}`}
													disabled={busy}
													role={member.role}
													onChange={(next) => void change(member.id, next, member.control, member.history)}
												/>
											</div>
											<label className="flex items-center justify-between">
												Chat history
												<select
													aria-label={`Chat history for ${member.name}`}
													className="rounded-md border border-border bg-background p-1 text-xs"
													disabled={busy}
													value={member.history ?? "none"}
													onChange={(e) =>
														void change(member.id, member.role, member.control, e.target.value)
													}
												>
													<option value="none">Keep chat private</option>
													<option value="answers">Share replies</option>
													<option value="conversation">Share both sides</option>
												</select>
											</label>
											<label className="flex items-center justify-between">
												Task access
												<select
													aria-label={`Task access for ${member.name}`}
													className="rounded-md border border-border bg-background p-1 text-xs"
													disabled={busy}
													value={member.control ?? "none"}
													onChange={(event) =>
														void change(member.id, member.role, event.target.value, member.history)
													}
												>
													<option value="none">
														{steer && posting && data.effective.history
															? "Status with steering"
															: "No task access"}
													</option>
													<option value="status">See task status</option>
													<option value="stop">See status and stop</option>
												</select>
											</label>
											<SessionPermissions
												member={member}
												effective={data.effective}
												{...(data.previewId !== undefined && { previewId: data.previewId })}
												busy={busy}
												save={(grant) => change(member.id, grant)}
											/>
										</>
									)}
									{data.resources?.length || data.files.length ? (
										<details>
											<summary className="cursor-pointer py-2 font-medium">Files and shared items</summary>
											<div className="space-y-2">{permissions(member)}</div>
										</details>
									) : null}
									{!inherited && (
										<div className="flex items-center justify-between">
											<span className="text-muted-foreground">
												Expires {new Date(member.expires).toLocaleDateString()}
											</span>
											<Button
												size="sm"
												variant="ghost"
												disabled={busy}
												aria-label={`Remove ${member.name}`}
												onClick={() => void change(member.id)}
											>
												Remove
											</Button>
										</div>
									)}
								</div>
							)}
						</div>
					);
				})}
			<div className="pt-2 mt-1 border-t border-border">
				{data && <InheritedAccess data={data} path={path} refresh={() => refetch({ throwOnError: true })} />}
				{data?.project && (
					<details className="text-xs text-muted-foreground py-2">
						<summary className="cursor-pointer font-medium">Project limits</summary>
						<select
							className="w-full rounded-md bg-muted p-2 mt-2"
							aria-label="Permission scope"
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
							<option value="workspace">Entire workspace</option>
							<option value="project">This project and its children</option>
							<option value="conversation">Only this conversation</option>
						</select>
						<p className="my-2 text-xs text-muted-foreground">
							{scope === "workspace" && "This affects every current and future guest discussion. "}A restriction
							pauses existing grants. History also controls notes, previews and extension items.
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
										posting: "Post to discussions",
										history: "Read shared history",
										downloads: "Download shared files",
										stop: "Stop running tasks",
									}[key]
								}
								{data[scope][key] && !data.effective[key] && (
									<span className="text-xs text-muted-foreground">Blocked elsewhere</span>
								)}
							</label>
						))}
					</details>
				)}
			</div>
		</Modal>
	);
}
