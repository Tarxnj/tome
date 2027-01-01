import { useLabels } from "@/lib/language";
import { Button } from "./ui/primitives";

export function FilePages({
	page,
	pages,
	go,
}: {
	page: number;
	pages: number | undefined;
	go: (page: number) => void;
}) {
	const t = useLabels();
	if (page <= 1 && (pages ?? 1) <= 1) return null;
	return (
		<div className="flex flex-wrap items-center justify-between gap-1 border-b border-border px-2 py-1 text-xs">
			<Button
				size="sm"
				variant="ghost"
				className="px-1.5 max-md:min-h-11"
				disabled={page === 1}
				onClick={() => go(page - 1)}
			>
				{t("Previous page")}
			</Button>
			<span role="status" className="text-muted-foreground">
				{t("Page {page}", { page })}
				{pages && ` / ${pages}`}
			</span>
			<Button
				size="sm"
				variant="ghost"
				className="px-1.5 max-md:min-h-11"
				disabled={!pages || page >= pages}
				onClick={() => go(page + 1)}
			>
				{t("Next page")}
			</Button>
		</div>
	);
}
