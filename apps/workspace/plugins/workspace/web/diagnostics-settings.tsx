import { DiagnosticsSchema, type StepTiming } from "@tome/shared";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Button, PageSection, Switch } from "@/components/ui/primitives";
import { requestData } from "@/lib/http-client";

const path = "/api/diagnostics";
const key = ["diagnostics"];
const clock = new Intl.DateTimeFormat(undefined, {
	hour: "2-digit",
	minute: "2-digit",
	second: "2-digit",
	hourCycle: "h23",
});

function Timings({ entries }: { entries: StepTiming[] }) {
	const peak = Math.max(1, ...entries.map((item) => item.elapsedMs));
	return (
		<ol
			aria-label="Recent agent timings"
			className="max-h-72 overflow-y-auto divide-y divide-border rounded-lg border border-border bg-card text-xs tabular-nums"
		>
			{entries.map((item) => (
				<li
					key={`${item.run}-${item.step}-${item.at}-${item.attempt}`}
					className="grid grid-cols-[auto_1fr_auto] items-center gap-x-3 px-3 py-2"
				>
					<time className="font-mono text-muted-foreground" dateTime={new Date(item.at).toISOString()}>
						{clock.format(item.at)}
					</time>
					<div className="flex flex-wrap items-center gap-x-2">
						<span className="font-medium">{item.activity}</span>
						{item.attempt > 1 && <span className="text-muted-foreground">Try {item.attempt}</span>}
						{item.outcome === "error" && <span className="text-destructive">Failed</span>}
					</div>
					<span className="font-mono">{item.elapsedMs.toLocaleString()} ms</span>
					<span className="text-muted-foreground font-mono" title={`Run ${item.run}`}>
						<span className="sr-only">Run </span>#{item.run.slice(0, 6)}
					</span>
					<div className="col-span-2 h-0.5 bg-muted" aria-hidden="true">
						<div
							className="h-full min-w-px bg-foreground/60"
							style={{ width: `${(100 * item.elapsedMs) / peak}%` }}
						/>
					</div>
				</li>
			))}
		</ol>
	);
}

export function DiagnosticsSettings() {
	const client = useQueryClient();
	const action = useMutation({
		mutationFn: (change: boolean | "clear") =>
			requestData(
				DiagnosticsSchema,
				path,
				change === "clear" ? { method: "DELETE" } : { method: "PATCH", body: JSON.stringify({ enabled: change }) },
			),
		onMutate: () => client.cancelQueries({ queryKey: key }),
		onSuccess: (report) => client.setQueryData(key, report),
		gcTime: 0,
	});
	const query = useQuery({
		queryKey: key,
		queryFn: ({ signal }) => requestData(DiagnosticsSchema, path, { signal }),
		retry: false,
		gcTime: 0,
		refetchInterval: (q) => (q.state.data?.enabled && !action.isPending ? 3000 : false),
	});
	const report = query.data;
	const error = action.error ?? query.error;
	return (
		<PageSection
			title="Local diagnostics"
			description="Save up to 1,000 step timings across all profiles for 24 hours on this host. Excludes messages and tool inputs. Turn off to erase timings."
			action={
				<Switch
					ariaLabel="Record local diagnostics"
					checked={report?.enabled ?? false}
					disabled={!report || action.isPending}
					onCheckedChange={(value) => action.mutate(value)}
				/>
			}
		>
			{error && (
				<p role="alert" className="text-sm text-destructive">
					{error.message}
				</p>
			)}
			{report?.enabled &&
				(report.entries.length ? (
					<>
						<div className="flex items-center justify-between gap-2">
							<p className="text-sm text-muted-foreground">
								Latest {report.entries.length} of {report.count.toLocaleString()} steps
							</p>
							<Button disabled={action.isPending} onClick={() => action.mutate("clear")}>
								Clear timings
							</Button>
						</div>
						<Timings entries={report.entries} />
					</>
				) : (
					<p role="status" className="text-sm text-muted-foreground">
						Recording. Timings appear as agent steps finish.
					</p>
				))}
		</PageSection>
	);
}
