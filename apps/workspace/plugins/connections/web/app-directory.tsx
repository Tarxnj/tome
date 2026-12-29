import { useLabels } from "@/lib/language";
import { useMutation } from "@tanstack/react-query";
import type { DirectoryApp } from "@tome/shared";
import { useState } from "react";
import { api } from "@/lib/workspace-api";
import { Input, Button } from "@/components/ui/primitives";

export function AppDirectory({ choose }: { choose: (app: DirectoryApp) => void }) {
	const t = useLabels();

	const [query, setQuery] = useState("");
	const search = useMutation({ mutationFn: api.searchApps });
	const ready = query.trim().length >= 2 && !search.isPending;
	return (
		<div className="space-y-2">
			<search>
				<form
					className="flex gap-2"
					onSubmit={(event) => {
						event.preventDefault();
						if (ready) search.mutate(query.trim());
					}}
				>
					<Input
						aria-label={t("Search MCP Registry")}
						type="search"
						placeholder={t("Find another app…")}
						maxLength={80}
						value={query}
						onChange={(event) => {
							setQuery(event.target.value);
							search.reset();
						}}
					/>
					<Button type="submit" disabled={!ready}>
						{search.isPending ? t("Searching…") : t("Search")}
					</Button>
				</form>
			</search>
			<p className="text-xs leading-relaxed text-muted-foreground">
				{t(
					"Search sends only your words to the public MCP Registry. Check the publisher and server address before connecting.",
				)}
			</p>
			{search.error && (
				<p role="alert" className="text-xs text-destructive">
					{search.error.message}
				</p>
			)}
			{search.data?.length === 0 && (
				<p role="status" className="text-sm">
					{t("No compatible remote servers found. Enter a custom address below.")}
				</p>
			)}
			{search.data && search.data.length > 0 && (
				<div className="max-h-56 overflow-y-auto divide-y divide-border rounded-lg border border-border">
					{search.data.map((app) => (
						<button
							key={app.url}
							type="button"
							className="block w-full break-words px-3 py-2 text-start text-sm hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
							onClick={() => choose(app)}
						>
							<span className="block font-medium [overflow-wrap:anywhere]">{app.name}</span>
							<span className="block text-xs text-muted-foreground [overflow-wrap:anywhere]">{app.url}</span>
							<span className="mt-1 line-clamp-2 text-xs">{app.description}</span>
						</button>
					))}
				</div>
			)}
		</div>
	);
}
