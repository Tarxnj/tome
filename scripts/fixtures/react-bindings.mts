import assert from "node:assert/strict";
import * as React from "react";
import { bindReact } from "@tome/kit/react";

const ui = bindReact(React);
const host = ui.createHostContext<{ readonly session: string }>();
const value: ReturnType<typeof host.useHost> = { session: "current" };
const provider = React.createElement(host.Provider, { value });
assert.equal(provider.props.value, value);
assert.equal(typeof ui.useHeld, "function");
assert.equal(typeof bindReact(React.useSyncExternalStore).useSnapshot, "function");
