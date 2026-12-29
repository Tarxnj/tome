import { useLabels } from "@/lib/language";
import {
	RemoteTaskResultSchema,
	type A2aPeerConfig,
	type RemoteTaskRequest,
	type RemoteTaskResult,
} from "@tome/shared";
import { CopyChat } from "./copy-chat";
import { useEffect, useState } from "react";
import { requestData } from "@/lib/http-client";
import { Button, Input, Modal, Textarea } from "@/components/ui/primitives";

const states = [
	"submitted",
	"working",
	"input required",
	"auth required",
	"canceled",
	"completed",
	"failed",
	"rejected",
	"copied",
	"cancelled",
	"unknown",
] as const;

export function RemoteTask({ peer }: { peer: A2aPeerConfig }) {
	const t = useLabels();

	const [open, setOpen] = useState(false);
	const [task, setTask] = useState("");
	const [copy, setCopy] = useState(false);
	const [lookup, setLookup] = useState(false);
	const [taskId, setTaskId] = useState("");
	const [result, setResult] = useState<RemoteTaskResult>();
	const state = result?.state.replaceAll("-", " ");
	const label = states.find((value) => value === state);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState("");
	const running = result?.taskId && ["working", "submitted", "input-required", "auth-required"].includes(result.state);
	const url = `/api/a2a/peers/${encodeURIComponent(peer.id)}/tasks`;
	useEffect(() => {
		if (!open || !running || busy || error || !result?.taskId) return;
		const controller = new AbortController();
		const timer = setTimeout(async () => {
			try {
				const update = await requestData(RemoteTaskResultSchema, url, {
					method: "POST",
					body: JSON.stringify({ action: "status", taskId: result.taskId }),
					signal: controller.signal,
				});
				if (!controller.signal.aborted) setResult(update);
			} catch (cause) {
				if (controller.signal.aborted) return;
				setError(cause instanceof Error ? cause.message : t("Refresh to reconnect."));
				setResult(undefined);
				setLookup(true);
			}
		}, 1500);
		return () => {
			clearTimeout(timer);
			controller.abort();
		};
	}, [url, open, busy, error, result, running, t]);
	async function request(input: RemoteTaskRequest) {
		if (busy) return;
		setBusy(true);
		setError("");
		try {
			const response = await requestData(RemoteTaskResultSchema, url, {
				method: "POST",
				body: JSON.stringify(input),
			});
			setResult(response);
			setCopy(false);
			setTaskId(response.taskId ?? "");
			if (input.action === "copy") setTask("");
		} catch (err) {
			setError(err instanceof Error ? err.message : t("Could not contact the agent."));
		} finally {
			setBusy(false);
		}
	}
	return (
		<>
			<Button variant="outline" size="sm" onClick={() => setOpen(true)}>
				{t("Send task")}
			</Button>
			<Modal
				title={peer.name}
				description={t("The receiving host controls its own tools and permissions.")}
				maxWidth="max-w-lg"
				open={open}
				onOpenChange={setOpen}
			>
				<div className="mb-3 break-all text-xs text-muted-foreground">{peer.url}</div>
				{result ? (
					<section className="space-y-3">
						{task && !lookup && (
							<p
								className="ms-auto max-h-24 w-fit max-w-[90%] overflow-auto whitespace-pre-wrap rounded-lg bg-primary/10 p-3 text-sm wrap-anywhere"
								dir="auto"
							>
								{task}
							</p>
						)}
						<h3 className="text-sm font-semibold capitalize">{label ? t(label) : state}</h3>
						{result.taskId && (
							<p className="break-all font-mono text-xs">
								{result.state === "copied" ? t("Chat") : t("Task")} ID · {result.taskId}
							</p>
						)}
						{running && (
							<p className="text-xs text-muted-foreground" role="status">
								{t("Following work on {name}", { name: peer.name })}
							</p>
						)}
						{result.activity?.length ? (
							<ol className="max-h-44 space-y-1 overflow-auto text-sm" aria-label={t("Remote activity")}>
								{result.activity.map((step) => (
									<li key={step.id} className="flex justify-between gap-2">
										<span className="break-all">{step.name.replaceAll("_", " ")}</span>
										<span className="text-muted-foreground">
											{t(step.status === "waiting_approval" ? "waiting approval" : step.status)}
										</span>
									</li>
								))}
							</ol>
						) : null}
						{result.output && (
							<p
								className="max-h-64 overflow-auto whitespace-pre-wrap rounded-lg bg-muted p-3 text-sm wrap-anywhere"
								dir="auto"
							>
								{result.output}
							</p>
						)}
						{result.state === "input-required" && (
							<p className="text-xs">{t("Check the receiving host for a question or pending approval.")}</p>
						)}
						<div className="flex flex-wrap items-center gap-2">
							{running && (
								<>
									<Button disabled={busy} onClick={() => void request({ action: "status", taskId })}>
										{t("Check status")}
									</Button>
									<Button
										variant="outline"
										disabled={busy}
										onClick={() => void request({ action: "cancel", taskId })}
									>
										{t("Cancel task")}
									</Button>
								</>
							)}
							<Button
								variant="ghost"
								disabled={busy}
								onClick={() => {
									setResult(undefined);
									setTaskId("");
									setTask("");
									setLookup(false);
									setError("");
								}}
							>
								{t("New request")}
							</Button>
						</div>
					</section>
				) : copy ? (
					<CopyChat
						peer={peer}
						busy={busy}
						send={request}
						back={() => {
							setCopy(false);
							setError("");
						}}
					/>
				) : (
					<form
						className="space-y-3"
						onSubmit={(e) => {
							e.preventDefault();
							void request(lookup ? { action: "status", taskId } : { action: "send", task, watch: true });
						}}
					>
						{lookup ? (
							<Input
								required
								value={taskId}
								onChange={(e) => setTaskId(e.target.value)}
								aria-label={t("Task ID")}
								placeholder={t("Task ID")}
								maxLength={512}
								disabled={busy}
							/>
						) : (
							<Textarea
								required
								value={task}
								onChange={(e) => setTask(e.target.value)}
								aria-label={t("Remote request")}
								placeholder={t("What should this agent do?")}
								rows={4}
								maxLength={8000}
								disabled={busy}
							/>
						)}
						<div className="flex flex-wrap justify-between gap-2">
							<Button
								variant="ghost"
								disabled={busy}
								onClick={() => {
									setTask("");
									setLookup(!lookup);
									setError("");
								}}
							>
								{lookup ? t("New request") : t("Find by task ID")}
							</Button>
							{!lookup && (
								<Button
									type="button"
									variant="ghost"
									disabled={busy}
									onClick={() => {
										setCopy(true);
										setError("");
									}}
								>
									{t("Copy chat")}
								</Button>
							)}
							<Button type="submit" disabled={busy || !(lookup ? taskId : task).trim()}>
								{lookup ? t("Check status") : t("Send to agent")}
							</Button>
						</div>
					</form>
				)}
				{busy && (
					<p role="status" className="mt-2 text-xs">
						{t("Waiting for {name}…", { name: peer.name })}
					</p>
				)}
				{error && (
					<p role="alert" className="mt-2 text-sm text-destructive">
						{error}
					</p>
				)}
			</Modal>
		</>
	);
}
