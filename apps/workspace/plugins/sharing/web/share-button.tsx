import { DiscussionReaderSchema } from "@tome/shared";
import { Type } from "typebox";
import { useQuery } from "@tanstack/react-query";
import { HugeiconsIcon } from "@hugeicons/react";
import { UserGroupIcon } from "@hugeicons/core-free-icons";
import { requestData } from "@/lib/http-client";
import { Button } from "@/components/ui/primitives";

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
	const title = names.length ? `Here now · ${names.join(", ")}${more ? ` +${more}` : ""}` : "Share a discussion";
	return (
		<Button
			aria-label={here.length ? `Share, ${here.length} here now` : "Share"}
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
			<span className="hidden @md/chat:inline">Share</span>
		</Button>
	);
}
