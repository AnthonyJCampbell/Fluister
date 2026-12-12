// The quit sequence (SPEC §4.11), Electron-free so the unit test can check its order and its deadline.
// The microphone goes first and on its own (rule §2.3): nothing that follows can keep it open by hanging. Then the
// dictation, engine and logs get `workTimeoutMs`. A last timer ends the process whatever happened, also when
// app.quit() itself never completes.

export interface QuitSteps {
  /** Disposes the recorder window. */
  closeMicrophone(): void;
  /** Aborts the dictation, unregisters shortcuts, kills the engine, flushes the logs. */
  work(): Promise<void>;
  /** Removes the tray and calls app.quit(). */
  finish(): void;
  /** Ends the process at once (app.exit(0)). */
  exit(): void;
  onError(err: unknown): void;
}

export interface QuitTiming {
  workTimeoutMs: number;
  /** From the start of the quit; longer than workTimeoutMs, so an orderly quit gets to finish first. */
  exitAfterMs: number;
}

export const QUIT_TIMING: QuitTiming = { workTimeoutMs: 5_000, exitAfterMs: 7_000 };

export function runQuit(steps: QuitSteps, timing: QuitTiming = QUIT_TIMING): void {
  // Never cancelled: if the process ends in time, it ends with it.
  setTimeout(() => steps.exit(), timing.exitAfterMs);
  try {
    steps.closeMicrophone();
  } catch (err) {
    steps.onError(err);
  }
  const work = steps.work().catch((err: unknown) => steps.onError(err));
  const timeout = new Promise<void>((resolve) => setTimeout(resolve, timing.workTimeoutMs));
  void Promise.race([work, timeout]).finally(() => steps.finish());
}
