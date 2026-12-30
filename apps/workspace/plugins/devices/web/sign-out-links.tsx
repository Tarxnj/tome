import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { SignOutOffersSchema, type DeviceSettings, type SignOutAction } from "@tome/shared";
import { requestData } from "@/lib/http-client";
import { useLanguage } from "@/lib/language";
import { Button } from "@/components/ui/primitives";
import { useOwnerMachines } from "./machine-network";

const endpoint = "/api/devices/sign-outs";
type Links = NonNullable<DeviceSettings["signOutLinks"]>;
type Props = {
	device: string;
	links: Links;
	enabled: boolean;
	busy: boolean;
	submit: (body: SignOutAction) => Promise<boolean>;
};

export function SignOutLinks(props: Props) {
	const { t, locale } = useLanguage();
	const [open, toggle] = useState(false);
	const { busy, enabled, submit, links } = props;
	return (
		<div className="min-w-0 basis-full text-xs text-muted-foreground">
			{links.map((link) => (
				<div key={link.id} className="flex flex-wrap items-center gap-2 py-1 [overflow-wrap:anywhere]">
					<span>
						{link.state === "linked"
							? t("Linked to {machine}", { machine: link.address })
							: t("Waiting for confirmation from {host}", { host: link.address })}
					</span>
					{link.expires !== null && (
						<span>{t("Expires {date}", { date: new Date(link.expires).toLocaleTimeString(locale) })}</span>
					)}
					{link.state === "offered" && (
						<Button
							variant="ghost"
							size="sm"
							disabled={busy}
							onClick={() => void submit({ action: "cancel", id: link.id })}
						>
							{t("Cancel offer")}
						</Button>
					)}
				</div>
			))}
			{enabled && (
				<button
					type="button"
					className="min-h-6 py-1 text-foreground underline-offset-4 hover:underline"
					aria-expanded={open}
					onClick={() => toggle(!open)}
				>
					{t("Link sign-outs")}
				</button>
			)}
			{enabled && open && <Options {...props} />}
		</div>
	);
}

function Options({ device, links, submit, busy }: Props) {
	const { t } = useLanguage();
	const machines = useOwnerMachines();
	const [selected, choose] = useState("");
	const peers = machines.data?.machines.filter((peer) => !links.some((link) => link.address === peer.id)) ?? [];
	const peer = peers.find((p) => p.accessId === selected);
	const target = peer && { machine: peer.id, accessId: peer.accessId };
	const offers = useQuery({
		queryKey: ["sign-out-offers", selected],
		enabled: !!peer?.online,
		queryFn: ({ signal }) =>
			requestData(SignOutOffersSchema, endpoint, {
				method: "POST",
				body: JSON.stringify({ ...target, action: "offers" }),
				signal,
			}),
		retry: false,
		refetchInterval: 10000,
		gcTime: 0,
	});
	return (
		<div className="mt-2 grid min-w-0 gap-2 rounded-xl bg-muted/60 p-3 leading-relaxed">
			<p>
				{t(
					"Signing out on one computer unpairs these sessions everywhere they’re linked. All linked computers must be online. Chats and permissions stay separate.",
				)}
			</p>
			{machines.data && peers.length === 0 && (
				<p>
					{machines.data.machines.length === 0
						? t("No other computers enrolled in this group.")
						: t("No more computers to link.")}
				</p>
			)}
			{peers.length > 0 && (
				<select
					className="min-w-0 max-w-full rounded-lg bg-background p-2 text-sm text-foreground"
					disabled={busy}
					value={peer ? selected : ""}
					aria-label={t("Link with computer")}
					onChange={(e) => choose(e.target.value)}
				>
					<option value="">{t("Link with computer")}</option>
					{peers.map((m) => (
						<option key={m.accessId} disabled={!m.online} value={m.accessId}>
							{m.online ? m.id : `${m.id} · ${t("Offline")}`}
						</option>
					))}
				</select>
			)}
			{machines.error || (peer && offers.error) ? (
				<p role="alert">
					{t("Could not refresh access.")}{" "}
					<button
						type="button"
						className="underline"
						onClick={() => void (machines.error ? machines.refetch() : offers.refetch())}
					>
						{t("Retry")}
					</button>
				</p>
			) : machines.isPending || (peer?.online && offers.isPending) ? (
				<p role="status">{t("Loading…")}</p>
			) : (
				peer?.online &&
				target &&
				offers.data && (
					<>
						{offers.data.offers.map((offer) => (
							<Button
								key={offer.id}
								className="max-w-full justify-self-start whitespace-normal [overflow-wrap:anywhere]"
								size="sm"
								disabled={busy}
								onClick={() => void submit({ ...target, action: "accept", device, id: offer.id })}
							>
								{t("Accept link for {name}", { name: offer.label })}
							</Button>
						))}
						<p>
							{t("Offer your device name for ten minutes. Accept in Devices on {machine}.", {
								machine: peer.id,
							})}
						</p>
						<Button
							className="justify-self-start"
							size="sm"
							variant="outline"
							disabled={busy}
							onClick={() => void submit({ ...target, action: "offer", device })}
						>
							{t("Offer link")}
						</Button>
					</>
				)
			)}
		</div>
	);
}
