import type { AuthEvent } from "../src/auth/auth-provider.ts";
import type { OAuthDeviceCodeInfo } from "../src/oauth.ts";

const options = {
	userCode: "ABCD",
	verificationUri: "https://example.test/activate",
	openBrowserOnConfirm: false,
	copyCodeOnConfirm: false,
} satisfies OAuthDeviceCodeInfo;
const event = { type: "device_code", ...options } satisfies AuthEvent;
const browser: boolean = event.openBrowserOnConfirm;
const clipboard: boolean = event.copyCodeOnConfirm;
void browser;
void clipboard;

// The callbacks and provider events must accept the same device information.
type DeviceEvent = Extract<AuthEvent, { type: "device_code" }>;
const forProvider = (info: OAuthDeviceCodeInfo): DeviceEvent => ({ ...info, type: "device_code" });
const forExtension = (event: DeviceEvent): OAuthDeviceCodeInfo => event;
void [forProvider, forExtension];
