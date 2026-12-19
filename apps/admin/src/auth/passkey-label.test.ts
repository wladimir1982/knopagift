import { PasskeyLabelSchema } from "@knopagift/contracts";
import { describe, expect, it } from "vitest";
import { messages } from "../i18n/messages";
import { isAndroid, suggestPasskeyLabel } from "./passkey-label";

const devices = messages.passkeyForm.devices;

const SAMSUNG_INTERNET =
  "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/29.0 Chrome/136.0.0.0 Mobile Safari/537.36";

describe("suggestPasskeyLabel", () => {
  it.each([
    [SAMSUNG_INTERNET, devices.androidPhone],
    ["Mozilla/5.0 (Linux; Android 10; K) Chrome/140.0.0.0 Safari/537.36", devices.androidTablet],
    ["Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) Mobile Safari/604.1", devices.iphone],
    ["Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X) Safari/604.1", devices.ipad],
    ["Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/140.0.0.0", devices.windows],
    ["Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Version/19.0 Safari/605.1.15", devices.mac],
    ["Mozilla/5.0 (X11; Linux x86_64) Firefox/140.0", devices.other],
  ])("names the device of %s", (userAgent, label) => {
    expect(suggestPasskeyLabel(userAgent)).toBe(label);
  });

  it("proposes only names the API accepts", () => {
    for (const label of Object.values(devices)) {
      expect(PasskeyLabelSchema.safeParse(label).success).toBe(true);
    }
  });
});

describe("isAndroid", () => {
  it("is true on Android only", () => {
    expect(isAndroid(SAMSUNG_INTERNET)).toBe(true);
    expect(isAndroid("Mozilla/5.0 (Windows NT 10.0; Win64; x64)")).toBe(false);
  });
});
