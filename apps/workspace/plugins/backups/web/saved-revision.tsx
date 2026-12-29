import { useLanguage } from "@/lib/language";
import { formatBytes } from "@/lib/display-format";
import type { RecoveryStatus } from "@tome/shared";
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
