# `@tome/mcp` API

[All packages](../README.md)

Version: `0.0.1`. [Package manifest](../../../packages/mcp/package.json).

Model Context Protocol (MCP) client, stdio/HTTP transports, and hot-reloading tome extension adapter.

## Entrypoints

| Import | Named exports | Reference |
| --- | --- | --- |
| `@tome/mcp` | 55 | [Reference](index.md) |
| `@tome/mcp/client` | 49 | [Reference](client.md) |
| `@tome/mcp/config` | 10 | [Reference](config.md) |
| `@tome/mcp/oauth` | 6 | [Reference](oauth.md) |
| `@tome/mcp/package.json` | Package metadata | [Reference](package.json.md) |
| `@tome/mcp/stdio` | 2 | [Reference](stdio.md) |

## Export conditions

The manifest defines the following export rules. Wildcard rules expand to the entrypoints listed above.

```json
{
	".": {
		"source": "./src/index.ts",
		"types": "./dist/index.d.ts",
		"import": "./dist/index.js",
		"default": "./dist/index.js"
	},
	"./client": {
		"source": "./src/client-entry.ts",
		"types": "./dist/client-entry.d.ts",
		"import": "./dist/client-entry.js",
		"default": "./dist/client-entry.js"
	},
	"./config": {
		"source": "./src/config.ts",
		"types": "./dist/config.d.ts",
		"import": "./dist/config.js",
		"default": "./dist/config.js"
	},
	"./oauth": {
		"source": "./src/oauth.ts",
		"types": "./dist/oauth.d.ts",
		"import": "./dist/oauth.js",
		"default": "./dist/oauth.js"
	},
	"./stdio": {
		"source": "./src/stdio.ts",
		"types": "./dist/stdio.d.ts",
		"import": "./dist/stdio.js",
		"default": "./dist/stdio.js"
	},
	"./package.json": "./package.json"
}
```
