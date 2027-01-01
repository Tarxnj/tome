import { ArrowDown01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { accessLabels, EffectiveAccess } from "./member-access";
import { InvitationLink, useInvitationLink } from "./invitation-link";
import { useLabels, useLanguage } from "@/lib/language";
import { createClient, ResponseError } from "@tome/kit/client";
import { SharingManagementSchema, type MemberChange, type SharingManagement, type SharingTarget } from "@tome/shared";
import { Check } from "typebox/value";
import { useCallback, useEffect, useRef, useState } from "react";

type Props = {
	path: string;
	request: (path: string, options?: RequestInit) => Promise<unknown>;
	refresh?: () => void;
	temporary?: boolean;
};
const field =
	"w-full min-w-0 rounded-md border border-border bg-background px-2.5 py-2 text-sm font-normal text-foreground disabled:opacity-60";
const action =
	"rounded-md bg-foreground text-background px-3 py-2 text-sm font-medium disabled:opacity-50 hover:opacity-90";
const minor = "rounded-md px-2 py-2 hover:bg-muted text-sm text-foreground disabled:opacity-50";
const same = (a: SharingTarget, b: SharingTarget) =>
	a.scope === b.scope &&
	(a.scope !== "resource" || (b.scope === "resource" && a.id === b.id && a.extension === b.extension));

export function GuestManagement(props: Pick<Props, "path" | "refresh">) {
	const [client] = useState(() => createClient());
	return <SharingManagementPanel {...props} request={client.requestJson} />;
}

export default function SharingManagementPanel(props: Props) {
	const t = useLabels();
	const [open, setOpen] = useState(false);
	return (
		<details
			className="min-w-0 shrink-0 py-2 text-xs text-muted-foreground"
			onToggle={(event) => setOpen(event.currentTarget.open)}
		>
			<summary className="cursor-pointer font-medium">{t("Manage invitations")}</summary>
			{open && <Manager {...props} key={props.path} />}
		</details>
	);
}
function Manager({ path, request, refresh, temporary }: Props) {
	const { t, locale } = useLanguage();
	const [data, setData] = useState<SharingManagement>();
	const [scope, select] = useState<SharingTarget>({ scope: "conversation" });
	const [expanded, inspect] = useState("");
	const [draft, propose] = useState<MemberChange>();
	const [chosenTab, setTab] = useState<"Links" | "Roles" | "Groups" | "Activity">("Links");
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState("");
	const invitation = useInvitationLink();
	const { setLink } = invitation;
	const root = `${path}/management`;
	const pending = useRef<AbortController | undefined>(undefined);
	const load = useCallback(async () => {
		pending.current?.abort();
		const controller = new AbortController();
		pending.current = controller;
		const { signal } = controller;
		setError("");
		try {
			const next = await request(root, { signal });
			if (signal.aborted) return;
			if (!Check(SharingManagementSchema, next)) throw Error(t("Could not refresh access."));
			setData(next);
		} catch (e) {
			if (signal.aborted) return;
			if (e instanceof ResponseError && (e.status === 401 || e.status === 403)) {
				setData(undefined);
				setLink(undefined);
			}
			setError(e instanceof Error ? e.message : t("Could not refresh access."));
		}
	}, [request, root, t, setLink]);
	useEffect(() => {
		void load();
		return () => pending.current?.abort();
	}, [load]);
	async function save(suffix: string, method: string, body?: unknown) {
		if (busy) return false;
		pending.current?.abort();
		setError("");
		setBusy(true);
		setLink(undefined);
		try {
			const result = await request(root + suffix, {
				method,
				...(body !== undefined ? { body: JSON.stringify(body) } : {}),
			});
			if (result && typeof result === "object" && "url" in result && typeof result.url === "string")
				setLink({ url: result.url });
			refresh?.();
			await load();
			return true;
		} catch (e) {
			if (e instanceof ResponseError && (e.status === 401 || e.status === 403)) {
				refresh?.();
				setData(undefined);
				if (e.status === 403) await load();
			}
			setError(e instanceof Error ? e.message : t("Check access and retry."));
			return false;
		} finally {
			setBusy(false);
		}
	}
	function reset() {
		propose(undefined);
		inspect("");
		setLink(undefined);
		setError("");
	}
	const alert = error && (
		<p role="alert" className="my-2 text-destructive">
			{error}
		</p>
	);
	if (!data)
		return error ? (
			<div className="flex items-center gap-2">
				{alert}
				<button className={minor} type="button" onClick={() => void load()}>
					{t("Retry")}
				</button>
			</div>
		) : (
			<p role="status" className="my-2">
				{t("Refreshing…")}
			</p>
		);
	const canManageGroups = data.local || !!data.groupTargets?.length;
	const tab = !canManageGroups && (chosenTab === "Roles" || chosenTab === "Groups") ? "Links" : chosenTab;
	const targets = data.targets.filter(
		(_, index) => data.local || (tab !== "Roles" && tab !== "Groups") || data.groupTargets?.includes(index),
	);
	if (tab === "Links" && data.local) {
		for (const { target } of data.invitations)
			if (target.scope === "resource" && !targets.some((item) => same(item, target))) targets.push(target);
	}
	const index = Math.max(
		0,
		targets.findIndex((item) => same(item, scope)),
	);
	const target = targets[index];
	if (!target) return <p>{t("Discussion unavailable")}</p>;
	const groups = data.groups.filter((g) => same(g.target, target));
	const subjects = data.local ? [...data.members, ...groups] : groups;
	const targetIndex = data.targets.findIndex((item) => same(item, target));
	const usable = data.roles.filter((role) => role.allowed.includes(targetIndex));
	const labels = accessLabels(t);
	const roles = usable.map((role) => (
		<option key={role.id} value={role.id}>
			{labels.get(role.id) ?? role.label}
		</option>
	));
	const tabs = canManageGroups
		? (["Links", "Roles", "Groups", "Activity"] as const)
		: (["Links", "Activity"] as const);
	const items = data.invitations.filter((item) => same(item.target, target));
	return (
		<fieldset disabled={busy} className="grid min-w-0 gap-3 pt-3">
			<div className="flex flex-wrap gap-1 border-b border-border pb-1">
				{tabs.map((label) => (
					<button
						key={label}
						type="button"
						aria-pressed={tab === label}
						onClick={() => {
							reset();
							setTab(label);
						}}
						className="rounded-md px-2 py-1.5 hover:bg-muted aria-pressed:bg-muted aria-pressed:text-foreground"
					>
						{t(label)}
					</button>
				))}
				<button type="button" className="ms-auto px-1 hover:underline" onClick={() => void load()}>
					{t("Refresh")}
				</button>
			</div>
			{alert}
			{tab === "Activity" ? (
				<ol className="grid max-h-60 gap-2 overflow-y-auto">
					{data.audit.map((entry) => (
						<li className="break-words" key={entry.id}>
							<time className="block text-muted-foreground" dateTime={entry.at}>
								{new Date(entry.at).toLocaleString(locale)}
							</time>
							<bdi className="font-medium text-foreground">
								{entry.actor === "owner"
									? t("Owner")
									: (data.members.find((m) => m.id === entry.actor)?.name ?? entry.actor.slice(0, 8))}
							</bdi>{" "}
							· {entry.action} · {entry.target.split(":", 1)[0]} ·{" "}
							{entry.outcome === "denied" ? t("Blocked") : t("Allowed")}
						</li>
					))}
				</ol>
			) : (
				<>
					<label className="grid gap-1">
						{t("Apply to")}
						<select
							className={field}
							value={index}
							onChange={(e) => {
								const selected = targets[Number(e.target.value)];
								if (selected) {
									reset();
									select(selected);
								}
							}}
						>
							{targets.map((item, i) => (
								<option key={JSON.stringify(item)} value={i}>
									{item.scope === "resource"
										? `${item.extension} / ${item.id}`
										: t(
												item.scope === "workspace"
													? "Entire workspace"
													: item.scope === "project"
														? "This project and its children"
														: "This discussion",
											)}
								</option>
							))}
						</select>
					</label>
					{target.scope === "project" || target.scope === "workspace" ? (
						<p className="leading-relaxed">
							{t(
								"Includes existing and future discussions in this scope. Private chat history and host controls stay separate.",
							)}
						</p>
					) : null}
					{tab === "Links" && (
						<>
							<LinkForm
								key={JSON.stringify(target)}
								target={target}
								groups={data.local ? groups : []}
								roles={roles}
								available={usable}
								save={save}
								temporary={temporary ?? false}
							/>
							{usable.length > 0 && <InvitationLink label={t("New invitation link")} invitation={invitation} />}
							{items.map((item) => (
								<section key={item.id} className="min-w-0 border-t border-border pt-3">
									<p className="break-words text-sm font-medium text-foreground">
										<bdi>{item.name}</bdi> ·{" "}
										{labels.get(item.accessRole ?? item.role) ?? item.accessRole ?? item.role}
									</p>
									<p className="my-1">
										{t("{used} of {limit} joins", { used: String(item.uses), limit: String(item.maxUses) })} ·{" "}
										{item.revoked ? t("Closed") : new Date(item.expires).toLocaleString(locale)}
										{item.otherChat && <> · {t("Created in another chat")}</>}
									</p>
									<div className="flex flex-wrap gap-1">
										{!item.revoked && item.uses < item.maxUses && item.expires > Date.now() && (
											<button
												className={minor}
												type="button"
												onClick={() =>
													void save(`/invitations/${item.id}`, "DELETE", { removeAccess: false })
												}
											>
												{t("Close link")}
											</button>
										)}
										{item.members > 0 && (
											<button
												className={`${minor} text-destructive`}
												type="button"
												onClick={() => {
													if (
														window.confirm(
															t(
																"Close this link and withdraw its grants? Separately granted access will remain.",
															),
														)
													)
														void save(`/invitations/${item.id}`, "DELETE", { removeAccess: true });
												}}
											>
												{t("Withdraw access")}
											</button>
										)}
									</div>
								</section>
							))}
						</>
					)}
					{tab === "Groups" && (
						<Groups key={JSON.stringify(target)} target={target} data={data} groups={groups} save={save} />
					)}
					{tab === "Roles" && (
						<>
							<p>
								{t(
									"Roles add permissions. A block overrides other grants. Administrators can invite people and withdraw their own links.",
								)}
							</p>
							{!subjects.length && <p>{t("Invite someone or create a group first.")}</p>}
							{subjects.map((item) => {
								const subject = { kind: "revision" in item ? "group" : "member", id: item.id };
								const assignments = data.assignments.filter(
									(a) =>
										same(a.target, target) && a.subject.kind === subject.kind && a.subject.id === subject.id,
								);
								const manual = assignments.find((a) => a.source === "manual");
								const current = manual?.role ?? "remove";
								const next = expanded === item.id && draft?.kind === "role" ? draft.role : current;
								return (
									<div key={item.id} className="grid min-w-0 gap-2">
										<label className="flex min-w-0 flex-wrap items-center gap-2">
											<span className="min-w-0 flex-[1_1_7rem] break-words">
												<bdi>{item.name}</bdi> · {subject.kind === "group" ? t("Group") : t("Guest")}
												{assignments
													.filter((a) => a.source !== "manual")
													.map((a) => (
														<span className="block" key={a.id}>
															{t("Via link")} · {labels.get(a.role) ?? a.role}
														</span>
													))}
											</span>
											<select
												className={`${field} flex-[1_1_max-content]`}
												value={next}
												aria-label={t("Assigned role for {name}", { name: item.name })}
												onChange={(e) => {
													if (subject.kind === "member") {
														inspect(item.id);
														const role = e.target.value;
														propose(role === current ? undefined : { kind: "role", role, target });
														return;
													}
													void save("/roles", "PUT", { subject, role: e.target.value, target });
												}}
											>
												<option value="remove">{t("No extra role")}</option>
												{roles}
												{data.local && <option value="blocked">{t("Blocked")}</option>}
											</select>
										</label>
										{data.local && subject.kind === "member" && (
											<>
												{current === "admin" && (expanded !== item.id || !draft) && (
													<fieldset className="grid min-w-0 gap-2" aria-label={item.name}>
														{(["groups", "links"] as const).map((key) => (
															<label key={key} className="flex items-start gap-2 py-1 leading-relaxed">
																<input
																	type="checkbox"
																	className="mt-1 shrink-0"
																	checked={manual?.delegation?.[key] ?? false}
																	onChange={(e) =>
																		void save("/roles", "PUT", {
																			subject,
																			target,
																			role: "admin",
																			delegation: {
																				groups: false,
																				links: false,
																				...manual?.delegation,
																				[key]: e.target.checked,
																			},
																		})
																	}
																/>
																{key === "groups"
																	? t("Manage groups and see guests in this scope")
																	: t(
																			"Close other people’s links and withdraw their grants in this scope",
																		)}
															</label>
														))}
													</fieldset>
												)}
												<button
													type="button"
													className="group inline-flex min-h-6 items-center gap-1 justify-self-start text-xs hover:text-foreground aria-expanded:text-foreground"
													aria-label={t("Effective access for {name}", { name: item.name })}
													aria-expanded={expanded === item.id}
													onClick={() => {
														propose(undefined);
														inspect(expanded === item.id ? "" : item.id);
													}}
												>
													<HugeiconsIcon
														icon={ArrowDown01Icon}
														size={13}
														aria-hidden="true"
														className="-rotate-90 rtl:rotate-90 group-aria-expanded:rotate-0 rtl:group-aria-expanded:rotate-0"
													/>
													{t("Effective access")}
												</button>
												{expanded === item.id && !busy && (
													<EffectiveAccess
														path={path}
														member={item}
														target={target}
														viewer={next === "viewer"}
														key={JSON.stringify(draft)}
														change={draft}
														propose={propose}
														refresh={async () => {
															refresh?.();
															await load();
														}}
													/>
												)}
											</>
										)}
									</div>
								);
							})}
						</>
					)}
				</>
			)}
		</fieldset>
	);
}

type Save = (suffix: string, method: string, body?: unknown) => Promise<boolean>;
type GroupList = SharingManagement["groups"];

function LinkForm({
	target,
	groups,
	roles,
	available,
	temporary,
	save,
}: {
	target: SharingTarget;
	groups: GroupList;
	roles: React.ReactNode;
	available: SharingManagement["roles"];
	temporary: boolean;
	save: Save;
}) {
	const t = useLabels();
	const [role, choose] = useState(available[0]?.id ?? "");
	const [group, pick] = useState("");
	const [name, rename] = useState("");
	const [limit, change] = useState("1");
	const [expiry, setExpiry] = useState("24");
	const [session, setSession] = useState("168");
	if (!available.length) return null;
	const admin = available.find((i) => i.id === role)?.permissions.includes("sharing.manage");
	return (
		<form
			className="grid min-w-0 gap-3"
			onSubmit={(event) => {
				event.preventDefault();
				void save("/invitations", "POST", {
					target,
					name: name.trim(),
					role: "viewer",
					accessRole: role,
					...(group && { group }),
					expiresInMs: Number(expiry) * 3600000,
					sessionLifetimeMs: Number(session) * 3600000,
					maxUses: Number(limit),
				}).then((saved) => {
					if (saved) rename("");
				});
			}}
		>
			<div className="grid min-w-0 grid-cols-2 gap-2">
				<label className="grid gap-1">
					{t("Maximum joins")}
					<input
						className={field}
						required
						type="number"
						min={1}
						max={1000}
						step={1}
						value={limit}
						onChange={(e) => change(e.target.value)}
					/>
				</label>
				<label className="grid gap-1">
					{t("Invitation role")}
					<select className={field} value={role} onChange={(e) => choose(e.target.value)}>
						{roles}
					</select>
				</label>
				<label className="grid gap-1">
					{t("Link lifetime (hours)")}
					<input
						className={field}
						required
						type="number"
						min={1}
						max={720}
						value={expiry}
						onChange={(e) => setExpiry(e.target.value)}
					/>
				</label>
				<label className="grid gap-1">
					{t("Guest access (hours)")}
					<input
						className={field}
						required
						type="number"
						min={1}
						max={720}
						value={session}
						onChange={(e) => setSession(e.target.value)}
					/>
				</label>
			</div>
			{groups.length > 0 && (
				<select
					aria-label={t("Invitation group")}
					className={field}
					value={group}
					onChange={(e) => pick(e.target.value)}
				>
					<option value="">{t("No group")}</option>
					{groups.map((g) => (
						<option key={g.id} value={g.id}>
							{g.name}
						</option>
					))}
				</select>
			)}
			{Number(limit) > 1 && (
				<p>
					{t(
						"Each person chooses a name and gets a separate browser session. Anyone with this link can join until the limit is reached.",
					)}
				</p>
			)}
			{admin && (
				<p>{t("This role can invite people and withdraw its own invitations within the selected scope.")}</p>
			)}
			{temporary && <p>{t("Cloudflare can read shared traffic. This invitation ends when guest links stop.")}</p>}
			<label className="grid gap-1">
				{t(Number(limit) > 1 ? "Link name" : "Name on invitation")}
				<input className={field} required maxLength={48} value={name} onChange={(e) => rename(e.target.value)} />
			</label>
			<button className={action} type="submit" disabled={!name.trim()}>
				{t("Create invitation")}
			</button>
		</form>
	);
}

function Groups({
	groups,
	data,
	target,
	save,
}: {
	groups: GroupList;
	data: SharingManagement;
	target: SharingTarget;
	save: Save;
}) {
	const t = useLabels();
	const [editing, edit] = useState<GroupList[number]>();
	const [members, choose] = useState<string[]>([]);
	const [name, rename] = useState("");
	function select(group?: GroupList[number]) {
		edit(group);
		choose(group?.members ?? []);
		rename(group?.name ?? "");
	}
	return (
		<form
			className="grid min-w-0 gap-3"
			onSubmit={(e) => {
				e.preventDefault();
				void save(editing ? `/groups/${editing.id}` : "/groups", editing ? "PUT" : "POST", {
					name: name.trim(),
					target,
					members,
					expected: editing?.revision,
				}).then((saved) => {
					if (saved) select();
				});
			}}
		>
			<select
				className={field}
				aria-label={t("Edit group")}
				value={editing?.id ?? ""}
				onChange={(e) => select(groups.find((g) => g.id === e.target.value))}
			>
				<option value="">{t("+ New group")}</option>
				{groups.map((g) => (
					<option key={g.id} value={g.id}>
						{g.name}
					</option>
				))}
			</select>
			<label className="grid gap-1">
				{t("Group name")}
				<input value={name} required maxLength={48} className={field} onChange={(e) => rename(e.target.value)} />
			</label>
			{data.members
				.filter((person) => data.local || (person.target && same(person.target, target)))
				.map((person) => (
					<label className="flex items-center gap-2 break-all py-1" key={person.id}>
						<input
							type="checkbox"
							checked={members.includes(person.id)}
							onChange={(e) =>
								choose(e.target.checked ? [...members, person.id] : members.filter((id) => id !== person.id))
							}
						/>
						<bdi>{person.name}</bdi>
					</label>
				))}
			<div className="flex items-center justify-between">
				<button className={action} type="submit" disabled={!name.trim()}>
					{t("Save group")}
				</button>
				{editing && editing.canDelete !== false && (
					<button
						type="button"
						className={`${minor} text-destructive`}
						onClick={() => {
							if (window.confirm(t("Delete this group and close its invitation links?")))
								void save(`/groups/${editing.id}`, "DELETE").then((saved) => {
									if (saved) select();
								});
						}}
					>
						{t("Delete group")}
					</button>
				)}
			</div>
		</form>
	);
}
