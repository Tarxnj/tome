import { useLabels } from "@/lib/language";
import { useState } from "react";
import { readMcpFile, type McpFileServer } from "@tome/shared";
import { Button } from "@/components/ui/primitives";

export function ServerFile({ choose }: { choose: (server: McpFileServer) => void }) {
	const t = useLabels();

	const [entries, setEntries] = useState<ReturnType<typeof readMcpFile>>([]);
	const [reading, setReading] = useState(false);
	const [error, setError] = useState("");
	async function load(file: File) {
		setEntries([]);
		setError("");
		setReading(true);
		try {
			if (file.size > 1024 * 1024) throw new Error(t("Choose a file no larger than 1 MiB."));
			setEntries(readMcpFile(await file.text()));
		} catch (error) {
			setError(error instanceof Error ? error.message : t("Couldn’t read this file."));
		} finally {
			setReading(false);
		}
	}
	return (
		<details className="space-y-2 text-xs">
			<summary className="w-fit cursor-pointer font-medium text-muted-foreground hover:text-foreground">
				{t("Use an mcp.json file")}
			</summary>
			<p className="text-muted-foreground">
				{t("Review one server before connecting. The file stays on this device.")}
			</p>
			<input
				type="file"
				accept=".json,application/json"
				aria-label={t("Choose mcp.json")}
				disabled={reading}
				className="block w-full text-xs text-muted-foreground file:mr-2 file:cursor-pointer file:rounded-md file:bg-secondary file:px-3 file:py-2 file:font-medium file:text-foreground"
				onChange={(e) => {
					const file = e.target.files?.[0];
					if (file) void load(file);
				}}
			/>
			{error && (
				<p role="alert" className="text-destructive">
					{error}
				</p>
			)}
			{entries.length > 0 && (
				<ul className="divide-y divide-border" aria-label={t("Servers in this file")}>
					{entries.map((item) => (
						<li key={item.name} className="flex items-center gap-3 py-2">
							<div className="min-w-0 flex-1">
								<p className="font-medium wrap-anywhere">{item.name || t("Unnamed server")}</p>
								<p className="text-muted-foreground wrap-anywhere">
									{"error" in item ? item.error : item.transport === "http" ? item.url : item.command}
								</p>
							</div>
							{!("error" in item) && (
								<Button
									variant="outline"
									size="sm"
									aria-label={t("Review {name}", { name: item.name })}
									onClick={() => choose(item)}
								>
									{t("Review")}
								</Button>
							)}
						</li>
					))}
				</ul>
			)}
		</details>
	);
}
