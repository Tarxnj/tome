import { useLabels } from "@/lib/language";
import type { ResourceKey, SharedText } from "@tome/shared";
import { lazy, Suspense, useState } from "react";
const GuestWidget = lazy(() =>
	import("../../attachments/web/live-widget").then(({ GuestWidget }) => ({ default: GuestWidget })),
);

export function SharedResource({
	path,
	resource,
}: {
	path: string;
	resource: ResourceKey & Pick<SharedText, "actions">;
}) {
	const t = useLabels();

	const [current, setCurrent] = useState<SharedText>();
	const [problem, setProblem] = useState("");
	const [busy, setBusy] = useState(false);
	const url = `${path}/resources/${resource.extension}/${resource.id}`;
	if (resource.extension === "attachments" && resource.kind === "json")
		return (
			<Suspense fallback={null}>
				<GuestWidget key={url} path={`${url}/widget`} title={resource.title} />
			</Suspense>
		);
	if (resource.kind === "download")
		return (
			<a
				href={url}
				download
				target="_blank"
				rel="noopener noreferrer"
				className="block truncate border-b border-border px-4 py-2 text-sm underline"
			>
				{t("Download {file}", { file: resource.title })}
			</a>
		);
	async function request(save?: SharedText, action?: string) {
		setBusy(true);
		setProblem("");
		try {
			const result = await fetch(
				url,
				save
					? {
							method: "PUT",
							headers: { "content-type": "application/json" },
							body: JSON.stringify(
								action ? { action, revision: save.revision } : { text: save.text, revision: save.revision },
							),
						}
					: {},
			);
			if (!result.ok) {
				if (result.status === 403 || result.status === 404) setCurrent(undefined);
				setProblem(
					result.status === 409
						? t("Changed elsewhere. Copy your draft, then reopen.")
						: result.status === 400 && resource.kind === "json"
							? t("Check the JSON and field types before saving.")
							: t("Check access and try again."),
				);
				return;
			}
			const next: SharedText = await result.json();
			setCurrent(next);
		} catch {
			setProblem(t("Could not reach the workspace."));
		} finally {
			setBusy(false);
		}
	}
	return (
		<section className="border-b border-border px-4 py-2 text-sm">
			<button
				type="button"
				className="underline"
				disabled={busy}
				onClick={() => {
					if (current) {
						setCurrent(undefined);
						setProblem("");
					} else void request();
				}}
			>
				{t(current ? "Close {title}" : "Open {title}", { title: resource.title })}
			</button>
			{current &&
				(current.access === "edit" && !current.actions ? (
					<>
						<textarea
							className="my-2 block w-full rounded-md border p-2"
							aria-label={resource.title}
							spellCheck={resource.kind !== "json"}
							maxLength={65536}
							disabled={busy}
							value={current.text}
							onChange={(event) => setCurrent({ ...current, text: event.target.value })}
						/>
						<button type="button" className="underline" disabled={busy} onClick={() => void request(current)}>
							{t("Save changes")}
						</button>
					</>
				) : resource.kind === "json" ? (
					<pre className="max-h-64 overflow-auto text-xs">{current.text}</pre>
				) : (
					<p className="whitespace-pre-wrap wrap-anywhere">{current.text}</p>
				))}
			{current?.actions &&
				resource.actions?.map((action) => (
					<button
						key={action.id}
						type="button"
						className="me-2 mt-2 underline"
						disabled={busy}
						onClick={() => void request(current, action.id)}
					>
						{action.label}
					</button>
				))}
			{problem && <p role="alert">{problem}</p>}
		</section>
	);
}
