import type { PairingCode } from "@tome/shared";
import { useEffect, useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import { CopyButton } from "@/components/copy-button";
import { Button } from "@/components/ui/primitives";

function Countdown({ code }: { code: PairingCode }) {
	const [now, tick] = useState(Date.now);
	useEffect(() => {
		const timer = setInterval(() => tick(Date.now()), 1000);
		return () => clearInterval(timer);
	}, []);
	const left = Math.ceil((Date.parse(code.expiresAt) - now) / 1000);
	if (left <= 0) return <p className="text-sm text-muted-foreground">Code expired</p>;
	return (
		<div>
			<div role="status">
				<strong className="font-mono text-2xl tracking-widest">{code.code}</strong>
			</div>
			<p className="text-xs tabular-nums text-muted-foreground">
				Expires in {Math.floor(left / 60)}:{String(left % 60).padStart(2, "0")}
			</p>
		</div>
	);
}

export function PairPhone({
	origin,
	code,
	expires,
	busy,
	update,
}: {
	origin: string;
	code: PairingCode | null;
	expires?: string | null;
	busy: boolean;
	update: (cancel?: string) => void;
}) {
	return (
		<div className="flex flex-col gap-5 p-5 @2xl:flex-row @2xl:items-center">
			<QRCodeSVG
				className="shrink-0 self-center rounded-xl bg-white"
				marginSize={4}
				size={164}
				value={origin}
				role="img"
				aria-label="Phone sign-in address"
			/>
			<div className="min-w-0 space-y-4">
				<div>
					<h2 className="text-sm font-medium">1. Scan with your phone camera</h2>
					<div className="mt-1 flex flex-wrap items-center gap-1">
						<span className="break-all text-sm text-muted-foreground">{origin}</span>
						<CopyButton text={origin} label="Copy phone address" />
					</div>
					<p className="mt-1 text-xs text-muted-foreground">
						For an app icon, add tome to your Home Screen and open it there before pairing.
					</p>
				</div>
				<div className="space-y-2">
					<h2 className="text-sm font-medium">2. Enter the code on your phone</h2>
					<p className="text-xs text-muted-foreground">
						Tap Pair this device. The code works once for five minutes.
					</p>
					<div className="flex flex-wrap items-center gap-3">
						{code ? (
							<Countdown code={code} />
						) : (
							<Button disabled={busy} onClick={() => update()}>
								{expires ? "Get a new code" : "Get pairing code"}
							</Button>
						)}
						{expires && (
							<Button disabled={busy} variant="outline" onClick={() => update(expires)}>
								Cancel code
							</Button>
						)}
					</div>
				</div>
			</div>
		</div>
	);
}
