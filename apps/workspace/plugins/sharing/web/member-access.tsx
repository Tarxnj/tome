import { ResponseError } from "@tome/kit/client";
import { useMutation, useQuery } from "@tanstack/react-query";
import { MemberAccessSchema, MemberPreviewSchema, type MemberChange, type SharingTarget } from "@tome/shared";
import { useRef, type ReactNode } from "react";
import { requestData } from "@/lib/http-client";
import { useLabels } from "@/lib/language";

type Props = {
	path: string;
	member: { id: string; name: string };
	target?: SharingTarget;
	viewer: boolean;
	change: MemberChange | undefined;
	propose: (change: MemberChange | undefined) => void;
	refresh: () => Promise<unknown>;
};

export function accessLabels(t: ReturnType<typeof useLabels>) {
	return new Map([
		["viewer", t("Viewer")],
		["editor", t("Editor")],
		["admin", t("Administrator")],
		["participant", t("Participant")],
		["collaborator", t("Collaborator")],
		["blocked", t("Blocked")],
		["read", t("Read")],
		["edit", t("Edit")],
		["history", t("Chat history")],
		["downloads", t("Download")],
	]);
}

export function EffectiveAccess({ path, member, target, viewer, change, propose, refresh }: Props) {
	const t = useLabels();
	const query = target?.scope === "resource" && !change ? `?${new URLSearchParams(target)}` : "";
	const url = `${path}/management/access/${encodeURIComponent(member.id)}${query}`;
	const {
		data: result,
		error,
		refetch,
		isFetching,
	} = useQuery({
		queryKey: ["sharing", "access", url, change],
		queryFn: async ({ signal }) =>
			change
				? requestData(MemberPreviewSchema, url, { signal, method: "POST", body: JSON.stringify(change) })
				: { access: await requestData(MemberAccessSchema, url, { signal }), revision: "" },
		retry: false,
		gcTime: 0,
		staleTime: change ? "static" : 0,
		refetchInterval: change ? false : 3000,
	});
	const save = useMutation({
		mutationFn: (body: { change: MemberChange; revision: string }) =>
			requestData(MemberPreviewSchema, url, { method: "PUT", body: JSON.stringify(body) }),
		onSuccess: refresh,
	});
	const cancel = change && (
		<button
			type="button"
			className="rounded-md px-2 py-2 hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
			disabled={save.isPending}
			onClick={() => propose(undefined)}
		>
			{t("Cancel")}
		</button>
	);
	const region = useRef<HTMLElement>(null);
	const review = (children: ReactNode) => (
		<section
			ref={region}
			tabIndex={-1}
			aria-busy={isFetching}
			aria-label={t("Effective access for {name}", { name: member.name })}
			className="min-w-0 rounded-lg bg-background/60 p-3 text-xs leading-relaxed [overflow-wrap:anywhere] focus-visible:outline-2 focus-visible:outline-ring"
		>
			{children}
		</section>
	);
	const retry = (
		<button
			className="underline"
			type="button"
			onClick={() => {
				region.current?.focus({ preventScroll: true });
				save.reset();
				void refetch();
			}}
		>
			{t("Retry")}
		</button>
	);
	if (error)
		return review(
			<p role="alert">
				{t("Could not refresh access.")} {retry}
				{cancel}
			</p>,
		);
	if (!result)
		return review(
			<p role="status">
				{t("Loading…")} {cancel}
			</p>,
		);
	const data = result.access;
	const roles = accessLabels(t);
	const scopes = {
		workspace: t("Workspace"),
		project: t("Project"),
		conversation: t("Chat"),
		resource: t("Shared item"),
	};
	const kinds = {
		direct: t("Direct access"),
		invitation: t("Via link"),
		group: t("Group"),
		rule: t("Access rule"),
		limit: t("Access limit"),
		audience: t("Shared with everyone here"),
	};
	const canEdit = data.item ? data.item === "edit" : data.edits || !!data.editableItems;
	const actions = [
		[t("Post to discussions"), data.discussion === "post"],
		[data.item || data.editableItems ? t("Can edit") : t("Can edit items shared for editing"), canEdit],
		[t("Can steer"), data.steer],
		[t("Can use preview"), data.preview === "edit"],
		[t("Stop"), data.control === "stop"],
	] as const;
	const grants = [
		!data.joined && t("Invited"),
		data.discussion === "post"
			? !change && t("Post to discussions")
			: data.discussion === "read"
				? `${t("Chat")} · ${t("Read only")}`
				: !data.item && t("No access"),
		data.item
			? `${t("Shared item")} · ${data.item === "edit" ? t("Can edit") : data.item === "read" ? t("Read only") : t("No access")}`
			: !change && data.edits && t("Can edit items shared for editing"),
		data.editableItems && [t("Can edit"), ...data.editableItems].join(" · "),
		!change && data.steer && t("Can steer"),
		data.preview === "read" && t("Can watch preview"),
		!change && data.preview === "edit" && t("Can use preview"),
		data.manage && t("Manage invitations"),
	].filter(Boolean);
	const sources = new Set(
		data.sources.map(({ scope, kind, label, role, item, allowsEditing }) =>
			[scopes[scope], item, kinds[kind], label, roles.get(role) ?? role, canEdit && allowsEditing && t("Can edit")]
				.filter(Boolean)
				.join(" · "),
		),
	);
	return review(
		<>
			{change && (
				<p className="mb-1 font-semibold text-foreground" role="status">
					<bdi>{member.name}</bdi> ·{" "}
					{change.kind === "limit"
						? change.readOnly
							? t("Make read-only in this chat")
							: t("Remove this chat’s limit")
						: t("Review changes")}
				</p>
			)}
			{grants.length > 0 && <p className="font-medium text-foreground">{grants.join(" · ")}</p>}
			{change && (
				<dl className="my-2 grid grid-cols-[1fr_auto] gap-x-2">
					{actions.map(([name, allowed]) => (
						<div key={name} className="contents">
							<dt>{name}</dt>
							<dd className="text-end text-foreground">{allowed ? t("Allowed") : t("Blocked")}</dd>
						</div>
					))}
				</dl>
			)}
			{viewer && canEdit && (
				<p className="my-2 border-s-2 border-warning ps-2 font-medium text-warning" role="status">
					{t("Viewer is only one role. Another grant still allows editing.")}
				</p>
			)}
			{sources.size > 0 && (
				<ul className="mt-2 text-muted-foreground">
					{Array.from(sources, (source) => (
						<li key={source}>
							<bdi>{source}</bdi>
						</li>
					))}
				</ul>
			)}
			{change?.kind === "limit" ? (
				<p className="mt-2">{t("Existing roles stay in place.")}</p>
			) : (
				(!target || target.scope === "conversation") && (
					<button
						type="button"
						className="mt-1 py-1.5 text-start font-medium text-foreground underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-ring"
						disabled={save.isPending}
						onClick={() => propose({ kind: "limit", readOnly: !data.readOnly })}
					>
						{data.readOnly ? t("Remove this chat’s limit") : t("Make read-only in this chat")}
					</button>
				)
			)}
			{change && result.revision && (
				<>
					{save.error && (
						<p role="alert" className="my-2 text-destructive">
							{save.error instanceof ResponseError && save.error.status === 409
								? t("Access changed. Review again before saving.")
								: t("Could not save access.")}{" "}
							{retry}
						</p>
					)}
					<div className="mt-2 flex flex-wrap justify-end gap-2">
						{cancel}
						<button
							type="button"
							className="rounded-md bg-foreground px-3 py-2 font-medium text-background focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-50"
							disabled={save.isPending || isFetching || !!save.error}
							onClick={() =>
								save.mutate({ change, revision: result.revision }, { onSuccess: () => propose(undefined) })
							}
						>
							{t("Save changes")}
						</button>
					</div>
				</>
			)}
		</>,
	);
}
