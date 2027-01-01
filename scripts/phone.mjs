// Lets Chrome on an Android phone, connected over USB, open the local apps at http://localhost:<port>.
//   pnpm phone        forward the ports with `adb reverse`
//   pnpm phone --off  remove these forwards again
// Cross-platform (Node only). `run` gets everything it touches as arguments, so the tests need neither
// adb nor a phone.
import { execFile } from "node:child_process";
import { connect } from "node:net";

/** Everything `pnpm dev` serves. `open` marks what a person opens on the phone. */
export const APPS = [
  { name: "Admin", port: 5173, open: true },
  { name: "API", port: 4000, open: false },
  { name: "Storefront", port: 3000, open: true },
];

const USAGE = "Usage: pnpm phone [--off]";

/** A problem the person can fix; printed without a stack trace. */
class PhoneError extends Error {}

/** @returns {{ off: boolean }} */
export function parseArguments(args) {
  let off = false;
  for (const arg of args) {
    // pnpm passes the separator of `pnpm phone -- --off` on to the script.
    if (arg === "--") continue;
    if (arg !== "--off") throw new PhoneError(`Unknown argument "${arg}".\n${USAGE}`);
    off = true;
  }
  return { off };
}

/** Reads the output of `adb devices`: one `<serial>\t<state>` line per device. */
export function parseDevices(output) {
  return output
    .split(/\r?\n/)
    .filter((line) => line.includes("\t"))
    .map((line) => {
      const [serial, state] = line.split("\t");
      return { serial: serial.trim(), state: state.trim() };
    });
}

/** The device to use: the one whose serial is in ANDROID_SERIAL, or else the only one connected. */
export function chooseDevice(devices, wantedSerial) {
  const device = wantedSerial
    ? devices.find(({ serial }) => serial === wantedSerial)
    : devices.length === 1
      ? devices[0]
      : undefined;

  if (!device) {
    if (wantedSerial) {
      throw new PhoneError(
        `ANDROID_SERIAL is set to "${wantedSerial}", but that device is not connected.\n` +
          (devices.length > 0 ? `Connected:\n${listDevices(devices)}` : "No device is connected."),
      );
    }
    if (devices.length === 0) {
      throw new PhoneError(
        "No Android device is connected.\n" +
          "Connect the phone with a USB data cable and turn on USB debugging in its developer options.",
      );
    }
    throw new PhoneError(
      `More than one device is connected:\n${listDevices(devices)}\n` +
        "Disconnect the others, or set ANDROID_SERIAL to the serial of the one to use.",
    );
  }

  if (device.state === "unauthorized") {
    throw new PhoneError(
      `The phone ${device.serial} has not allowed USB debugging from this computer.\n` +
        'Unlock it, confirm "Allow USB debugging?" and run the command again.',
    );
  }
  if (device.state.startsWith("no permissions")) {
    throw new PhoneError(
      `This user may not access the phone ${device.serial} (adb reports "${device.state}").\n` +
        "On Linux, install the udev rules for Android devices, then reconnect the cable.",
    );
  }
  if (device.state !== "device") {
    throw new PhoneError(
      `The phone ${device.serial} is not ready (adb reports "${device.state}").\n` +
        "Unlock it, reconnect the cable and run the command again.",
    );
  }
  return device;
}

function listDevices(devices) {
  return devices.map(({ serial, state }) => `  ${serial} (${state})`).join("\n");
}

/**
 * @param {object} options
 * @param {string[]} options.args command-line arguments
 * @param {Record<string, string | undefined>} options.env
 * @param {(args: string[]) => Promise<string>} options.adb runs adb and returns its stdout
 * @param {(port: number) => Promise<boolean>} options.isListening
 * @param {(message: string) => void} options.log
 * @param {(message: string) => void} options.logError
 * @returns {Promise<number>} the exit code
 */
export async function run({ args, env, adb, isListening, log, logError }) {
  try {
    const { off } = parseArguments(args);
    const device = chooseDevice(parseDevices(await adb(["devices"])), env.ANDROID_SERIAL);
    const onDevice = (...command) => adb(["-s", device.serial, ...command]);
    const via = env.ANDROID_SERIAL ? `${device.serial} (from ANDROID_SERIAL)` : device.serial;

    if (off) await disconnect(onDevice, via, log);
    else await connectApps(onDevice, via, isListening, log);
    return 0;
  } catch (error) {
    if (!(error instanceof PhoneError)) throw error;
    logError(error.message);
    return 1;
  }
}

async function connectApps(onDevice, via, isListening, log) {
  for (const { port } of APPS) await onDevice("reverse", `tcp:${port}`, `tcp:${port}`);

  log(`Phone ${via} is connected. Open in Chrome on the phone:`);
  // localhost, not 127.0.0.1: passkeys and ADMIN_ORIGIN belong to it.
  for (const { name, port } of APPS.filter(({ open }) => open)) {
    log(`  ${name}: http://localhost:${port}`);
  }

  const listening = await Promise.all(APPS.map(({ port }) => isListening(port)));
  APPS.forEach(({ name, port }, index) => {
    if (!listening[index]) {
      log(`Warning: ${name} does not answer on 127.0.0.1:${port}. Start the apps with: pnpm dev`);
    }
  });
  log("The forwards last until the phone is disconnected. Remove them with: pnpm phone --off");
}

/** Removes only the forwards this script adds; others may belong to another project. */
async function disconnect(onDevice, via, log) {
  // Each line is `<connection> <port on the phone> <port on the computer>`.
  const rules = (await onDevice("reverse", "--list"))
    .split(/\r?\n/)
    .map((line) => line.trim().split(/\s+/).slice(-2).join(" "));
  const active = APPS.filter(({ port }) => rules.includes(`tcp:${port} tcp:${port}`));

  for (const { port } of active) await onDevice("reverse", "--remove", `tcp:${port}`);
  log(
    active.length > 0
      ? `Removed from phone ${via}: ${active.map(({ name, port }) => `${name} (${port})`).join(", ")}.`
      : `Phone ${via} has no forwards to remove.`,
  );
}

/** Turns a failed adb call into a message that says what to do. */
export function adbError(args, error, stderr) {
  if (error.code === "ENOENT") {
    return new PhoneError(
      "adb was not found on the PATH.\n" +
        "Install Android SDK Platform-Tools (Windows: winget install Google.PlatformTools; " +
        "macOS: brew install android-platform-tools; Debian/Ubuntu: sudo apt install adb), " +
        "then open a new terminal.",
    );
  }
  const reason = error.killed ? "no answer in time" : stderr.trim() || error.message;
  return new PhoneError(`adb ${args.join(" ")} failed: ${reason}`);
}

function runAdb(args) {
  return new Promise((resolve, reject) => {
    execFile("adb", args, { timeout: 30_000, windowsHide: true }, (error, stdout, stderr) => {
      if (error) reject(adbError(args, error, stderr));
      else resolve(stdout);
    });
  });
}

/** Whether 127.0.0.1, the address `adb reverse` connects to, accepts a connection on the port. */
export function isPortListening(port) {
  return new Promise((resolve) => {
    const socket = connect({ host: "127.0.0.1", port });
    const finish = (listening) => {
      socket.destroy();
      resolve(listening);
    };
    socket.setTimeout(2_000, () => finish(false));
    socket.once("connect", () => finish(true));
    socket.once("error", () => finish(false));
  });
}

if (import.meta.main) {
  process.exitCode = await run({
    args: process.argv.slice(2),
    env: process.env,
    adb: runAdb,
    isListening: isPortListening,
    log: console.log,
    logError: console.error,
  });
}
