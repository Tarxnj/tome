import { ArrowUp02Icon, ArrowDown02Icon, PinIcon, DashboardSquare01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useState } from "react";
import { useLayout } from "./layout";
import { Button, Input } from "@/components/ui/primitives";

function OrderList({
	items,
	move,
	unpin,
}: {
	items: { id: string; label: string; icon: typeof PinIcon }[];
	move: (ids: string[]) => void;
	unpin?: (id: string) => void;
}) {
	function reorder(i: number, by: number) {
		const ids = items.map((item) => item.id);
		ids.splice(i + by, 0, ...ids.splice(i, 1));
		move(ids);
	}
	return (
		<ol className="divide-y divide-border rounded-2xl border border-border bg-card">
			{items.map((item, i) => (
				<li className="flex min-w-0 items-center gap-2 px-3 py-2" key={item.id}>
					<HugeiconsIcon icon={item.icon} size={17} className="shrink-0 text-primary" />
					<span className="min-w-0 flex-1 truncate text-sm font-medium">{item.label}</span>
					<Button
						variant="ghost"
						size="sm"
						aria-label={`Move ${item.label} up`}
						disabled={i === 0}
						onClick={() => reorder(i, -1)}
					>
						<HugeiconsIcon icon={ArrowUp02Icon} size={15} />
					</Button>
					<Button
						variant="ghost"
						size="sm"
						aria-label={`Move ${item.label} down`}
						disabled={i === items.length - 1}
						onClick={() => reorder(i, 1)}
					>
						<HugeiconsIcon icon={ArrowDown02Icon} size={15} />
					</Button>
					{unpin && (
						<Button variant="ghost" size="sm" aria-label={`Unpin ${item.label}`} onClick={() => unpin(item.id)}>
							Unpin
						</Button>
					)}
				</li>
			))}
		</ol>
	);
}

export function LayoutSettings() {
	const { pinned, more, widgets, current, saved, error, update, reset, save, remove } = useLayout();
	const [name, setName] = useState("");
	return (
		<div className="max-w-2xl space-y-6">
			<header className="flex flex-wrap items-center justify-between gap-2">
				<h1 className="text-2xl font-semibold tracking-tight">Layout</h1>
				<Button size="sm" variant="outline" onClick={reset}>
					Reset layout
				</Button>
			</header>
			<fieldset className="space-y-2">
				<legend className="text-sm font-semibold">Workspace panel</legend>
				<p className="text-sm text-muted-foreground">
					Choose where files, previews and tools open beside chat. On phones they fill the screen.
				</p>
				<div className="grid grid-cols-2 gap-3">
					{(["left", "right"] as const).map((side) => {
						const selected = (current.panelSide ?? "right") === side;
						return (
							<button
								key={side}
								type="button"
								aria-pressed={selected}
								aria-label={`Panel on ${side}`}
								onClick={() => update({ panelSide: side })}
								className="group flex flex-col gap-2 rounded-xl border border-border p-2.5 text-left text-sm font-medium hover:bg-muted/60 focus-visible:outline-ring aria-pressed:border-primary aria-pressed:bg-primary/5"
							>
								<span
									aria-hidden="true"
									className="flex h-20 w-full gap-1 rounded-lg border border-border/80 bg-background p-1"
								>
									<span className="flex flex-1 flex-col gap-2 p-2">
										<span className="h-2 w-2/3 self-end rounded bg-muted-foreground/30" />
										<span className="h-1 w-4/5 rounded bg-muted-foreground/25" />
										<span className="h-1 w-1/2 rounded bg-muted-foreground/25" />
										<span className="mt-auto h-3 rounded border border-border" />
									</span>
									<span
										className={
											"w-[34%] rounded bg-muted-foreground/15 group-aria-pressed:bg-primary/25 " +
											(side === "left" ? "order-first" : "")
										}
									/>
								</span>
								<span className="flex w-full items-center gap-2 px-1">
									<span className="size-3 rounded-full border border-muted-foreground/50 group-aria-pressed:border-[3px] group-aria-pressed:border-primary" />
									{side === "left" ? "Left" : "Right"}
								</span>
							</button>
						);
					})}
				</div>
			</fieldset>
			<section className="space-y-3">
				<h2 className="text-sm font-semibold">Pinned destinations</h2>
				<p className="text-sm text-muted-foreground">
					The first three appear beside Home on mobile. Pending approvals always stay in reach.
				</p>
				{pinned.length > 0 ? (
					<OrderList
						items={pinned}
						move={(ids) => update({ pinned: ids })}
						unpin={(id) => update({ pinned: current.pinned.filter((x) => x !== id) })}
					/>
				) : (
					<p className="text-sm text-muted-foreground">
						Choose a destination below to pin it. Everything else is in More.
					</p>
				)}
				{more.length > 0 && (
					<div className="flex flex-wrap gap-2">
						{more.map((item) => (
							<Button
								key={item.id}
								variant="outline"
								size="sm"
								aria-label={`Pin ${item.label}`}
								className="max-w-full"
								onClick={() => update({ pinned: [...current.pinned, item.id] })}
							>
								<HugeiconsIcon icon={PinIcon} size={14} />
								<span className="truncate">{item.label}</span>
							</Button>
						))}
					</div>
				)}
			</section>
			{widgets.length > 0 && (
				<section className="space-y-3">
					<h2 className="text-sm font-semibold">Home widgets</h2>
					<OrderList
						items={widgets.map((w) => ({ id: w.key, label: w.name, icon: DashboardSquare01Icon }))}
						move={(ids) => update({ widgets: ids })}
					/>
				</section>
			)}
			<section className="space-y-3">
				<h2 className="text-sm font-semibold">Saved layouts</h2>
				<p className="text-sm text-muted-foreground">
					Save this navigation, widget order, panel side and width on this device.
				</p>
				<form
					className="flex gap-2"
					onSubmit={(e) => {
						e.preventDefault();
						if (name.trim()) {
							save(name.trim());
							setName("");
						}
					}}
				>
					<Input
						placeholder="Layout name"
						aria-label="Layout name"
						className="min-w-0 flex-1"
						maxLength={48}
						value={name}
						onChange={(e) => setName(e.target.value)}
					/>
					<Button type="submit" disabled={!name.trim()}>
						{saved.some((s) => s.name === name.trim()) ? "Replace layout" : "Save layout"}
					</Button>
				</form>
				{saved.map((slot) => (
					<div key={slot.name} className="flex items-center gap-2 rounded-xl border border-border bg-card p-2">
						<span className="min-w-0 flex-1 truncate pl-2 text-sm font-semibold">{slot.name}</span>
						<Button
							size="sm"
							variant="secondary"
							aria-label={`Apply ${slot.name}`}
							onClick={() => update(slot.layout)}
						>
							Apply
						</Button>
						<Button
							size="sm"
							variant="ghost"
							aria-label={`Delete ${slot.name}`}
							onClick={() => remove(slot.name)}
						>
							Delete
						</Button>
					</div>
				))}
			</section>
			{error && <p role="alert">This browser could not save the layout.</p>}
		</div>
	);
}
