import { useState } from "react";
import { Button, Input, Modal, Switch } from "@/components/ui/primitives";
import { requestData } from "@/lib/http-client";
import { useQuery } from "@tanstack/react-query";
import { Type } from "typebox";
import {
	DiscordPlaceSchema,
	DiscordGrantSchema,
	trySchema,
	type DiscordLink,
	type DiscordGrant,
	type ModelCatalogue,
} from "@tome/shared";
import { useDiscordLabels } from "./messages";

const placeList = Type.Array(DiscordPlaceSchema);
const select = "h-9 min-w-0 max-w-full rounded-md border border-input bg-card px-2 text-sm";
const unique = (text: string) => [...new Set(text.split(/[,\s]+/).filter(Boolean))];
type Props = {
	url: string;
	link: DiscordLink | undefined;
	linked: ReadonlySet<string>;
	catalogue: ModelCatalogue;
	busy: boolean;
	error: string;
	close: () => void;
	submit: (channel: string, grant: DiscordGrant) => void;
};
export function ChannelAccess({ url, link, linked, catalogue, busy, error, close, submit }: Props) {
	const t = useDiscordLabels();
	const [guild, chooseGuild] = useState(link?.guild ?? "");
	const [channel, chooseChannel] = useState(link?.channel ?? "");
	const [users, setUsers] = useState(link?.users.join(", ") ?? "");
	const [roles, setRoles] = useState(link?.roles.join(", ") ?? "");
	const [choice, selectModel] = useState({
		provider: link?.provider ?? catalogue.defaultProvider,
		model: link?.model ?? catalogue.defaultModel,
	});
	const { provider, model } = choice;
	const models = catalogue.connections
		.filter((c) => c.ready)
		.flatMap((c) =>
			c.models.map((option) => ({ provider: c.id, model: option.id, name: option.label, group: c.label })),
		);
	const index = models.findIndex((item) => item.provider === provider && item.model === model);
	const [threads, allowThreads] = useState(link?.threads ?? false);
	const servers = useQuery({
		queryKey: ["discord", url, "guilds"],
		enabled: !link,
		queryFn: ({ signal }) => requestData(placeList, `${url}/guilds`, { signal }),
	});
	const channels = useQuery({
		queryKey: ["discord", url, "channels", guild],
		enabled: !!guild && !link,
		queryFn: ({ signal }) => requestData(placeList, `${url}/guilds/${guild}/channels`, { signal }),
	});
	const ids = { users: unique(users), roles: unique(roles) };
	const grant = trySchema(DiscordGrantSchema, { guild, threads, provider, model, ...ids });
	const alert = error || servers.error?.message || channels.error?.message;
	const canSave =
		index >= 0 &&
		channel &&
		(link || !linked.has(channel)) &&
		grant.success &&
		ids.users.length + ids.roles.length > 0;
	return (
		<Modal
			open
			title={t(link ? "edit" : "link")}
			description={t("scope")}
			onOpenChange={(open) => {
				if (!open && !busy) close();
			}}
		>
			<form
				className="grid min-w-0 gap-4 text-sm"
				onSubmit={(event) => {
					event.preventDefault();
					if (canSave && !busy && grant.success) submit(channel, grant.data);
				}}
			>
				{link ? (
					<div className="wrap-anywhere font-medium">
						{link.server} / #{link.name}
					</div>
				) : (
					<>
						<div className="grid min-w-0 gap-3 sm:grid-cols-2">
							<label className="grid gap-1.5">
								{t("server")}
								<select
									className={select}
									disabled={busy}
									value={guild}
									onChange={(e) => {
										chooseGuild(e.target.value);
										chooseChannel("");
									}}
								>
									<option value="">{t(servers.isPending ? "loading" : "choose")}</option>
									{servers.data?.map((item) => (
										<option key={item.id} value={item.id}>
											{item.name}
										</option>
									))}
								</select>
							</label>
							<label className="grid gap-1.5">
								{t("channel")}
								<select
									className={select}
									disabled={busy || !guild}
									value={channel}
									onChange={(e) => chooseChannel(e.target.value)}
								>
									<option value="">{t(guild && channels.isPending ? "loading" : "choose")}</option>
									{channels.data?.map((item) => (
										<option key={item.id} value={item.id} disabled={linked.has(item.id)}>
											#{item.name}
											{linked.has(item.id) && ` · ${t("linked")}`}
										</option>
									))}
								</select>
							</label>
						</div>
						{servers.data?.length === 0 && <p className="text-muted-foreground">{t("noServers")}</p>}
						<div className="flex items-center gap-3 text-xs text-muted-foreground">
							<p className="grow">{t("permissions")}</p>
							<Button
								size="sm"
								variant="outline"
								disabled={busy || servers.isFetching || channels.isFetching}
								onClick={() => {
									void servers.refetch();
									if (guild) void channels.refetch();
								}}
							>
								{t("refresh")}
							</Button>
						</div>
					</>
				)}
				<p className="text-sm text-muted-foreground">{t("numbers")}</p>
				<label htmlFor="discord-users" className="grid gap-1.5">
					{t("users")}
					<Input
						id="discord-users"
						disabled={busy}
						autoComplete="off"
						maxLength={800}
						value={users}
						onChange={(e) => setUsers(e.target.value)}
					/>
				</label>
				<label htmlFor="discord-roles" className="grid gap-1.5">
					{t("roles")}
					<Input
						id="discord-roles"
						disabled={busy}
						autoComplete="off"
						maxLength={800}
						value={roles}
						onChange={(e) => setRoles(e.target.value)}
					/>
				</label>
				{guild && model && provider && !grant.success && (
					<p role="alert" className="text-destructive">
						{t("invalid")}
					</p>
				)}
				<div className="flex items-center justify-between gap-3">
					<span>{t("threads")}</span>
					<Switch disabled={busy} checked={threads} onCheckedChange={allowThreads} ariaLabel={t("threads")} />
				</div>
				<label className="grid gap-1.5">
					{t("replyModel")}
					<select
						className={select}
						disabled={busy}
						value={index}
						onChange={(event) => {
							const picked = models[Number(event.target.value)];
							if (picked) selectModel({ provider: picked.provider, model: picked.model });
						}}
					>
						<option value={-1} disabled>
							{t("choose")}
						</option>
						{models.map(({ provider, model, name, group }, i) => (
							<option key={JSON.stringify([provider, model])} value={i}>
								{name} · {group}
							</option>
						))}
					</select>
				</label>
				<p className="wrap-anywhere text-xs text-muted-foreground">
					{index >= 0 ? t("model", { model: `${provider} / ${model}` }) : t("needModel")}
				</p>
				{alert && (
					<p role="alert" className="text-destructive">
						{alert}
					</p>
				)}
				<div className="flex flex-wrap justify-end gap-2">
					<Button disabled={busy} variant="ghost" onClick={close}>
						{t("cancel")}
					</Button>
					<Button type="submit" disabled={busy || !canSave}>
						{t(busy ? "busy" : link ? "save" : "link")}
					</Button>
				</div>
			</form>
		</Modal>
	);
}
