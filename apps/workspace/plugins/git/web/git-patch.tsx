import { useLabels } from "@/lib/language";
import { lazy, Suspense } from "react";
import { fileChanges } from "../../coding/web/patches";
const FileDiff = lazy(() => import("../../coding/web/file-diff"));

export function GitPatch({ patch, path }: { patch: string; path?: string }) {
	const t = useLabels();

	if (!patch)
		return (
			<p className="text-sm text-muted-foreground">
				{path ? t("No text changes for this file.") : t("No tracked changes since the common commit.")}
			</p>
		);
	const blocks = patch.length <= 512 * 1024 ? patch.split(/(?=^diff --git )/m) : [patch];
	const raw = (text: string) => (
		<pre className="overflow-auto whitespace-pre-wrap [overflow-wrap:anywhere] rounded-lg bg-secondary/50 p-3 font-mono text-xs leading-relaxed">
			{text}
		</pre>
	);
	if (blocks.length > 24) return raw(patch);
	return (
		<Suspense fallback="Loading diff…">
			{blocks.map((block) => {
				const changes = fileChanges(block);
				const file = /^\+\+\+ b\/(.+)$/m.exec(block)?.[1] ?? /^--- a\/(.+)$/m.exec(block)?.[1] ?? path;
				const heading = block.split("\n", 1)[0];
				if (!changes || !file || /^(?:old mode|new mode) /m.test(block))
					return <div key={heading}>{raw(block)}</div>;
				return (
					<div key={heading}>
						{(!path || blocks.length > 1) && (
							<div className="flex items-center gap-2 py-2 font-mono text-xs">
								<span className="mr-auto min-w-0 break-all">{file}</span>
								<span className="text-success">+{changes.added}</span>
								<span className="text-destructive">−{changes.removed}</span>
							</div>
						)}
						<FileDiff path={file} changes={changes} />
					</div>
				);
			})}
		</Suspense>
	);
}
