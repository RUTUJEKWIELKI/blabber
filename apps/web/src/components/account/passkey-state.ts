export type PasskeySectionState = "unsupported" | "loading" | "loadFailed" | "ready";

/**
 * Exactly one state at a time: unsupported shows no Add form, a load
 * failure shows retry instead of an empty list + Add, and Add only
 * appears once the existing passkeys actually loaded.
 */
export function passkeySectionState(input: {
  supported: boolean;
  loaded: boolean;
  loadFailed: boolean;
}): PasskeySectionState {
  if (!input.supported) return "unsupported";
  if (input.loadFailed) return "loadFailed";
  if (!input.loaded) return "loading";
  return "ready";
}

