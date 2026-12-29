# `@tome/telemetry` API

[All packages](../README.md)

Version: `0.0.1`. [Package manifest](../../../packages/telemetry/package.json).

Typed callback spans and local telemetry recording.

## Entrypoints

| Import | Named exports | Reference |
| --- | --- | --- |
| `@tome/telemetry` | 64 | [Reference](index.md) |
| `@tome/telemetry/conformance` | 4 | [Reference](conformance.md) |
| `@tome/telemetry/observer` | 1 | [Reference](observer.md) |
| `@tome/telemetry/opentelemetry` | 1 | [Reference](opentelemetry.md) |
| `@tome/telemetry/render` | 1 | [Reference](render.md) |
| `@tome/telemetry/sqlite` | 2 | [Reference](sqlite.md) |

## Export conditions

The manifest defines the following export rules. Wildcard rules expand to the entrypoints listed above.

```json
{
	".": {
		"source": "./src/index.ts",
		"types": "./dist/index.d.ts",
		"import": "./dist/index.js"
	},
	"./observer": {
		"source": "./src/observer.ts",
		"types": "./dist/observer.d.ts",
		"import": "./dist/observer.js"
	},
	"./sqlite": {
		"source": "./src/sqlite.ts",
		"types": "./dist/sqlite.d.ts",
		"import": "./dist/sqlite.js"
	},
	"./render": {
		"source": "./src/render.ts",
		"types": "./dist/render.d.ts",
		"import": "./dist/render.js"
	},
	"./conformance": {
		"source": "./src/conformance/index.ts",
		"types": "./dist/conformance/index.d.ts",
		"import": "./dist/conformance/index.js"
	},
	"./opentelemetry": {
		"source": "./src/opentelemetry.ts",
		"types": "./dist/opentelemetry.d.ts",
		"import": "./dist/opentelemetry.js"
	}
}
```
