import type { ChannelSummary } from "@tome/shared";

export function chatTitle(chat: ChannelSummary): string {
	return chat.summary || chat.subagentRole || chat.opening || "Untitled chat";
}

export function formatRelativeTime(iso: string | null | undefined): string {
	if (!iso) return "";
	const time = Date.parse(iso);
	if (!Number.isFinite(time)) return "";
	const diffSec = Math.round((Date.now() - time) / 1000);
	if (diffSec < 45) return "just now";
	const diffMin = Math.round(diffSec / 60);
	if (diffMin < 60) return `${diffMin}m ago`;
	const diffHr = Math.round(diffMin / 60);
	if (diffHr < 24) return `${diffHr}h ago`;
	const diffDay = Math.round(diffHr / 24);
	if (diffDay < 7) return `${diffDay}d ago`;
	return new Date(time).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

export function formatBytes(bytes: number): string {
	if (bytes < 1024) return `${bytes} B`;
	if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
	return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function formatClockTime(iso: string | null | undefined): string {
	if (!iso) return "";
	const d = new Date(iso);
	if (Number.isNaN(d.getTime())) return "";
	return d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}
