import { useLanguage } from "@/lib/language";
import { formatBytes } from "@/lib/display-format";
import { readToolName, type RecoveryStatus, type SnapshotWork } from "@tome/shared";

export function SavedWork({ work }: { work: SnapshotWork | undefined }) {
	const { t, locale } = useLanguage();
	if (work?.kind !== "execution")
		return <p className="text-sm">{t("These records don’t show which runs or approvals can resume.")}</p>;
	const tools = work.pendingTools?.map((name) => readToolName(name, false, t).attemptLabel);
	return (
		<dl className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
			<div className="flex gap-1.5">
				<dt>{t("Unfinished runs")}</dt>
				<dd className="font-semibold">{work.unfinishedRuns.toLocaleString(locale)}</dd>
			</div>
			<div className="flex flex-wrap gap-x-1.5">
				<dt>{t("Pending approvals")}</dt>
				<dd className="wrap-anywhere">
					<span className="font-semibold">{work.pendingApprovals.toLocaleString(locale)}</span>
					{!!tools?.length && (
						<>
							{" · "}
							<span>{new Intl.ListFormat(locale, { type: "unit", style: "short" }).format(tools)}</span>
							{tools.length < work.pendingApprovals && "…"}
						</>
					)}
				</dd>
			</div>
		</dl>
	);
}

export function SavedRevision({
	data,
	checking,
	busy,
	error: requestError,
}: {
	data: RecoveryStatus;
	checking: boolean;
	busy: boolean;
	error: boolean;
}) {
	const { t, locale } = useLanguage();
	const revision = data.revision;
	return (
		<>
			<p className="text-sm text-muted-foreground" role="status">
				{checking
					? t("Verifying backup…")
					: busy
						? t("Backing up…")
						: data.createdAt
							? t("Saved revision {revision} on {date} · {bytes} of new data", {
									revision: String(data.revision),
									date: new Date(data.createdAt).toLocaleString(locale),
									bytes: formatBytes(data.bytesSent ?? 0),
								})
							: t("Waiting for a backup")}
			</p>

			{revision !== undefined && !busy && <SavedWork work={data.work} />}
			{!!data.verifiedAt && !busy && !requestError && (
				<p className="text-sm text-muted-foreground" role="status">
					{t("Verified revision {revision} on {date}. All saved content was readable.", {
						revision: String(revision),
						date: new Date(data.verifiedAt).toLocaleString(locale),
					})}
				</p>
			)}
			{!!data.projectFolders?.length && (
				<details className="text-sm text-muted-foreground">
					<summary className="cursor-pointer font-medium text-foreground">
						{t("External projects to back up separately (")}
						{data.projectFolders.length})
					</summary>
					<p className="mt-2">
						{t(
							"Your chats are included. Save these folders separately. Choose their new locations during recovery.",
						)}
					</p>
					<ul className="mt-1 list-inside list-disc">
						{data.projectFolders.map((path) => (
							<li className="break-all" key={path}>
								{path}
							</li>
						))}
					</ul>
				</details>
			)}
		</>
	);
}
