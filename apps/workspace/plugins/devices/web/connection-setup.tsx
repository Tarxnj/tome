import { useLabels } from "@/lib/language";
import { useQuery } from "@tanstack/react-query";
import { Type } from "typebox";
import type { ReactNode } from "react";
import { Button, buttonVariants } from "@/components/ui/primitives";
import { requestData } from "@/lib/http-client";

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
			{t("Get {name}", { name })}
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
	if (isFetching && !data)
		return (
			<p role="status" className="p-4 text-sm text-muted-foreground">
				{t("Checking this computer…")}
			</p>
		);
	if (!error && data?.[program]) return children;
	return (
		<div className="flex flex-wrap items-center justify-between gap-3 p-4 text-sm">
			{error ? (
				<p role="alert" className="text-destructive">
					{error.message}
				</p>
			) : (
				<p className="min-w-0 flex-1 basis-64 text-muted-foreground">
					{program === "tailscale"
						? t("Install Tailscale with its command line tools and sign in on both devices.")
						: t("Install cloudflared to create a temporary link.")}
				</p>
			)}
			<div className="flex flex-wrap gap-2">
				{!error && <GetProgram program={program} />}
				<Button variant="ghost" size="sm" disabled={isFetching} onClick={() => void refetch()}>
					{isFetching ? t("Checking…") : t("Check again")}
					<span className="sr-only"> {installers[program].name}</span>
				</Button>
			</div>
		</div>
	);
}
