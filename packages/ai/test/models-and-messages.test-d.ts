import { parseStreamingJson } from "../src/utils/json-parse.ts";
import type { JsonRepresentation, Model, ToolResultMessage } from "../src/public-types.ts";
import type { ApiStreamOptions, ProviderStreamOptions } from "../src/provider-options.ts";

const chat: Model<"openai-completions">["compat"] = { supportsStore: true };
// @ts-expect-error A provider cannot use another protocol's settings.
const other: Model<"google-vertex">["compat"] = { supportsStore: true };
// @ts-expect-error A custom protocol cannot accept built-in compatibility options.
const custom: Model<"custom">["compat"] = chat;
const providerOptions = (options: ApiStreamOptions<"custom">): ProviderStreamOptions => options;

type Item = { name: string; score?: number };
type Rows = JsonRepresentation<readonly [Item, readonly Item[]]>;
const rows: Rows = [{ name: "title" }, [{ name: "match", score: 1 }]];
// @ts-expect-error A JSON projection preserves a tuple's position and mutability.
rows[0] = { name: "changed" };
type NonSerializable = ToolResultMessage<{ call(): void }>;
const invalid = (message: NonSerializable): never => message;
void [chat, other, custom, providerOptions, rows, invalid];

const preview = parseStreamingJson("null");
// @ts-expect-error A complete stream can have a scalar or null at the root.
preview.name;
const specific = parseStreamingJson<Item>('{"name": "named"}');
void specific.name;
