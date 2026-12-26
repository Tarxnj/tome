import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Badge, Button, Input, Modal, PageShell } from "@/components/ui/primitives";
import { requestData } from "@/lib/http-client";
import { useLanguage } from "@/lib/language";
import { Type } from "typebox";
import {
	DiscordBotSchema,
	DiscordExchangeSchema,
	type DiscordBot,
	type DiscordLink,
	type ModelCatalogue,
} from "@tome/shared";
import { ChannelAccess } from "./channel-access";
import { useDiscordLabels } from "./messages";

const bots = Type.Array(DiscordBotSchema);
const messages = Type.Array(DiscordExchangeSchema);
const base = "/api/discord";
const queryKey = ["discord"];
const portal = "https://discord.com/developers/applications";

function Exchanges({ path }: { path: string }) {
	const { locale } = useLanguage();
	const t = useDiscordLabels();
	const items = useQuery({
		queryKey: ["discord", path],
		gcTime: 0,
		queryFn: ({ signal }) => requestData(messages, path, { signal }),
		refetchInterval: 5000,
	});
	if (items.error)
		return (
			<p role="alert" className="text-destructive">
				{items.error.message}
			</p>
		);
	if (!items.data?.length)
		return (
			<p role="status" className="text-muted-foreground">
				{t(items.isPending ? "loading" : "none")}
			</p>
		);
	return (
		<ol className="max-h-80 divide-y divide-border overflow-y-auto rounded-lg border border-border bg-background px-3">
			{items.data.map((item) => (
				<li key={item.id} className="space-y-2 py-3 wrap-anywhere">
					<div className="flex flex-wrap justify-between gap-1 text-xs text-muted-foreground">
						<span>
							{item.user} · {new Date(item.at).toLocaleString(locale)}
						</span>
						<Badge
							variant={
								item.state === "sent"
									? "success"
									: item.state === "thinking" || item.state === "sending"
										? "secondary"
										: "warning"
							}
						>
							{t(item.state)}
						</Badge>
					</div>
					<p className="whitespace-pre-wrap">{item.question}</p>
					{item.answer && (
						<p className="whitespace-pre-wrap border-l-2 border-border pl-3 text-muted-foreground">
							{item.answer}
						</p>
					)}
				</li>
			))}
		</ol>
	);
}
function Recent({ path }: { path: string }) {
	const t = useDiscordLabels();
	const [open, setOpen] = useState(false);
	return (
		<details className="space-y-2 text-sm" onToggle={(e) => setOpen(e.currentTarget.open)}>
			<summary className="w-fit cursor-pointer text-muted-foreground hover:text-foreground">{t("history")}</summary>
			{open && <Exchanges path={path} />}
		</details>
	);
}

type Dialog =
	| { kind: "token"; bot?: DiscordBot }
	| { kind: "remove"; bot: DiscordBot }
	| { kind: "link"; bot: DiscordBot; link?: DiscordLink }
	| { kind: "unlink"; bot: DiscordBot; link: DiscordLink };
const pathFor = (bot: DiscordBot) => `${base}/${bot.id}`;
export default function DiscordPage({ catalogue }: { catalogue: ModelCatalogue }) {
	const t = useDiscordLabels();
	const cache = useQueryClient();
	const [dialog, show] = useState<Dialog>();
	const [error, setError] = useState("");
	const [busy, setBusy] = useState(false);
	const list = useQuery({
		queryKey,
		queryFn: ({ signal }) => requestData(bots, base, { signal }),
		refetchInterval: 5000,
		gcTime: 0,
	});
	function close() {
		show(undefined);
		setError("");
	}
	async function change(url: string, method: "POST" | "PUT" | "DELETE", data?: object, headers: HeadersInit = {}) {
		if (busy) return;
		setBusy(true);
		setError("");
		try {
			const next = await requestData(bots, url, { method, headers, ...(data && { body: JSON.stringify(data) }) });
			await cache.cancelQueries({ queryKey, exact: true });
			cache.setQueryData(queryKey, next);
			close();
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : t("unavailable"));
		} finally {
			setBusy(false);
		}
	}
	const issue = error || list.error?.message;
	return (
		<PageShell
			title={t("title")}
			description={t("intro")}
			action={
				<Button disabled={busy} onClick={() => show({ kind: "token" })}>
					{t("add")}
				</Button>
			}
		>
			{!dialog && issue && (
				<p role="alert" className="text-sm text-destructive">
					{issue}
				</p>
			)}
			{list.isPending && <p role="status">{t("loading")}</p>}
			{list.data?.length === 0 && (
				<div className="space-y-2 border-t border-border pt-5">
					<h2 className="font-medium">{t("empty")}</h2>
					<p className="max-w-lg text-sm text-muted-foreground">{t("emptyHint")}</p>
					<a
						className="inline-block text-sm underline underline-offset-4"
						href={portal}
						target="_blank"
						rel="noreferrer"
					>
						{t("get")} ↗
					</a>
				</div>
			)}
			{list.data?.map((bot) => {
				const url = pathFor(bot);
				const connect = bot.state === "paused" || bot.state === "refused";
				return (
					<section key={bot.id} className="space-y-4 rounded-2xl border border-border bg-card p-4 text-sm sm:p-5">
						<header className="flex flex-wrap items-center justify-between gap-3">
							<div className="min-w-0">
								<div className="flex flex-wrap items-center gap-2">
									<h2 className="wrap-anywhere text-base font-semibold">{bot.name}</h2>
									<Badge
										variant={
											bot.state === "online"
												? "success"
												: bot.state === "refused"
													? "destructive"
													: "secondary"
										}
									>
										{t(bot.state)}
									</Badge>
								</div>
								<a
									className="mt-1 inline-block text-xs text-muted-foreground underline underline-offset-4 hover:text-foreground"
									href={
										"https://discord.com/oauth2/authorize?scope=bot&permissions=274877975552&client_id=" +
										bot.id
									}
									target="_blank"
									rel="noreferrer"
								>
									{t("invite")} ↗
								</a>
							</div>
							<Button size="sm" variant="outline" disabled={busy} onClick={() => show({ kind: "link", bot })}>
								{t("link")}
							</Button>
						</header>
						{!bot.links.length && <p className="text-muted-foreground">{t("closed")}</p>}
						{bot.links.map((link) => (
							<article key={link.channel} className="space-y-3 border-t border-border pt-4">
								<div className="flex flex-wrap items-center justify-between gap-2">
									<div className="min-w-0 wrap-anywhere">
										<h3 className="font-medium">
											<span className="text-muted-foreground">{link.server} / </span>#{link.name}
										</h3>
										<p className="mt-1 text-xs text-muted-foreground">
											{t("who", { users: link.users.length, roles: link.roles.length })} · {link.provider} /{" "}
											{link.model}
										</p>
									</div>
									<div className="flex flex-wrap gap-1">
										<Button
											size="sm"
											variant="outline"
											disabled={busy}
											onClick={() => show({ kind: "link", bot, link })}
										>
											{t("edit")}
										</Button>
										<Button
											size="sm"
											variant="ghost"
											disabled={busy}
											onClick={() => show({ kind: "unlink", bot, link })}
										>
											{t("unlink")}
										</Button>
									</div>
								</div>
								<Recent path={`${url}/links/${link.channel}`} />
							</article>
						))}
						<details className="space-y-2 border-t border-border pt-3">
							<summary className="w-fit cursor-pointer text-muted-foreground hover:text-foreground">
								{t("more")}
							</summary>
							<div className="flex flex-wrap items-center gap-2">
								<Button
									size="sm"
									variant="outline"
									disabled={busy}
									onClick={() => void change(url, "PUT", { paused: !connect })}
								>
									{t(bot.state === "refused" ? "retry" : connect ? "resume" : "pause")}
								</Button>
								<Button size="sm" variant="ghost" disabled={busy} onClick={() => show({ kind: "token", bot })}>
									{t("change")}
								</Button>
								<Button
									size="sm"
									variant="ghost"
									className="text-destructive"
									disabled={busy}
									onClick={() => show({ kind: "remove", bot })}
								>
									{t("remove")}
								</Button>
							</div>
						</details>
					</section>
				);
			})}
			<p className="max-w-lg text-xs leading-5 text-muted-foreground">{t("isolation")}</p>
			{dialog?.kind === "link" && (
				<ChannelAccess
					url={pathFor(dialog.bot)}
					link={dialog.link}
					linked={new Set(list.data?.flatMap((item) => item.links.map((link) => link.channel)))}
					catalogue={catalogue}
					busy={busy}
					error={error}
					close={close}
					submit={(channel, access) =>
						void change(`${pathFor(dialog.bot)}/links/${channel}`, "PUT", access, {
							[dialog.link ? "If-Match" : "If-None-Match"]: "*",
						})
					}
				/>
			)}
			{dialog?.kind === "token" && (
				<Modal
					open
					title={t(dialog.bot ? "change" : "add")}
					description={t("secret")}
					onOpenChange={(open) => {
						if (!open && !busy) close();
					}}
				>
					<form
						autoComplete="off"
						className="space-y-4 text-sm"
						onSubmit={(event) => {
							event.preventDefault();
							const token = String(new FormData(event.currentTarget).get("token")).trim();
							event.currentTarget.reset();
							if (token)
								void change(dialog.bot ? pathFor(dialog.bot) : base, dialog.bot ? "PUT" : "POST", { token });
						}}
					>
						<label htmlFor="discord-token" className="grid gap-2">
							{t("token")}
							<Input
								id="discord-token"
								name="token"
								type="password"
								autoComplete="off"
								spellCheck={false}
								maxLength={256}
								required
								disabled={busy}
							/>
						</label>
						{error && (
							<p role="alert" className="text-destructive">
								{error}
							</p>
						)}
						<div className="flex flex-wrap justify-end gap-2">
							<Button variant="ghost" onClick={close} disabled={busy}>
								{t("cancel")}
							</Button>
							<Button type="submit" disabled={busy}>
								{t(busy ? "busy" : dialog.bot ? "change" : "verify")}
							</Button>
						</div>
					</form>
				</Modal>
			)}
			{(dialog?.kind === "remove" || dialog?.kind === "unlink") && (
				<Modal
					open
					title={t(dialog.kind === "remove" ? "drop" : "detach")}
					description={t(dialog.kind === "remove" ? "forget" : "detachHint")}
					onOpenChange={(open) => {
						if (!open && !busy) close();
					}}
				>
					{error && (
						<p role="alert" className="text-destructive">
							{error}
						</p>
					)}
					<div className="flex flex-wrap justify-end gap-2">
						<Button variant="ghost" onClick={close} disabled={busy}>
							{t("cancel")}
						</Button>
						<Button
							variant="destructive"
							disabled={busy}
							onClick={() =>
								void change(
									pathFor(dialog.bot) + (dialog.kind === "remove" ? "" : `/links/${dialog.link.channel}`),
									"DELETE",
								)
							}
						>
							{t(dialog.kind)}
						</Button>
					</div>
				</Modal>
			)}
		</PageShell>
	);
}
