# Update the model catalog

Run these commands from the repository root after installing dependencies and building the packages.

## Review a proposed update

From the repository root, supply a new output directory under an existing parent.

```sh
npm run review:models -- /tmp/tome-model-review
```

This command uses strict source validation and writes a candidate under `src/` in the new directory. It refuses to reuse an existing path. The installed catalog stays in place. In `review.json`, entries use provider, model kind and ID as their identity. Each changed entry lists the fields to inspect. Reordering JSON keys has no effect. If the command fails, discard the incomplete candidate.

The [catalog workflow](../../../.github/workflows/catalog.yml) runs on Mondays at 08:23 UTC and on manual request when repository automation is enabled. It stages the candidate on a disposable runner, regenerates the API reference, and saves a report and a patch. Check the workflow result separately. An artifact can be available even if verification failed. The runner tests the staged source and installs the packed packages. It has read-only repository permissions.

Before applying a patch, check pricing, context limits, endpoint changes and removed IDs against the provider and your saved model selections. In a clean checkout use `git apply --check catalog.patch` followed by `git apply catalog.patch`, or inspect and copy the generated candidate files manually. Rebuild the API reference with `node scripts/api-reference.mjs --write`, run `npm run verify` and [package the release](../../../README.md). Applications using existing archives keep their versions until they install the new ones.

## Update the installed catalog

To update bundled values while retaining provider modules, run the following commands.

```sh
node packages/ai/catalog/generate.ts --strict --data-only
node packages/ai/catalog/check.ts
```

The generator reads public metadata from models.dev, OpenRouter, NVIDIA and Vercel AI Gateway.
It combines that metadata with the limits, routing and compatibility rules in `catalog/`.
No provider login is needed for these catalog requests. A listed model does not prove that an account can use it.

Baseten, OpenCode Console and OpenCode Go decision models come from models.dev's `decision` entries. The generator uses each model's input token limit, falling back to its context limit. A decision model must list a `systemone` endpoint and at least one of those limits.

These models support images when the feed lists image input. Requests send image data URLs in `state` without the direct TypeSafe image opt-in header. The generator keeps decision models separate from tool-capable chat models. It adds no fixed OpenCode decision models when the feed lists none.

For context-based price tiers, the parser uses `gt` before `gte`. A missing or `null` `gt` falls back to `gte`. Exclusive `gt` tiers apply above the threshold, while inclusive `gte` tiers apply at the threshold. Zero is a valid threshold.

Claude thinking controls use Anthropic's own models.dev entry to determine whether thinking can be disabled. Hosted entries can name it through `canonical_id`. Without that field, the generator normalizes the model name, including gateway batch and fast variants. A host's missing toggle alone does not remove the underlying model's toggle.

Updates to bundled files require every source request and its required metadata to succeed, including when `--strict` is omitted. An outage leaves the previous catalog in place. Activation also rejects an update that omits a previously generated provider.
For JSON-only exports, `--strict` stops generation on a failed source. Without this flag, unavailable sources can produce a reduced export. Read the reported errors before using that output.

Individual Qwen catalogs include `qwen4-max`. Generation filters the available source models by the Individual allowlist. An unavailable or non-tool model is omitted without rejecting the whole catalog.
Qwen Token Plan catalogs also omit models marked deprecated by the source. A catalog refresh removes those bundled entries without changing saved conversation history.
If a saved session names a removed model, select an available model before starting another turn.

Groq catalog models disable strict function-tool sampling. Preferred strict sampling keeps optional parameters optional; required strict sampling fails before sending an unsupported request.

The direct DeepSeek Flash model keeps later system instructions at their transcript positions. V4 Pro combines them with the leading instructions. These defaults are model-specific; hosted variants use their own compatibility settings.

## Export catalog data

To inspect fresh values without replacing the bundled files, choose an output directory:

```sh
node packages/ai/catalog/generate.ts --strict --json-only --json-output /tmp/tome-model-catalog
```

The generator replaces that output directory. Use a directory reserved for this export.
The export contains `models.json` for chat models, `models.all.json` for every model type, and per-provider files.
Add `--pretty` to format the JSON.

## Change providers or generation rules

The source fetchers and parsers live in `catalog/sources.ts` and `catalog/sources/`.
`catalog/assemble.ts`, `catalog/metadata.ts` and `catalog/fixed-models.ts` apply model rules and fixed entries.

Keep the models in the picker separate from the model suggested for a new account. A fixed entry fills a gap in a source catalog. When changing a provider’s recommendation, check that the ID exists in the generated data and run a first-connection test. Models with restricted access can stay selectable without becoming the default. Verify tiered prices immediately below and at the threshold, including cached prompt tokens.

To regenerate provider modules as well as their data, omit `--data-only`:

```sh
node packages/ai/catalog/generate.ts --strict
node packages/ai/catalog/check.ts
```

This writes `src/providers/*.models.ts`, `src/models.generated.ts` and `src/providers/data/`.
The data manifest records the schema version, generation time, provider structure and file hashes.
The build copies the validated JSON bytes unchanged so these hashes remain valid in the installed package.
The generator stages and validates data and typed sources before replacing generated files. It leaves handwritten sources untouched. If activation fails, it attempts to restore the previous files. If restoration also fails, the error names a retained recovery directory containing the previous generated files. Otherwise, the generator removes its staging directory.

Review model additions, removals, prices, limits and compatibility settings before release.
A catalog can pass validation while changing an outgoing request. Keep those settings compatible with the adapters that consume the catalog.
After accepting the generated files, run `npm run test:framework -- packages/ai/test/catalog` and `npm run build` from the repository root.

## What updates at runtime

OpenAI and legacy ChatGPT ship with bundled catalogs. Regenerate and review them, build the package, then update the application that consumes it. A running process keeps its existing collection. Reopening a model picker or refreshing an OAuth credential leaves these catalogs unchanged.

For providers with a `refreshModels` hook, call `await models.refresh()` to request new entries. The registry skips providers without a hook. An application decides when to call it.
That operation has separate authentication and storage rules described in the [AI contracts](spec.md#catalog-refresh).

For OpenRouter, an application can call `personalizeOpenRouterCatalog` with its installed models and a saved account to select chat models and apply per-account prices and limits. The [desktop settings](../../../apps/workspace/docs/providers-and-auth.md#check-which-chat-models-your-openrouter-account-can-use) do this only on request.
