import { messages } from "../i18n/messages";

const devices = messages.passkeyForm.devices;

// Order matters: Android also says "Linux", and iPadOS may say "Mac OS X".
const DEVICES: [RegExp, string][] = [
  [/\biPhone\b/, devices.iphone],
  [/\biPad\b/, devices.ipad],
  [/\bAndroid\b.*\bMobile\b/, devices.androidPhone],
  [/\bAndroid\b/, devices.androidTablet],
  [/\bWindows\b/, devices.windows],
  [/\bMac OS X\b/, devices.mac],
];

/** A name proposed for a new passkey, so the admin only types one if they want another. */
export function suggestPasskeyLabel(userAgent: string): string {
  return DEVICES.find(([pattern]) => pattern.test(userAgent))?.[1] ?? devices.other;
}

export function isAndroid(userAgent: string): boolean {
  return /\bAndroid\b/.test(userAgent);
}
