import { useLabels } from "@/lib/language";
import { TomeMark } from "@/components/tome-mark";
import { SharedResource } from "./shared-resource";
import type { GuestDiscussion } from "@tome/shared";
import { lazy, Suspense, useCallback, useEffect, useState, useRef } from "react";
import { Discussion, SharedMessages } from "./discussion";

const GuestAgent = lazy(() => import("./guest-agent"));
const GuestManagement = lazy(() =>
	import("./sharing-management").then(({ GuestManagement }) => ({ default: GuestManagement })),
);
const team = new URLSearchParams(location.search).get("team") === "1";
const guestWait = "wait=3";
const GuestPreview = lazy(() => import("./guest-preview"));
const Notes = lazy(() => import("../../notes/web/notes"));
const channel = new URLSearchParams(location.search).get("discussion");
const path = `/api${location.pathname}${channel ? `/in/${encodeURIComponent(channel)}` : ""}`;
let token = location.hash.slice(1);
history.replaceState(null, "", location.pathname + location.search);

export function Guest() {
	const t = useLabels();

	const [selected, setTab] = useState<"Discussion" | "Agent" | "Preview">("Discussion");
	const [invited, setInvited] = useState(Boolean(token));
	const [feed, setFeed] = useState<GuestDiscussion>();
	const [error, setError] = useState<"" | "Reconnecting…" | "Could not connect. Try again.">("");
	const [ended, setEnded] = useState(false);
	const [joining, setJoining] = useState(false);
	const [name, setName] = useState("");
	const [nameError, setNameError] = useState(false);
	const refresh = useRef<() => void>(() => {});
	const leaveDiscussion = useCallback(() => {
		setFeed(undefined);
		// Losing an inherited discussion can leave the original invitation active.
		if (channel) location.replace(location.pathname);
		else setEnded(true);
	}, []);

	useEffect(() => {
		if (invited || ended) return;
		let controller: AbortController | undefined;
		let timer: number;
		let etag: string | null = null;
		async function read() {
			controller?.abort();
			window.clearTimeout(timer);
			if (document.hidden) return;
			controller = new AbortController();
			const { signal } = controller;
			let nextRead = 3000;
			try {
				const response = await fetch(path, {
					signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]),
					cache: "no-store",
					headers: { Prefer: guestWait, ...(etag && { "If-None-Match": etag }) },
				});
				if (signal.aborted) return;
				if (response.status === 401) {
					leaveDiscussion();
					return;
				}
				if (!response.ok && !(etag && response.status === 304)) throw new Error();
				// Some browsers expose a revalidated response as 200 with the original tag.
				const nextTag = response.headers.get("etag");
				if (response.ok && (!etag || nextTag !== etag)) {
					const result: GuestDiscussion = await response.json();
					if (signal.aborted) return;
					etag = nextTag;
					setFeed(result);
					setTab((current) =>
						(current === "Agent" && !result.canSteer) || (current === "Preview" && !result.preview)
							? "Discussion"
							: current,
					);
				}
				if (etag && response.headers.get("Preference-Applied") === guestWait) nextRead = 100;
				setError("");
			} catch {
				if (!signal.aborted) setError("Reconnecting…");
			}
			if (!signal.aborted) timer = window.setTimeout(read, nextRead);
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
	}, [invited, ended, leaveDiscussion]);
	async function join() {
		setJoining(true);
		try {
			const response = await fetch(`${path}/join`, {
				method: "POST",
				body: JSON.stringify({ token, ...(team && { name: name.trim() }) }),
			});
			if (team && (response.status === 409 || response.status === 400)) {
				setNameError(true);
				return;
			}
			if (response.status === 401) {
				setEnded(true);
				return;
			}
			if (!response.ok) throw new Error();
			const joined: unknown = await response.json();
			token = "";
			if (
				joined &&
				typeof joined === "object" &&
				"path" in joined &&
				typeof joined.path === "string" &&
				/^\/share\/[a-f0-9-]{36}$/.test(joined.path)
			) {
				location.replace(joined.path);
				return;
			}
			setError("");
			setInvited(false);
		} catch {
			setError("Could not connect. Try again.");
		} finally {
			setJoining(false);
		}
	}
	async function send(to: "messages" | "agent" | "agent/withdraw", data: unknown) {
		const response = await fetch(`${path}/${to}`, { method: "POST", body: JSON.stringify(data) });
		if (response.status === 401) leaveDiscussion();
		if (!response.ok) throw new Error((await response.json()).error);
		refresh.current();
	}
	const tabs: (typeof selected)[] = ["Discussion"];
	if (feed?.canSteer) tabs.push("Agent");
	if (feed?.preview) tabs.push("Preview");

	const stopRunId = feed?.work?.active && feed.work.canStop ? feed.work.runId : undefined;
	return (
		<main className="mx-auto flex h-dvh max-w-2xl flex-col overflow-y-auto bg-background pt-[env(safe-area-inset-top)] pe-[env(safe-area-inset-right)] pb-[env(safe-area-inset-bottom)] ps-[env(safe-area-inset-left)] text-foreground sm:border-x sm:border-border">
			<header className="flex items-center justify-between gap-3 border-b border-border px-5 py-4">
				<h1 className="flex shrink-0 items-center gap-2 text-sm font-semibold">
					<TomeMark size={19} />
					{feed && !ended ? t(feed.resourceOnly ? "Shared item" : "Shared discussion") : "tome"}
				</h1>
				{feed && !ended && (
					<span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
						<bdi className="truncate">{feed.name}</bdi>
						<span>·</span>
						<span>{t(feed.role === "collaborator" ? "Collaborator" : "Viewer")}</span>
					</span>
				)}
			</header>
			{error && !ended && (
				<p className="p-3 text-center text-sm" role="status">
					{t(error)}
				</p>
			)}
			{ended ? (
				<p className="m-auto p-6 text-center" role="alert">
					{t("Access ended. Ask the owner for a new invitation.")}
				</p>
			) : invited ? (
				<section className="m-auto w-full max-w-sm px-7 py-8">
					<h2 className="text-2xl font-semibold tracking-tight">{t("Join this discussion?")}</h2>
					<p className="mt-3 text-sm leading-relaxed text-muted-foreground">
						{t(
							team
								? "Choose a name for your session on this device."
								: "This invitation can be used once in this browser.",
						)}
					</p>
					<p className="mt-3 mb-6 text-sm leading-relaxed text-muted-foreground">
						{t("Others can see when you’re here and which shared posts you’ve read.")}
					</p>
					{team && (
						<label className="mb-4 grid gap-1 text-sm">
							{t("Your name")}
							<input
								maxLength={48}
								className="rounded-xl border border-border bg-background px-3 py-2"
								value={name}
								onChange={(e) => {
									setName(e.target.value);
									setNameError(false);
								}}
							/>
							{nameError && <span role="alert">{t("Choose another name and try again.")}</span>}
						</label>
					)}
					<button
						className="min-h-11 w-full rounded-xl bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50"
						type="button"
						disabled={joining || (team && !name.trim())}
						onClick={() => void join()}
					>
						{t("Join discussion")}
					</button>
				</section>
			) : feed ? (
				<>
					{feed.canManage && (
						<Suspense fallback={null}>
							<div className="px-4 border-b border-border max-h-[60vh] overflow-y-auto shrink-0">
								<GuestManagement path={path} refresh={() => refresh.current()} />
							</div>
						</Suspense>
					)}
					{feed.discussions && (
						<select
							aria-label={t("Shared discussion")}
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
									{d.name || t("Untitled discussion")}
								</option>
							))}
						</select>
					)}
					{tabs.length > 1 && (
						<nav className="flex gap-1 border-b border-border p-2" aria-label={t("Shared session")}>
							{tabs.map((name) => (
								<button
									key={name}
									type="button"
									aria-pressed={selected === name}
									className="min-h-10 flex-1 text-sm font-medium rounded-lg px-2 py-2 aria-pressed:bg-muted text-muted-foreground aria-pressed:text-foreground"
									onClick={() => setTab(name)}
								>
									{t(name)}
								</button>
							))}
						</nav>
					)}
					{feed.work && selected !== "Preview" && (
						<div className="flex items-center justify-between px-4 py-2 text-xs text-muted-foreground">
							{feed.work.active ? t("Task in progress") : t("No active task")}
							{stopRunId && <StopTask key={stopRunId} id={stopRunId} refresh={refresh.current} />}
						</div>
					)}
					{feed.preview && selected === "Preview" && (
						<Suspense fallback={<p>{t("Loading preview…")}</p>}>
							<GuestPreview
								key={feed.preview.id}
								path={`${path}/preview/${feed.preview.id}`}
								access={feed.preview.access}
							/>
						</Suspense>
					)}
					{feed.canSteer && (
						<div className={selected === "Agent" ? "flex min-h-0 flex-1 flex-col" : "hidden"}>
							<Suspense
								fallback={
									<p role="status" className="p-4 text-sm text-muted-foreground">
										{t("Loading agent…")}
									</p>
								}
							>
								<GuestAgent
									feed={feed}
									submit={(request) => send("agent", request)}
									withdraw={(nonce) => send("agent/withdraw", { nonce })}
								/>
							</Suspense>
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
								aria-label={t("Shared files")}
							>
								{feed.files.map((file) => (
									<a
										key={file.id}
										className="block truncate py-1 underline"
										href={`${path}/files/${file.id}`}
										download={file.filename}
										target="_blank"
										rel="noopener noreferrer"
									>
										{t("Download {file}", { file: file.filename })}
									</a>
								))}
							</section>
						) : null}
						{feed.hasNotes && (
							<details className="max-h-[45vh] shrink-0 overflow-auto rounded-lg border border-border p-3 text-sm">
								<summary className="cursor-pointer">{t("Shared notes")}</summary>
								<Suspense fallback={null}>
									<Notes path={`${path}/notes`} guest />
								</Suspense>
							</details>
						)}
						{feed.messages && !feed.canSteer && (
							<details className="max-h-[40vh] shrink-0 overflow-auto rounded-lg border border-border p-3 text-sm">
								<summary className="cursor-pointer">
									{feed.history === "answers" ? t("Shared replies") : t("Shared messages")}
								</summary>
								<SharedMessages messages={feed.messages} />
							</details>
						)}
						{!feed.resourceOnly && (
							<Discussion
								report={async (through, signal) => {
									const response = await fetch(`${path}/presence`, {
										method: "POST",
										body: JSON.stringify({ through }),
										signal,
									});
									if (!response.ok) throw new Error(t("Discussion unavailable"));
									return response.json();
								}}
								posts={feed.posts}
								{...(feed.role === "collaborator" && {
									send: (body, nonce) => send("messages", { body, nonce }),
								})}
							/>
						)}
					</div>
				</>
			) : null}
		</main>
	);
}

function StopTask({ id, refresh }: { id: string; refresh: () => void }) {
	const t = useLabels();

	const [state, setState] = useState<"ready" | "pending" | "failed">("ready");
	async function stop() {
		setState("pending");
		try {
			const response = await fetch(`${path}/stop?runId=${encodeURIComponent(id)}`, { method: "POST" });
			if (!response.ok) throw new Error();
			refresh();
		} catch {
			setState("failed");
		}
	}
	return (
		<div className="flex flex-wrap items-center justify-end gap-2">
			{state === "failed" && <span role="alert">{t("Could not stop this task.")}</span>}
			<button
				type="button"
				aria-label={t("Stop task")}
				className="rounded-md border px-3 py-2 disabled:opacity-60"
				disabled={state === "pending"}
				onClick={stop}
			>
				{state === "pending" ? t("Stopping…") : t("Stop task")}
			</button>
		</div>
	);
}
