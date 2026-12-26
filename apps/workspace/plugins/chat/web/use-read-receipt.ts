import { api } from "@/lib/workspace-api";
import { ResponseError } from "@tome/spine/client";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";

// Each receipt is idempotent and names the exact answer visible to this reader.
export function useReadReceipt(channelId: string, unread: string | undefined) {
	const client = useQueryClient();
	useEffect(() => {
		if (!unread) return;
		let active = true;
		let sending = false;
		let retry: number | undefined;
		let attempts = 0;
		const acknowledge = async () => {
			if (!active || sending || document.visibilityState !== "visible") return;
			window.clearTimeout(retry);
			sending = true;
			try {
				await api.markRead(channelId, unread);
				active = false;
			} catch (error) {
				if (!active) return;
				const temporary = !(error instanceof ResponseError) || error.status >= 500;
				if (temporary && attempts < 2) {
					retry = window.setTimeout(acknowledge, 500 * 2 ** attempts++);
				} else {
					void client.invalidateQueries({ queryKey: ["channel", channelId] });
				}
			} finally {
				sending = false;
			}
		};
		void acknowledge();
		document.addEventListener("visibilitychange", acknowledge);
		window.addEventListener("online", acknowledge);
		return () => {
			active = false;
			window.clearTimeout(retry);
			document.removeEventListener("visibilitychange", acknowledge);
			window.removeEventListener("online", acknowledge);
		};
	}, [channelId, unread, client]);
}
