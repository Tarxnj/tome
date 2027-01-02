# `@tome/browser` API

[All packages](../README.md)

Version: `0.0.1`. [Package manifest](../../../packages/browser/package.json).

Worker-owned SQLite agents in the browser on OPFS or IndexedDB.

## Entrypoints

| Import | Named exports | Reference |
| --- | --- | --- |
| `@tome/browser` | 7 | [Reference](index.md) |
| `@tome/browser/sqlite` | 4 | [Reference](sqlite.md) |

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
	}
}
```
