# `@tome/browser` API

[All packages](../README.md)

Version: `0.0.1`. [Package manifest](../../../packages/browser/package.json).

Browser microphone calls and worker-owned SQLite/OPFS agent execution.

## Entrypoints

| Import | Named exports | Reference |
| --- | --- | --- |
| `@tome/browser` | 6 | [Reference](index.md) |
| `@tome/browser/sqlite` | 3 | [Reference](sqlite.md) |
| `@tome/browser/voice` | 3 | [Reference](voice.md) |

## Export conditions

The manifest defines the following export rules. Wildcard rules expand to the entrypoints listed above.

```json
{
	".": {
		"source": "./src/index.ts",
		"types": "./dist/index.d.ts",
		"import": "./dist/index.js"
	},
	"./sqlite": {
		"source": "./src/sqlite.ts",
		"types": "./dist/sqlite.d.ts",
		"import": "./dist/sqlite.js"
	},
	"./voice": {
		"source": "./src/voice.ts",
		"types": "./dist/voice.d.ts",
		"import": "./dist/voice.js"
	}
}
```
