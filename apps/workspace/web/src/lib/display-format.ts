import type { DisplayLanguage } from "../languages/labels.js";
import type { ChannelSummary } from "@tome/shared";

let currency: { locale: string; usd: Intl.NumberFormat } | undefined;

export function formatCost(cost: number, locale: string): string {
	if (currency?.locale !== locale)
		currency = {
			locale,
			usd: new Intl.NumberFormat(locale, { style: "currency", currency: "USD", maximumFractionDigits: 6 }),
		};
	return cost > 0 && cost < 0.000001 ? `<${currency.usd.format(0.000001)}` : currency.usd.format(cost);
}

export function hasUsage({ totalTokens, cost }: { totalTokens: number; cost: number }): boolean {
	return totalTokens > 0 || cost > 0;
}

export function formatTokens(count: number, t: DisplayLanguage["t"]): string {
	return count === 1 ? t("1 token") : t("{count} tokens", { count });
}

export function chatTitle(chat: ChannelSummary, untitled: string): string {
	return chat.summary || chat.subagentRole || chat.opening || untitled;
}

export function workLocationLabel(
	t: (label: "Paired host" | "This computer") => string,
	paired: boolean,
	machine?: string,
): string {
	return machine ? `SSH · ${machine}` : t(paired ? "Paired host" : "This computer");
}

export function formatRelativeTime(
	iso: string | null | undefined,
	{ t, locale }: DisplayLanguage,
	compact = false,
): string {
	if (!iso) return "";
	const time = Date.parse(iso);
	if (!Number.isFinite(time)) return "";
	const diffSec = Math.round((Date.now() - time) / 1000);
	if (diffSec < 45) return compact ? t("now") : t("just now");
	const diffMin = Math.round(diffSec / 60);
	if (diffMin < 60) return t(compact ? "{count}m" : "{count}m ago", { count: diffMin });
	const diffHr = Math.round(diffMin / 60);
	if (diffHr < 24) return t(compact ? "{count}h" : "{count}h ago", { count: diffHr });
	const diffDay = Math.round(diffHr / 24);
	if (diffDay < 7) return t(compact ? "{count}d" : "{count}d ago", { count: diffDay });
	return new Date(time).toLocaleDateString(locale, { month: "short", day: "numeric" });
}

export function formatBytes(bytes: number): string {
	if (bytes < 1024) return `${bytes} B`;
	if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
	return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function formatClockTime(iso: string | null | undefined, locale?: string): string {
	if (!iso) return "";
	const d = new Date(iso);
	if (Number.isNaN(d.getTime())) return "";
	return d.toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" });
}
