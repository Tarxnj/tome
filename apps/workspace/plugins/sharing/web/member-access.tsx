import { useQuery } from "@tanstack/react-query";
import { MemberAccessSchema, type SharingTarget } from "@tome/shared";
import { requestData } from "@/lib/http-client";
import { useLabels } from "@/lib/language";

type Props = {
	path: string;
	member: { id: string; name: string };
	target?: SharingTarget;
	viewer: boolean;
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

export function EffectiveAccess({ path, member, target, viewer }: Props) {
	const t = useLabels();
	const query = target?.scope === "resource" ? `?${new URLSearchParams(target)}` : "";
	const url = `${path}/management/access/${encodeURIComponent(member.id)}${query}`;
	const { data, error, refetch } = useQuery({
		queryKey: ["sharing", "access", url],
		queryFn: ({ signal }) => requestData(MemberAccessSchema, url, { signal }),
		retry: false,
		gcTime: 0,
		refetchInterval: 3000,
	});
	if (error)
		return (
			<p role="alert">
				{t("Could not refresh access.")}{" "}
				<button className="underline" type="button" onClick={() => void refetch()}>
					{t("Retry")}
				</button>
			</p>
		);
	if (!data) return <p role="status">{t("Loading…")}</p>;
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
	const grants = [
		!data.joined && t("Invited"),
		data.discussion === "post"
			? t("Post to discussions")
			: data.discussion === "read"
				? `${t("Chat")} · ${t("Read only")}`
				: !data.item && t("No access"),
		data.item
			? `${t("Shared item")} · ${data.item === "edit" ? t("Can edit") : data.item === "read" ? t("Read only") : t("No access")}`
			: data.edits && t("Can edit items shared for editing"),
		data.editableItems && [t("Can edit"), ...data.editableItems].join(" · "),
		data.steer && t("Can steer"),
		data.manage && t("Manage invitations"),
	].filter(Boolean);
	const sources = new Set(
		data.sources.map(({ scope, kind, label, role, item }) =>
			[scopes[scope], item, kinds[kind], label, roles.get(role) ?? role].filter(Boolean).join(" · "),
		),
	);
	return (
		<section
			className="min-w-0 rounded-lg bg-background/60 p-3 text-xs leading-relaxed [overflow-wrap:anywhere]"
			aria-label={t("Effective access for {name}", { name: member.name })}
		>
			<p className="font-medium text-foreground">{grants.join(" · ")}</p>
			{viewer && (data.item ? data.item === "edit" : data.edits || data.editableItems) && (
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
		</section>
	);
}
