import anthropicMark from "@/assets/marks/anthropic.svg";
import claudeMark from "@/assets/marks/claude.svg";
import googleColorMark from "@/assets/marks/google-color.svg";
import openaiMark from "@/assets/marks/openai.svg";
import routerMark from "@/assets/marks/router.svg";
import xaiMark from "@/assets/marks/xai.svg";
import { cn } from "@/lib/class-names";

const MARK_SOURCES: Record<string, { src: string; invertInDark?: boolean }> = {
	anthropic: { src: anthropicMark, invertInDark: true },
	claude: { src: claudeMark, invertInDark: true },
	openai: { src: openaiMark, invertInDark: true },
	"openai-codex": { src: openaiMark, invertInDark: true },
	"openai-chatgpt": { src: openaiMark, invertInDark: true },
	google: { src: googleColorMark },
	"google-color": { src: googleColorMark },
	xai: { src: xaiMark, invertInDark: true },
	openrouter: { src: routerMark, invertInDark: true },
	router: { src: routerMark, invertInDark: true },
};

export function ProviderMark({
	mark,
	label,
	size = 18,
	hideFallback,
	className,
}: {
	mark: string | null | undefined;
	label?: string | null;
	size?: number;
	hideFallback?: boolean;
	className?: string;
}) {
	const key = (mark ?? "").toLowerCase();
	const asset = MARK_SOURCES[key];
	if (asset) {
		return (
			<img
				alt=""
				aria-hidden="true"
				className={cn("shrink-0 object-contain", asset.invertInDark && "dark:invert", className)}
				height={size}
				src={asset.src}
				style={{ width: size, height: size }}
				width={size}
			/>
		);
	}
	if (hideFallback) return null;
	const source = (label ?? mark ?? "A").trim();
	const letter = (source[0] ?? "A").toUpperCase();
	return (
		<span
			aria-hidden="true"
			className={cn(
				"inline-flex shrink-0 items-center justify-center rounded-md bg-secondary text-[11px] font-semibold text-secondary-foreground",
				className,
			)}
			style={{ width: size, height: size }}
		>
			{letter}
		</span>
	);
}
