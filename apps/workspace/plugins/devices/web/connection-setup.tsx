import { useLabels } from "@/lib/language";
import { useQuery } from "@tanstack/react-query";
import { Type } from "typebox";
import type { ReactNode } from "react";
import { Button, buttonVariants } from "@/components/ui/primitives";
import { requestData } from "@/lib/http-client";
import { CopyButton } from "@/components/copy-button";

const Programs = Type.Object({ tailscale: Type.Boolean(), cloudflared: Type.Boolean() });
const installers = {
	tailscale: { name: "Tailscale", href: "https://tailscale.com/download" },
	cloudflared: {
		name: "cloudflared",
		href: "https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/downloads/",
	},
};

export function GetProgram({ program }: { program: keyof typeof installers }) {
	const t = useLabels();
	const { name, href } = installers[program];
	return (
		<a href={href} target="_blank" rel="noreferrer" className={buttonVariants({ variant: "outline", size: "sm" })}>
			{t("Get")} {name}
		</a>
	);
}

export function ProgramCheck({ program, children }: { program: keyof typeof installers; children: ReactNode }) {
	const t = useLabels();

	const { data, error, isFetching, refetch } = useQuery({
		queryKey: ["device-programs"],
		queryFn: ({ signal }) => requestData(Programs, "/api/devices/programs", { signal }),
		retry: false,
	});
	const { name } = installers[program];
	if (isFetching && !data)
		return (
			<p role="status" className="py-3 text-sm text-muted-foreground">
				{t("Checking this computer…")}
			</p>
		);
	if (!error && data?.[program]) return children;
	return (
		<div className="space-y-3 py-3 text-sm">
			{error ? (
				<p role="alert" className="text-destructive">
					{error.message}
				</p>
			) : (
				<p className="text-muted-foreground">
					{t("tome can’t find the")} {name} {t("command on this computer.")}{" "}
					{program === "tailscale"
						? t("Install Tailscale with its command line tools and sign in on both devices.")
						: t("Install cloudflared to create a temporary link.")}
				</p>
			)}
			<div className="flex flex-wrap gap-2">
				{!error && <GetProgram program={program} />}
				<Button variant="ghost" size="sm" disabled={isFetching} onClick={() => void refetch()}>
					{isFetching ? t("Checking…") : t("Check again")}
				</Button>
			</div>
		</div>
	);
}

const phoneExample = "TOME_PHONE_EMAIL=you@example.org tome";

export function OtherConnections({ temporary }: { temporary: boolean }) {
	const t = useLabels();

	return (
		<div className="space-y-4 py-3 text-sm text-muted-foreground">
			{temporary && <p>{t("The test link has closed. Restart the host for a new address.")}</p>}
			<details>
				<summary className="cursor-pointer text-foreground">{t("Use an existing private address")}</summary>
				<p className="mt-2">
					{t("Forward HTTPS and WebSockets to the phone listener at")} <code>127.0.0.1:4189</code>
					{t(". Keep the desktop port private.")}
				</p>
				<p className="mt-2">
					{t("Set")} <code>TOME_PHONE_ORIGIN</code>{" "}
					{t("to the protected HTTPS address, restart tome and return here to scan the QR code.")}
				</p>
			</details>
			<details>
				<summary className="cursor-pointer text-foreground">{t("Set up tome Tunnel")}</summary>
				<ol className="mt-2 list-decimal space-y-2 pl-4">
					<li>
						{t("Ask your gateway operator for the workspace address, gateway address and a one-time invitation.")}
					</li>
					<li>
						{t("Set")} <code>TOME_PHONE_ORIGIN</code> {t("and")} <code>TOME_RELAY_GATEWAY</code>{" "}
						{t("on this host. Set")} <code>TOME_PHONE_CERT</code> {t("and")} <code>TOME_PHONE_KEY</code>{" "}
						{t("to the certificate and key paths.")}
					</li>
					<li>
						{t("Restart tome and return here to enter the invitation. Keep the private key on this computer.")}
					</li>
				</ol>
			</details>
			<details>
				<summary className="cursor-pointer text-foreground">{t("Try a temporary phone link")}</summary>
				<p className="mt-2">
					{t(
						"Use only test data. Cloudflare can read traffic. Install cloudflared 2026.9.2 or newer on this computer. Restart the host in a terminal, replacing the example email with yours.",
					)}
				</p>
				<div className="my-2 flex items-center gap-2">
					<code className="min-w-0 break-all text-xs">{phoneExample}</code>
					<CopyButton text={phoneExample} label={t("Copy example command")} compact />
				</div>
				<p>
					{t(
						"Scan the QR code and verify your email on the phone. Choose Get pairing code here. Stopping the host closes the link.",
					)}
				</p>
			</details>
		</div>
	);
}
