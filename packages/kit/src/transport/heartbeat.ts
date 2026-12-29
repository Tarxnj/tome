// Browsers reply to socket pings but hide their control frames from JavaScript.
export const heartbeatIntervalMs = 25_000;
export const heartbeatFrame = '{"heartbeat":1}';
