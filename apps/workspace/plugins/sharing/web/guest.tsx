import { GuestAgent, SharedMessages } from "./guest-agent";
import { SharedResource } from "./shared-resource";
import type { GuestDiscussion } from "@tome/shared";
import { lazy, Suspense, useEffect, useState, useRef } from "react";
import { Discussion } from "./discussion";

const GuestPreview = lazy(() => import("./guest-preview"));
const Notes = lazy(() => import("../../notes/web/notes"));
const channel = new URLSearchParams(location.search).get("discussion");
const path = `/api${location.pathname}${channel ? `/in/${encodeURIComponent(channel)}` : ""}`;
let token = location.hash.slice(1);
history.replaceState(null, "", location.pathname + location.search);

export function Guest() {
	const [selected, setTab] = useState("Discussion");
	const [invited, setInvited] = useState(Boolean(token));
	const [feed, setFeed] = useState<GuestDiscussion>();
	const [error, setError] = useState("");
	const [ended, setEnded] = useState(false);
	const [joining, setJoining] = useState(false);
	const refresh = useRef<() => void>(() => {});

	useEffect(() => {
		if (invited || ended) return;
		let controller: AbortController | undefined;
		let timer: number;
		async function read() {
			controller?.abort();
			window.clearTimeout(timer);
			if (document.hidden) return;
			controller = new AbortController();
			const { signal } = controller;
			try {
				const response = await fetch(path, { signal });
				if (response.status === 401) {
					setEnded(true);
					setFeed(undefined);
					return;
				}
				if (!response.ok) throw new Error();
				const result: GuestDiscussion = await response.json();
				if (signal.aborted) return;
				setFeed(result);
				setTab((current) =>
					(current === "Agent" && !result.canSteer) || (current === "Preview" && !result.preview)
						? "Discussion"
						: current,
				);
				setError("");
			} catch {
				if (!signal.aborted) setError("Reconnecting…");
			}
			if (!signal.aborted) timer = window.setTimeout(read, 3000);
		}
		refresh.current = () => void read();
		document.addEventListener("visibilitychange", read);
		void read();
		return () => {
			document.removeEventListener("visibilitychange", read);
			refresh.current = () => {};
			controller?.abort();
			window.clearTimeout(timer);
		};
	}, [invited, ended]);
	async function join() {
		setJoining(true);
		try {
			const response = await fetch(`${path}/join`, { method: "POST", body: JSON.stringify({ token }) });
			if (response.status === 401) {
				setEnded(true);
				return;
			}
			if (!response.ok) throw new Error();
			token = "";
			setError("");
			setInvited(false);
		} catch {
			setError("Could not connect. Try again.");
		} finally {
			setJoining(false);
		}
	}
	async function send(to: "messages" | "agent", data: unknown) {
		const response = await fetch(`${path}/${to}`, { method: "POST", body: JSON.stringify(data) });
		if (response.status === 401) setEnded(true);
		if (!response.ok) throw new Error((await response.json()).error);
		refresh.current();
	}
	const tabs = ["Discussion", ...(feed?.canSteer ? ["Agent"] : []), ...(feed?.preview ? ["Preview"] : [])];

	const stopRunId = feed?.work?.active && feed.work.canStop ? feed.work.runId : undefined;
	return (
		<main className="mx-auto flex h-dvh max-w-2xl flex-col bg-background pb-[env(safe-area-inset-bottom)] text-foreground sm:border-x sm:border-border">
			<header className="flex items-center justify-between gap-3 border-b border-border px-5 py-4">
				<h1 className="shrink-0 text-sm font-semibold">Shared discussion</h1>
				{feed && (
					<span className="truncate text-xs text-muted-foreground">
						{feed.name} · {feed.role}
					</span>
				)}
			</header>
			{error && !ended && (
				<p className="p-3 text-center text-sm" role="status">
					{error}
				</p>
			)}
			{ended ? (
				<p className="m-auto p-6 text-center" role="alert">
					Access ended. Ask the owner for a new invitation.
				</p>
			) : invited ? (
				<section className="m-auto max-w-sm p-6 text-center">
					<h2 className="text-xl font-semibold">Join this discussion?</h2>
					<p className="my-4 text-sm leading-relaxed text-muted-foreground">
						This invitation works once. Join in the browser you want to use. Access lasts up to seven days. People
						here can see when you are present and which shared posts you have seen.
					</p>
					<button
						className="rounded-lg bg-primary px-4 py-2 text-sm text-primary-foreground"
						type="button"
						disabled={joining}
						onClick={() => void join()}
					>
						Join discussion
					</button>
				</section>
			) : feed ? (
				<>
					{feed.discussions && (
						<select
							aria-label="Shared discussion"
							className="rounded-md border border-border bg-background p-2 w-full"
							value={channel ?? ""}
							onChange={(e) => {
								location.href =
									location.pathname +
									(e.target.value ? `?discussion=${encodeURIComponent(e.target.value)}` : "");
							}}
						>
							{feed.discussions.map((d) => (
								<option key={d.id} value={d.id}>
									{d.name || "Untitled discussion"}
								</option>
							))}
						</select>
					)}
					{tabs.length > 1 && (
						<nav className="flex gap-1 border-b border-border p-2" aria-label="Shared session">
							{tabs.map((name) => (
								<button
									key={name}
									type="button"
									aria-pressed={selected === name}
									className="flex-1 text-sm font-medium rounded-lg px-2 py-2 aria-pressed:bg-muted text-muted-foreground aria-pressed:text-foreground"
									onClick={() => setTab(name)}
								>
									{name}
								</button>
							))}
						</nav>
					)}
					{feed.work && selected !== "Preview" && (
						<div className="flex items-center justify-between px-4 py-2 text-xs text-muted-foreground">
							{feed.work.active ? "Task in progress" : "No active task"}
							{stopRunId && (
								<button
									type="button"
									className="rounded-md border px-3 py-1"
									onClick={async () => {
										try {
											const result = await fetch(`${path}/stop?runId=${encodeURIComponent(stopRunId)}`, {
												method: "POST",
											});
											if (!result.ok) throw new Error();
											refresh.current();
										} catch {
											setError("Could not stop this task.");
										}
									}}
								>
									Stop task
								</button>
							)}
						</div>
					)}
					{feed.preview && selected === "Preview" && (
						<Suspense fallback={<p>Loading preview…</p>}>
							<GuestPreview
								key={feed.preview.id}
								path={`${path}/preview/${feed.preview.id}`}
								access={feed.preview.access}
							/>
						</Suspense>
					)}
					{feed.canSteer && (
						<div className={selected === "Agent" ? "flex min-h-0 flex-1 flex-col" : "hidden"}>
							<GuestAgent feed={feed} submit={(request) => send("agent", request)} />
						</div>
					)}
					<div className={selected === "Discussion" ? "flex min-h-0 flex-1 flex-col overflow-auto" : "hidden"}>
						{feed.resources?.map((resource) => (
							<SharedResource
								key={`${resource.extension}/${resource.id}/${resource.kind}/${resource.access}`}
								path={path}
								resource={resource}
							/>
						))}
						{feed.files?.length ? (
							<section
								className="max-h-32 overflow-y-auto border-b border-border px-4 py-2 text-sm"
								aria-label="Shared files"
							>
								{feed.files.map((file) => (
									<a
										key={file.id}
										className="block truncate py-1 underline"
										href={`${path}/files/${file.id}`}
										download={file.filename}
									>
										Download {file.filename}
									</a>
								))}
							</section>
						) : null}
						{feed.hasNotes && (
							<details className="max-h-[45vh] shrink-0 overflow-auto rounded-lg border border-border p-3 text-sm">
								<summary className="cursor-pointer">Shared notes</summary>
								<Suspense fallback={null}>
									<Notes path={`${path}/notes`} guest />
								</Suspense>
							</details>
						)}
						{feed.messages && !feed.canSteer && (
							<details className="max-h-[40vh] shrink-0 overflow-auto rounded-lg border border-border p-3 text-sm">
								<summary className="cursor-pointer">
									{feed.history === "answers" ? "Shared replies" : "Shared messages"}
								</summary>
								<SharedMessages messages={feed.messages} />
							</details>
						)}
						<Discussion
							report={async (through, signal) => {
								const response = await fetch(`${path}/presence`, {
									method: "POST",
									body: JSON.stringify({ through }),
									signal,
								});
								if (!response.ok) throw new Error("Discussion unavailable");
								return response.json();
							}}
							posts={feed.posts}
							{...(feed.role === "collaborator" && { send: (body, nonce) => send("messages", { body, nonce }) })}
						/>
					</div>
				</>
			) : null}
		</main>
	);
}
