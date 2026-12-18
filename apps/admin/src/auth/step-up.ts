import { adminAuthStepUp, adminAuthStepUpOptions } from "../api";
import { errorCode } from "./errors";
import { confirmWithPasskey } from "./passkeys";

/**
 * Runs a sensitive action. When the API wants a fresh passkey confirmation (none in the last 10
 * minutes, ADR-0006), asks for it and runs the action once more. The API decides, not a local
 * clock, so a wrong time on the phone changes nothing.
 */
export async function withStepUp<T>(action: () => Promise<T>): Promise<T> {
  try {
    return await action();
  } catch (error) {
    if (errorCode(error) !== "step_up_required") throw error;
  }
  const credential = await confirmWithPasskey(await adminAuthStepUpOptions());
  await adminAuthStepUp({ credential });
  return action();
}
