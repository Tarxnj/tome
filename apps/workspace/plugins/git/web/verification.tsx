import { useLabels, useLanguage } from "@/lib/language";
import { RepositorySchema, type Repository } from "@tome/shared";
import { Type } from "typebox";
import { useQuery } from "@tanstack/react-query";
import { requestData } from "@/lib/http-client";

export function useRepository(project: string, channel: string, busy: boolean, follow = true) {
	const url = `/api/projects/${encodeURIComponent(project)}/git?channel=${encodeURIComponent(channel)}`;
	const queryKey = ["repository", project, url, busy];
	const query = useQuery<Repository | null>({
		queryKey,
		// Starting a turn refreshes Git. Keep open discussions and drafts mounted within the same chat.
		placeholderData: (previous, from) => (from?.queryKey[2] === url ? previous : undefined),
		queryFn: ({ signal }) => requestData(Type.Union([RepositorySchema, Type.Null()]), url, { signal }),
		retry: false,
		staleTime: 0,
		refetchOnWindowFocus: follow,
	});
	return { url, queryKey, query };
}
export function Verification({ repo }: { repo: Repository }) {
	const { t, locale } = useLanguage();

	const { check } = repo;
	return (
		<div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
			<code title={t("Revision {revision}", { revision: repo.snapshot })} className="text-muted-foreground">
				{repo.snapshot.slice(0, 8)}
			</code>
			<span className={repo.reviewed ? "text-success" : "text-muted-foreground"}>
				{repo.reviewed ? t("Reviewed") : t("Not reviewed")}
			</span>
			{check ? (
				<span
					title={new Date(check.at).toLocaleString(locale)}
					className={check.stale ? "text-warning" : check.exitCode === 0 ? "text-success" : "text-destructive"}
				>
					{check.label} ·{" "}
					{check.stale
						? t("Out of date")
						: check.exitCode === null
							? t("Interrupted")
							: check.exitCode === 0
								? t("Passed")
								: t("Exit {code}", { code: check.exitCode })}
				</span>
			) : (
				<span className="text-muted-foreground">{t("No check for this revision")}</span>
			)}
		</div>
	);
}
export default function ChangeStatus({ project, channel, busy }: { project: string; channel: string; busy: boolean }) {
	const t = useLabels();

	const { query } = useRepository(project, channel, busy);
	if (!query.data && !query.error) return null;
	return (
		<div className="flex shrink-0 items-center justify-between gap-2 border-b border-border p-3">
			{query.data && !query.isError ? (
				<Verification repo={query.data} />
			) : (
				<span className="text-xs text-warning">{t("Revision unavailable")}</span>
			)}
			<button
				type="button"
				className="rounded-md p-1 text-xs text-primary hover:bg-secondary"
				onClick={() => void query.refetch()}
			>
				{t("Refresh")}
			</button>
		</div>
	);
}
