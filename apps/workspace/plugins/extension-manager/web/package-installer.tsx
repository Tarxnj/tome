import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Type } from "typebox";
import { StagedPlugin } from "@tome/shared";
import { Button, Input } from "@/components/ui/primitives";
import { requestData } from "@/lib/http-client";
import { useLabels } from "@/lib/language";

const endpoint = "/api/plugin-packages";
const ok = Type.Object({ ok: Type.Literal(true) });

export function PackageInstaller() {
	const t = useLabels();
	const cache = useQueryClient();
	const [git, setGit] = useState(false);
	const [address, setAddress] = useState("");
	const [reference, setReference] = useState<"commit" | "branch" | "tag">("commit");
	const [pin, setPin] = useState("");
	const [plugin, setPlugin] = useState("");
	const stage = useMutation({
		mutationFn: () => {
			const member = plugin.trim() ? { plugin: plugin.trim() } : {};
			const source = git
				? { kind: "git", repository: address.trim(), [reference]: pin.trim(), ...member }
				: { kind: "npm", name: address.trim(), version: pin.trim(), ...member };
			return requestData(StagedPlugin, endpoint, {
				method: "POST",
				body: JSON.stringify({ action: "stage", source }),
			});
		},
	});
	const result = stage.data;
	const decide = useMutation({
		mutationFn: (action: "install" | "discard") => {
			if (!result) throw new Error(t("Review the plugin first."));
			const { review, lastChange } = result;
			const body =
				action === "install"
					? { action, stage: review.stage, revision: review.revision, lastChange, group: result.group }
					: { action, stage: review.stage };
			return requestData(ok, endpoint, { method: "POST", body: JSON.stringify(body) });
		},
		onSuccess: (_, action) => {
			stage.reset();
			if (action === "install") {
				setAddress("");
				setPin("");
				setPlugin("");
			}
		},
		onSettled: async () => {
			await cache.invalidateQueries({ queryKey: ["host-modules"] });
		},
	});
	const error = stage.error ?? decide.error;
	const pins = {
		commit: { name: t("Full commit hash"), hint: t("40 characters") },
		branch: { name: t("Branch name"), hint: "main" },
		tag: { name: t("Tag name"), hint: "v1.0.0" },
	};
	return (
		<details className="min-w-0 rounded-xl border border-border px-4 py-3 text-sm">
			<summary className="cursor-pointer font-medium">{t("Install from Git or npm")}</summary>
			{result ? (
				<div className="mt-3 space-y-3">
					<PackageReview review={result.review} code={result.code} />
					{result.required?.length ? (
						<section className="space-y-2 border-y border-border py-3">
							<h3 className="font-medium">
								{t("Required plugins")} · {result.required.length}
							</h3>
							<ul className="divide-y divide-border">
								{result.required.map(({ review, code }) => (
									<li key={review.id} className="min-w-0 space-y-2 py-2 first:pt-0 last:pb-0">
										<PackageReview review={review} code={code} />
									</li>
								))}
							</ul>
						</section>
					) : null}
					<p className="text-xs">
						{t(
							"This code will run with your computer account’s access. Install only if you trust the package and its dependencies.",
						)}
					</p>
					<div className="flex flex-wrap justify-end gap-2">
						<Button
							size="sm"
							variant="outline"
							disabled={decide.isPending}
							onClick={() => decide.mutate("discard")}
						>
							{t("Discard")}
						</Button>
						<Button size="sm" disabled={decide.isPending} onClick={() => decide.mutate("install")}>
							{decide.isPending
								? t("Working…")
								: result.required?.length
									? t("Trust and install all")
									: t("Trust and install")}
						</Button>
					</div>
				</div>
			) : (
				<form
					className="mt-3 space-y-3"
					onSubmit={(event) => {
						event.preventDefault();
						if (!stage.isPending) {
							decide.reset();
							stage.mutate();
						}
					}}
				>
					<fieldset className="min-w-0 space-y-3" disabled={stage.isPending}>
						<div className="flex flex-wrap items-center gap-3">
							<label className="flex items-center gap-3 text-xs text-muted-foreground">
								{t("Source")}
								<select
									value={git ? "git" : "npm"}
									className="rounded-md bg-secondary px-3 py-2 text-foreground"
									onChange={(e) => {
										setGit(e.target.value === "git");
										setAddress("");
										setReference("commit");
										setPin("");
										setPlugin("");
										decide.reset();
										stage.reset();
									}}
								>
									<option value="npm">npm</option>
									<option value="git">Git</option>
								</select>
							</label>
							{git && (
								<label className="flex items-center gap-3 text-xs text-muted-foreground">
									{t("Git reference")}
									<select
										value={reference}
										className="rounded-md bg-secondary px-3 py-2 text-foreground"
										onChange={(e) => {
											const next = e.target.value;
											setReference(next === "branch" || next === "tag" ? next : "commit");
											setPin("");
											decide.reset();
											stage.reset();
										}}
									>
										<option value="commit">{t("Commit hash")}</option>
										<option value="branch">{t("Branch")}</option>
										<option value="tag">{t("Tag")}</option>
									</select>
								</label>
							)}
						</div>
						<div className="grid gap-2 sm:grid-cols-2">
							<label htmlFor="package-source" className="flex min-w-0 flex-col gap-1 text-xs">
								{git ? t("Repository URL or local path") : t("Package name")}
								<Input
									id="package-source"
									dir="ltr"
									required
									value={address}
									onChange={(e) => setAddress(e.target.value)}
									autoComplete="off"
									placeholder={git ? "https://…" : "@team/plugin"}
								/>
							</label>
							<label htmlFor="package-revision" className="flex min-w-0 flex-col gap-1 text-xs">
								{git ? pins[reference].name : t("Exact version")}
								<Input
									id="package-revision"
									dir="ltr"
									required
									value={pin}
									onChange={(e) => setPin(e.target.value)}
									autoComplete="off"
									placeholder={git ? pins[reference].hint : "1.0.0"}
								/>
							</label>
							<label htmlFor="package-plugin" className="flex min-w-0 flex-col gap-1 text-xs sm:col-span-2">
								{t("Plugin in collection (optional)")}
								<Input
									id="package-plugin"
									dir="ltr"
									value={plugin}
									onChange={(e) => setPlugin(e.target.value)}
									autoComplete="off"
								/>
							</label>
						</div>
						<div className="flex flex-wrap items-center gap-2">
							<p className="min-w-40 flex-1 text-xs text-muted-foreground">
								{t("Downloads and builds a copy for review. Install scripts stay off.")}
							</p>
							<Button size="sm" type="submit" disabled={!address.trim() || !pin.trim()}>
								{stage.isPending ? t("Preparing…") : t("Review package")}
							</Button>
						</div>
					</fieldset>
				</form>
			)}
			{error && (
				<p className="mt-2 break-words text-xs text-destructive" role="alert">
					{error.message}
				</p>
			)}
			{decide.isSuccess && decide.variables === "install" && (
				<p role="status" className="mt-2 text-xs">
					{t("Plugin installed.")}
				</p>
			)}
		</details>
	);
}

function PackageReview({ review, code }: Pick<StagedPlugin, "review" | "code">) {
	const t = useLabels();
	return (
		<>
			<div className="flex flex-wrap items-baseline gap-2">
				<strong className="break-all">{review.name}</strong>
				<code>{review.version}</code>
			</div>
			<div className="space-y-1 break-all text-xs text-muted-foreground">
				{review.source.kind === "git" ? (
					<>
						<p dir="ltr">{review.source.repository}</p>
						{review.ref && (
							<p>
								{review.ref.kind === "branch" ? t("Branch") : t("Tag")} ·{" "}
								<code dir="ltr">{review.ref.name}</code>
							</p>
						)}
						<p>
							{t("Commit hash")} · <code dir="ltr">{review.source.commit}</code>
						</p>
					</>
				) : (
					<p dir="ltr">
						{review.source.name}@{review.source.version} · {review.source.registry}
					</p>
				)}
				{review.source.plugin && (
					<p>
						{t("Plugin")} · <code dir="ltr">{review.source.plugin}</code> · <code dir="ltr">{review.entry}</code>
					</p>
				)}
			</div>
			<details>
				<summary className="cursor-pointer">
					{t("Review dependencies")} · {review.dependencies.length}
				</summary>
				<ul className="mt-2 max-h-48 overflow-auto font-mono text-xs" dir="ltr">
					{review.dependencies.map(({ path, name, version, integrity }) => (
						<li key={path} className="break-all">
							<details>
								<summary className="cursor-pointer py-1">
									{name}@{version}
								</summary>
								<div className="mb-2 space-y-1 ps-4 text-muted-foreground select-text">
									<p>{path}</p>
									<p>{integrity}</p>
								</div>
							</details>
						</li>
					))}
				</ul>
				<p className="mt-2 text-xs text-muted-foreground">
					{t("Lockfile")} · <span className="break-all">{review.lockRevision}</span>
				</p>
				{review.skippedScripts.length > 0 && (
					<p className="mt-2 text-xs">
						{t("Skipped scripts")} ·{" "}
						{review.skippedScripts.map((v) => `${v.package} (${v.names.join(", ")})`).join(", ")}
					</p>
				)}
			</details>
			<details>
				<summary className="cursor-pointer">{t("Review executable code")}</summary>
				<pre className="mt-2 max-h-72 overflow-auto rounded-lg bg-secondary p-3 text-xs" dir="ltr">
					{code}
				</pre>
				<p className="mt-2 break-all font-mono text-xs text-muted-foreground">{review.moduleRevision}</p>
			</details>
		</>
	);
}
