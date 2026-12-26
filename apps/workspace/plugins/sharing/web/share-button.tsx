import { useLabels } from "@/lib/language";
import { DiscussionReaderSchema } from "@tome/shared";
import { Type } from "typebox";
import { useQuery } from "@tanstack/react-query";
import { HugeiconsIcon } from "@hugeicons/react";
import { UserGroupIcon } from "@hugeicons/core-free-icons";
import { requestData } from "@/lib/http-client";
import { Button, Modal } from "@/components/ui/primitives";

export function ShareButton({
	channelId,
	shared,
	open,
	onClick,
}: {
	channelId: string;
	shared: boolean;
	open: boolean;
	onClick: () => void;
}) {
	const t = useLabels();

	const { data, error } = useQuery({
		queryKey: ["sharing", channelId, "presence"],
		queryFn: ({ signal }) =>
			requestData(
				Type.Array(DiscussionReaderSchema),
				`/api/channels/${encodeURIComponent(channelId)}/sharing/presence`,
				{ signal },
			),
		enabled: shared,
		refetchInterval: 10000,
		retry: false,
	});
	const here = shared && !error ? (data ?? []).filter((reader) => reader.online) : [];
	const names = Array.from(new Set(here.map((reader) => reader.name))).slice(0, 3);
	const more = here.length - names.length;
	const title = names.length
		? `${t("Here now ·")} ${names.join(", ")}${more ? ` +${more}` : ""}`
		: t("Share a discussion");
	return (
		<Button
			aria-label={here.length ? t("Share, {count} here now", { count: here.length }) : t("Share")}
			aria-description={title}
			title={title}
			aria-haspopup="dialog"
			aria-expanded={open}
			onClick={onClick}
			size="sm"
			variant={open ? "secondary" : "outline"}
		>
			{here.length > 0 && (
				<span aria-hidden className="hidden @md/chat:flex items-center -space-x-1">
					{names.map((name) => (
						<span
							key={name}
							data-initial={[...name][0]?.toUpperCase()}
							className="grid size-5 place-items-center rounded-full border border-background bg-muted text-[10px] font-semibold before:content-[attr(data-initial)]"
						/>
					))}
					{more > 0 && <span className="pl-2 text-xs before:content-[attr(data-more)]" data-more={`+${more}`} />}
				</span>
			)}
			<span aria-hidden className={here.length ? "flex items-center gap-1 @md/chat:hidden" : "flex"}>
				<HugeiconsIcon icon={UserGroupIcon} size={15} />
				{here.length || null}
			</span>
			<span className="hidden @md/chat:inline">{t("Share")}</span>
		</Button>
	);
}

export function ShareSetup({ close, setup }: { close: () => void; setup: () => void }) {
	const t = useLabels();

	return (
		<Modal
			open
			title={t("Share this chat")}
			maxWidth="max-w-sm"
			onOpenChange={(open) => {
				if (!open) close();
			}}
		>
			<div className="space-y-4">
				<p className="text-sm leading-relaxed">
					{t(
						"Choose how guests can reach this computer in Devices. Then come back here to invite someone and set their permissions.",
					)}
				</p>
				<p className="text-sm text-muted-foreground">{t("Guests join in a browser. Only pair devices you own.")}</p>
				<div className="flex justify-end gap-2">
					<Button variant="ghost" onClick={close}>
						{t("Cancel")}
					</Button>
					<Button onClick={setup}>{t("Open Devices")}</Button>
				</div>
			</div>
		</Modal>
	);
}
