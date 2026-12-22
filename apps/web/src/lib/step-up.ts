/**
 * Step-up confirmation bridge.
 *
 * The server refuses sensitive actions (data export, account
 * deletion/deactivation, bot token issuing, staff mutations) with
 * "Step-up authentication required" until the session is fresh or a
 * short grant is minted via account.stepUp. The tRPC link and the
 * REST bot-token calls funnel that refusal into requestStepUp(),
 * which the StepUpDialog host answers with a confirmation dialog;
 * the original call is then retried once.
 */

export const STEP_UP_REQUIRED_MESSAGE = "Step-up authentication required";
export const STEP_UP_INVALID_MESSAGE = "That confirmation did not match";

type StepUpHandler = () => Promise<boolean>;

let handler: StepUpHandler | null = null;
let pending: Promise<boolean> | null = null;

export function registerStepUpHandler(next: StepUpHandler | null) {
  handler = next;
}

/** Ask the user to confirm their identity; resolves true on success. */
export function requestStepUp(): Promise<boolean> {
  if (!handler) return Promise.resolve(false);
  pending ??= handler().finally(() => {
    pending = null;
  });
  return pending;
}

export function isStepUpError(error: unknown): boolean {
  return (
    error instanceof Error && error.message === STEP_UP_REQUIRED_MESSAGE
  );
}
