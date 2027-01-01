import assert from "node:assert/strict";
import { createServer } from "node:net";
import { describe, it } from "node:test";
import { adbError, isPortListening, parseDevices, run } from "./phone.mjs";

const PHONE = "PHONE1\tdevice";
const TABLET = "TABLET2\tdevice";

/** Runs the script with a fake adb that knows the given devices and forwards. */
async function phone({
  args = [],
  env = {},
  devices = [PHONE],
  rules = [],
  stopped = [],
  fail,
} = {}) {
  const calls = [];
  const out = [];
  const errors = [];
  const code = await run({
    args,
    env,
    adb: async (command) => {
      calls.push(command.join(" "));
      const failure = fail?.(command);
      if (failure) throw failure;
      if (command[0] === "devices") {
        return `List of devices attached\r\n${devices.join("\r\n")}\r\n\r\n`;
      }
      return command.includes("--list") ? `${rules.join("\n")}\n\n` : "";
    },
    isListening: async (port) => !stopped.includes(port),
    log: (message) => out.push(message),
    logError: (message) => errors.push(message),
  });
  return { code, calls, out: out.join("\n"), errors: errors.join("\n") };
}

describe("pnpm phone", () => {
  it("forwards the three ports and prints what to open", async () => {
    const { code, calls, out, errors } = await phone();

    assert.equal(code, 0);
    assert.deepEqual(calls, [
      "devices",
      "-s PHONE1 reverse tcp:5173 tcp:5173",
      "-s PHONE1 reverse tcp:4000 tcp:4000",
      "-s PHONE1 reverse tcp:3000 tcp:3000",
    ]);
    assert.match(out, /Admin: http:\/\/localhost:5173/);
    assert.match(out, /Storefront: http:\/\/localhost:3000/);
    assert.doesNotMatch(out, /Warning/);
    assert.equal(errors, "");
  });

  it("warns about each app that does not answer, without failing", async () => {
    const { code, out } = await phone({ stopped: [5173, 3000] });

    assert.equal(code, 0);
    const warnings = out.split("\n").filter((line) => line.startsWith("Warning"));
    assert.equal(warnings.length, 2);
    assert.match(warnings[0], /Admin .*127\.0\.0\.1:5173.*pnpm dev/);
    assert.match(warnings[1], /Storefront .*127\.0\.0\.1:3000.*pnpm dev/);
  });

  it("rejects an unknown argument before it calls adb", async () => {
    const { code, calls, errors } = await phone({ args: ["--of"] });

    assert.equal(code, 1);
    assert.deepEqual(calls, []);
    assert.match(errors, /Unknown argument "--of"/);
    assert.match(errors, /Usage: pnpm phone \[--off\]/);
  });
});

describe("pnpm phone --off", () => {
  const args = ["--off"];

  it("removes only its own forwards", async () => {
    const { code, calls, out } = await phone({
      args,
      rules: [
        "UsbFfs tcp:5173 tcp:5173",
        "UsbFfs tcp:4000 tcp:4000",
        "UsbFfs tcp:3000 tcp:8080",
        "UsbFfs tcp:9000 tcp:9000",
      ],
    });

    assert.equal(code, 0);
    assert.deepEqual(calls.slice(1), [
      "-s PHONE1 reverse --list",
      "-s PHONE1 reverse --remove tcp:5173",
      "-s PHONE1 reverse --remove tcp:4000",
    ]);
    assert.match(out, /Removed from phone PHONE1: Admin \(5173\), API \(4000\)\./);
  });

  it("succeeds when there is nothing to remove", async () => {
    const { code, calls, out } = await phone({ args });

    assert.equal(code, 0);
    assert.equal(calls.length, 2);
    assert.match(out, /no forwards to remove/);
  });

  it("accepts the separator of `pnpm phone -- --off`", async () => {
    const { calls } = await phone({ args: ["--", "--off"] });

    assert.equal(calls[1], "-s PHONE1 reverse --list");
  });
});

describe("the choice of the device", () => {
  const failures = [
    { name: "no device", devices: [], message: /No Android device is connected[^]*USB debugging/ },
    {
      name: "a phone that has not allowed USB debugging",
      devices: ["PHONE1\tunauthorized"],
      message: /has not allowed USB debugging[^]*Allow USB debugging\?/,
    },
    {
      name: "a phone that Linux does not let the user access",
      devices: ["PHONE1\tno permissions (missing udev rules?); see [http://example.com]"],
      message: /may not access the phone PHONE1[^]*udev rules/,
    },
    { name: "an offline phone", devices: ["PHONE1\toffline"], message: /not ready .*"offline"/ },
    {
      name: "two devices",
      devices: [PHONE, TABLET],
      message: /More than one device[^]*PHONE1 \(device\)[^]*TABLET2 \(device\)[^]*ANDROID_SERIAL/,
    },
    {
      name: "ANDROID_SERIAL of a device that is not connected",
      devices: [PHONE],
      env: { ANDROID_SERIAL: "OTHER" },
      message: /ANDROID_SERIAL is set to "OTHER"[^]*PHONE1 \(device\)/,
    },
    {
      name: "ANDROID_SERIAL of an unauthorised device",
      devices: [PHONE, "TABLET2\tunauthorized"],
      env: { ANDROID_SERIAL: "TABLET2" },
      message: /TABLET2 has not allowed USB debugging/,
    },
  ];

  for (const { name, devices, env, message } of failures) {
    it(`explains ${name} and forwards nothing`, async () => {
      const { code, calls, errors } = await phone({ devices, env });

      assert.equal(code, 1);
      assert.deepEqual(calls, ["devices"]);
      assert.match(errors, message);
    });
  }

  it("uses ANDROID_SERIAL when several devices are connected, and says so", async () => {
    const { code, calls, out } = await phone({
      devices: [PHONE, TABLET],
      env: { ANDROID_SERIAL: "TABLET2" },
    });

    assert.equal(code, 0);
    assert.equal(calls[1], "-s TABLET2 reverse tcp:5173 tcp:5173");
    assert.match(out, /TABLET2 \(from ANDROID_SERIAL\)/);
  });
});

describe("adb failures", () => {
  it("says how to install adb when it is missing", async () => {
    const missing = Object.assign(new Error("spawn adb ENOENT"), { code: "ENOENT" });
    const { code, errors } = await phone({ fail: (command) => adbError(command, missing, "") });

    assert.equal(code, 1);
    assert.match(errors, /adb was not found on the PATH[^]*Platform-Tools/);
  });

  it("repeats what adb reported", async () => {
    const failed = Object.assign(new Error("Command failed"), { code: 1 });
    const { code, errors } = await phone({
      fail: (command) => adbError(command, failed, "error: closed\n"),
    });

    assert.equal(code, 1);
    assert.equal(errors, "adb devices failed: error: closed");
  });

  it("does not claim success when a forward fails", async () => {
    const failed = Object.assign(new Error("Command failed"), { code: 1 });
    const { code, out, errors } = await phone({
      fail: (command) =>
        command.includes("tcp:4000") ? adbError(command, failed, "error: closed\n") : undefined,
    });

    assert.equal(code, 1);
    assert.equal(out, "");
    assert.match(errors, /reverse tcp:4000 tcp:4000 failed: error: closed/);
  });

  it("says when adb did not answer in time", async () => {
    const killed = Object.assign(new Error("Command failed"), { killed: true });
    const { code, errors } = await phone({ fail: (command) => adbError(command, killed, "") });

    assert.equal(code, 1);
    assert.equal(errors, "adb devices failed: no answer in time");
  });

  it("does not hide a bug in the script", async () => {
    await assert.rejects(phone({ fail: () => new TypeError("bug") }), TypeError);
  });
});

describe("parseDevices", () => {
  it("ignores the messages of a starting adb server", () => {
    const output = "* daemon not running; starting now\nList of devices attached\nA\tdevice\n";

    assert.deepEqual(parseDevices(output), [{ serial: "A", state: "device" }]);
  });
});

describe("isPortListening", () => {
  it("tells an open port from a closed one", async () => {
    const server = createServer();
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address();

    assert.equal(await isPortListening(port), true);
    await new Promise((resolve) => server.close(resolve));
    assert.equal(await isPortListening(port), false);
  });
});
