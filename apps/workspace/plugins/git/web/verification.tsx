import { RepositorySchema } from "@tome/shared";
import { Type } from "typebox";
import type { Repository } from "@tome/shared";
import { useQuery } from "@tanstack/react-query";
import { requestData } from "@/lib/http-client";

export function useRepository(project: string, channel: string, busy: boolean, follow = true) {
	const url = `/api/projects/${encodeURIComponent(project)}/git?channel=${encodeURIComponent(channel)}`;
	const queryKey = ["repository", url, busy];
	const query = useQuery({
		queryKey,
		queryFn: ({ signal }) => requestData(Type.Union([RepositorySchema, Type.Null()]), url, { signal }),
		retry: false,
		staleTime: 0,
		refetchOnWindowFocus: follow,
	});
	return { url, queryKey, query };
}
export function Verification({ repo }: { repo: Repository }) {
	const { check } = repo;
	return (
		<div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
			<code title={`Revision ${repo.snapshot}`} className="text-muted-foreground">
				{repo.snapshot.slice(0, 8)}
			</code>
			<span className={repo.reviewed ? "text-success" : "text-muted-foreground"}>
				{repo.reviewed ? "Reviewed" : "Not reviewed"}
			</span>
			{check ? (
				<span
					title={new Date(check.at).toLocaleString()}
					className={check.stale ? "text-warning" : check.exitCode === 0 ? "text-success" : "text-destructive"}
				>
					{check.label} ·{" "}
					{check.stale
						? "Out of date"
						: check.exitCode === null
							? "Interrupted"
							: check.exitCode === 0
								? "Passed"
								: `Exit ${check.exitCode}`}
				</span>
			) : (
				<span className="text-muted-foreground">No check recorded</span>
			)}
		</div>
	);
}
export default function ChangeStatus({ project, channel, busy }: { project: string; channel: string; busy: boolean }) {
	const { query } = useRepository(project, channel, busy);
	if (!query.data && !query.error) return null;
	return (
		<div className="flex shrink-0 items-center justify-between gap-2 border-b border-border p-3">
			{query.data ? (
				<Verification repo={query.data} />
			) : (
				<span className="text-xs text-warning">Revision unavailable</span>
			)}
			<button
				type="button"
				className="rounded-md p-1 text-xs text-primary hover:bg-secondary"
				onClick={() => void query.refetch()}
			>
				Refresh
			</button>
		</div>
	);
}
