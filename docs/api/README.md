# Public API reference

This reference follows the package manifests and fresh TypeScript declarations. Every allowed export rule, expanded wildcard entrypoint, named export, and public class member is indexed here. Shared declarations appear once. Entrypoint pages retain aliases.

Entrypoint tables list importable names. Declaration pages also contain supporting types used by those names.

| Package | Entrypoints | Reference |
| --- | --- | --- |
| `@tome/telemetry` | 6 | [API](telemetry/README.md) |
| `@tome/codemode` | 6 | [API](codemode/README.md) |
| `@tome/kit` | 48 | [API](kit/README.md) |
| `@tome/core` | 2 | [API](core/README.md) |
| `@tome/ai` | 205 | [API](ai/README.md) |
| `@tome/environments` | 3 | [API](environments/README.md) |
| `@tome/tunnel` | 2 | [API](tunnel/README.md) |
| `@tome/images` | 4 | [API](images/README.md) |
| `@tome/agent` | 15 | [API](agent/README.md) |
| `@tome/tables` | 2 | [API](tables/README.md) |
| `@tome/engine-sqlite` | 2 | [API](engine-sqlite/README.md) |
| `@tome/engine-postgres` | 2 | [API](engine-postgres/README.md) |
| `@tome/engine-cloudflare` | 1 | [API](engine-cloudflare/README.md) |
| `@tome/browser` | 2 | [API](browser/README.md) |
| `@tome/mcp` | 6 | [API](mcp/README.md) |
| `@tome/tools` | 6 | [API](tools/README.md) |
| `@tome/evals` | 2 | [API](evals/README.md) |

## Coverage

314 entrypoints expose 3602 named export bindings. The reference contains 2834 declarations and 3088 class and interface member signatures. [Machine-readable inventory](coverage.json).

Availability distinguishes JavaScript values from TypeScript types. A class or enum has both forms. Function overloads and inferred return types come from the compiler's declaration output. Class declarations omit private members. TypeBox declarations retain their [dependency license](declarations/dependencies/typebox/LICENSE).

## Regeneration

The generator is [scripts/api-reference.mjs](../../scripts/api-reference.mjs).

```sh
node scripts/api-reference.mjs --write
node scripts/api-reference.mjs --check
```

`npm run check` runs the drift check. Generation requires the locked development dependencies and a [supported Node.js version](../install.md#nodejs-versions). Temporary compiler output stays outside the source tree.
