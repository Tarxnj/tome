import { useLabels } from "@/lib/language";
import { isModalOpen } from "@/lib/use-viewport";
import { Dialog as BaseDialog } from "@base-ui/react/dialog";
import { Switch as BaseSwitch } from "@base-ui/react/switch";
import { Cancel01Icon, ArrowLeft01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { cva, type VariantProps } from "class-variance-authority";
import type { ComponentPropsWithRef, HTMLAttributes, ReactNode, TextareaHTMLAttributes } from "react";
import { cn } from "../../lib/class-names";

export const buttonVariants = cva(
	"inline-flex shrink-0 items-center justify-center gap-1.5 rounded-md text-sm font-medium whitespace-nowrap transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50 cursor-pointer [&_svg]:pointer-events-none [&_svg]:shrink-0",
	{
		variants: {
			variant: {
				default: "bg-primary text-primary-foreground hover:bg-primary/90",
				secondary: "bg-secondary text-secondary-foreground hover:bg-secondary/80",
				outline: "border border-border bg-background hover:bg-accent hover:text-accent-foreground",
				ghost: "hover:bg-accent hover:text-accent-foreground",
				destructive: "bg-destructive/12 text-destructive hover:bg-destructive/20",
				link: "text-foreground underline-offset-4 hover:underline",
			},
			size: {
				default: "h-9 px-3.5",
				sm: "h-8 px-2.5 text-xs",
				lg: "h-10 px-4",
				icon: "size-8",
				"icon-sm": "size-7",
			},
		},
		defaultVariants: {
			variant: "default",
			size: "default",
		},
	},
);

export function Button({
	className,
	variant,
	size,
	type = "button",
	...props
}: ComponentPropsWithRef<"button"> & VariantProps<typeof buttonVariants>) {
	return <button className={cn(buttonVariants({ variant, size }), className)} type={type} {...props} />;
}

const badgeStyles = {
	secondary: "bg-secondary text-secondary-foreground",
	outline: "border border-border text-muted-foreground bg-transparent",
	success: "bg-success/12 text-success",
	warning: "bg-warning/14 text-warning",
	destructive: "bg-destructive/12 text-destructive",
	"in-progress": "bg-in-progress/12 text-in-progress",
};

export function Badge({
	className,
	variant = "secondary",
	children,
}: {
	className?: string;
	variant?: keyof typeof badgeStyles;
	children: ReactNode;
}) {
	return (
		<span
			className={cn(
				"inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium whitespace-nowrap",
				badgeStyles[variant],
				className,
			)}
		>
			{children}
		</span>
	);
}

const fieldClass =
	"w-full rounded-md border border-input bg-card px-3 text-sm text-foreground placeholder:text-muted-foreground/90 transition-colors outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/25 disabled:opacity-50";

export function Input({ className, ...props }: ComponentPropsWithRef<"input">) {
	return <input className={cn(fieldClass, "h-9", className)} {...props} />;
}

export function Textarea({ className, ...props }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
	return <textarea className={cn(fieldClass, "py-2", className)} {...props} />;
}

export function Switch({
	id,
	checked,
	onCheckedChange,
	disabled,
	ariaLabel,
	ariaDescribedBy,
}: {
	id?: string;
	checked: boolean;
	onCheckedChange: (checked: boolean) => void;
	disabled?: boolean;
	ariaLabel?: string;
	ariaDescribedBy?: string;
}) {
	return (
		<BaseSwitch.Root
			id={id}
			aria-label={ariaLabel}
			aria-describedby={ariaDescribedBy}
			checked={checked}
			className="inline-grid h-10 w-11 shrink-0 cursor-pointer place-items-center rounded-full focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
			disabled={disabled}
			onCheckedChange={onCheckedChange}
		>
			<span
				className={cn(
					"pointer-events-none inline-flex h-5 w-9 items-center rounded-full motion-safe:transition-colors",
					checked ? "bg-primary" : "bg-muted inset-ring inset-ring-muted-foreground/70",
				)}
			>
				<BaseSwitch.Thumb
					className={cn(
						"block size-4 rounded-full shadow-xs motion-safe:transition-transform",
						checked ? "translate-x-[18px] bg-background" : "translate-x-0.5 bg-muted-foreground",
					)}
				/>
			</span>
		</BaseSwitch.Root>
	);
}

export function Modal({
	open,
	onOpenChange,
	title,
	description,
	children,
	maxWidth = "max-w-lg",
}: {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	title: string;
	description?: string;
	children: ReactNode;
	maxWidth?: string;
}) {
	const t = useLabels();

	return (
		<BaseDialog.Root onOpenChange={onOpenChange} open={open}>
			<BaseDialog.Portal>
				<BaseDialog.Backdrop className="fixed inset-0 z-50 bg-black/45 backdrop-blur-[1px] motion-safe:animate-in fade-in-0 duration-150" />
				<BaseDialog.Popup
					data-surface="dialog"
					aria-modal="true"
					className={cn(
						"fixed left-1/2 top-1/2 z-50 w-[calc(100%-2rem)] -translate-x-1/2 -translate-y-1/2 rounded-xl border border-border bg-popover p-4 sm:p-6 text-popover-foreground shadow-xl outline-none motion-safe:animate-in fade-in-0 zoom-in-95 duration-150 max-h-[85dvh] overflow-y-auto",
						maxWidth,
					)}
				>
					<div className="mb-4 flex items-start justify-between gap-2 sm:gap-4">
						<div className="min-w-0 space-y-1 wrap-anywhere">
							<BaseDialog.Title className="text-lg font-semibold tracking-tight">{title}</BaseDialog.Title>
							{description && (
								<BaseDialog.Description className="text-sm text-muted-foreground">
									{description}
								</BaseDialog.Description>
							)}
						</div>
						<BaseDialog.Close
							aria-label={t("Close")}
							className="inline-flex size-11 -m-1 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground cursor-pointer md:pointer-fine:size-7 md:pointer-fine:m-0"
						>
							<HugeiconsIcon icon={Cancel01Icon} size={16} />
						</BaseDialog.Close>
					</div>
					{children}
				</BaseDialog.Popup>
			</BaseDialog.Portal>
		</BaseDialog.Root>
	);
}

function focusPage(page: HTMLElement | null) {
	if (page && !page.contains(document.activeElement) && !isModalOpen()) page.focus({ preventScroll: true });
}

export function PageShell({
	lang,
	title,
	description,
	action,
	backLabel,
	onBack,
	width = "prose",
	children,
	className,
}: {
	lang?: string;
	title: string;
	description?: string;
	action?: ReactNode;
	backLabel?: string;
	onBack?: () => void;
	width?: "prose" | "wide" | "full";
	children: ReactNode;
	className?: string;
}) {
	const widthClass = width === "full" ? "max-w-none" : width === "wide" ? "max-w-5xl" : "max-w-3xl";
	return (
		<section
			data-page-shell=""
			lang={lang}
			ref={onBack ? focusPage : undefined}
			tabIndex={onBack ? -1 : undefined}
			aria-label={onBack ? title : undefined}
			className={cn(
				"page-arrival h-full overflow-y-auto focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring/60",
				className,
			)}
		>
			<div className={cn("mx-auto w-full px-6 py-8 md:px-10 md:py-10", widthClass)}>
				{onBack && (
					<button
						className="mb-2 inline-flex min-h-9 items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
						onClick={onBack}
						type="button"
					>
						<HugeiconsIcon icon={ArrowLeft01Icon} className="rtl:-scale-x-100" size={16} />
						<span>{backLabel ?? "Back"}</span>
					</button>
				)}
				<div className="mb-8 flex flex-wrap items-start justify-between gap-4">
					<div className="min-w-0 space-y-1 wrap-anywhere">
						<h1 className="text-2xl font-semibold tracking-tight text-foreground">{title}</h1>
						{description && <p className="text-sm text-muted-foreground">{description}</p>}
					</div>
					{action && (
						<div className="flex max-w-full flex-wrap items-center gap-2 max-sm:[&>button]:grow">{action}</div>
					)}
				</div>
				<div className="space-y-8">{children}</div>
			</div>
		</section>
	);
}

export function PageSection({
	title,
	description,
	action,
	children,
}: {
	title?: string;
	description?: string;
	action?: ReactNode;
	children: ReactNode;
}) {
	return (
		<section data-page-section="" className="space-y-3">
			{(title || action) && (
				<div className="flex items-end justify-between gap-4">
					<div className="space-y-0.5">
						{title && <h2 className="text-sm font-medium text-foreground">{title}</h2>}
						{description && <p className="text-xs text-muted-foreground">{description}</p>}
					</div>
					{action}
				</div>
			)}
			{children}
		</section>
	);
}

export function PageCard({ className, children, ...props }: HTMLAttributes<HTMLDivElement>) {
	return (
		<div className={cn("rounded-lg border border-border bg-card text-card-foreground", className)} {...props}>
			{children}
		</div>
	);
}

export function PageRows({ className, children }: { className?: string; children: ReactNode }) {
	return (
		<div
			data-page-rows=""
			className={cn("divide-y divide-border rounded-lg border border-border bg-card overflow-hidden", className)}
		>
			{children}
		</div>
	);
}

export function PageEmpty({
	icon,
	title,
	description,
	action,
}: {
	icon?: ReactNode;
	title: string;
	description: string;
	action?: ReactNode;
}) {
	return (
		<div className="relative isolate flex flex-col items-center justify-center overflow-hidden rounded-xl border border-border bg-card px-6 py-14 text-center">
			<div aria-hidden="true" className="empty-pattern" />
			{icon && <div className="mb-3 text-muted-foreground">{icon}</div>}
			<h2 className="text-base font-medium text-foreground">{title}</h2>
			<p className="mt-1 max-w-md text-sm text-muted-foreground">{description}</p>
			{action && <div className="mt-5">{action}</div>}
		</div>
	);
}
