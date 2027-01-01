import { useState, type ReactNode } from "react";
import { useLabels } from "@/lib/language";
import { FilePages } from "@/components/file-pages";
import { Input } from "@/components/ui/primitives";

const pageSize = 8;

export function ChangedPaths<T extends { path: string }>({
	files,
	label,
	children,
}: {
	files: readonly T[];
	label: string;
	children: (file: T) => ReactNode;
}) {
	const t = useLabels();
	const [search, filter] = useState("");
	const [page, go] = useState(1);
	if (files.length <= pageSize) return files.map(children);
	const query = search.toLowerCase().trim();
	const matches = query ? files.filter((file) => file.path.toLowerCase().includes(query)) : files;
	const pages = Math.ceil(matches.length / pageSize);
	const current = Math.min(page, Math.max(1, pages));
	return (
		<fieldset className="min-w-0" aria-label={label}>
			<Input
				type="search"
				aria-label={t("Search files")}
				placeholder={t("Search files")}
				value={search}
				onChange={(event) => {
					filter(event.target.value);
					go(1);
				}}
			/>
			{!matches.length && (
				<p role="status" className="py-2 text-xs text-muted-foreground">
					{t("No matching files")}
				</p>
			)}
			{matches.slice((current - 1) * pageSize, current * pageSize).map(children)}
			<FilePages page={current} pages={pages} go={go} />
		</fieldset>
	);
}
