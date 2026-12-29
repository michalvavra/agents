// Names the plugin's facets and its Antigravity transport share, never exported from the package.

import type { Api } from "@earendil-works/pi-roam/v1";
import type { ProviderTypeId } from "@earendil-works/pi-roam/v1/providers";

/** The pi-ai provider id of Antigravity's model definitions and of the worker's transport. The brand is made here. */
export const ANTIGRAVITY_PROVIDER_ID = "antigravity" as ProviderTypeId;

/** The pi-ai API id the `agy acp` transport implements: one of the plugin's own, which pi-ai's type takes as text. */
export const ANTIGRAVITY_API_ID: Api = "antigravity-acp";

/** The provider's name in Settings, the model picker and error messages. */
export const ANTIGRAVITY_PROVIDER_NAME = "Antigravity";

/**
 * What an answer fails with when its transport closes under it, as at an apply of the plugin. Pi asks such a request
 * again, of the new code: its retry goes by the words "connection closed" (pi-ai's `isRetryableAssistantError`), and an
 * error it doesn't know stops the run.
 */
export const TRANSPORT_CLOSED = "Antigravity's connection closed before the answer was complete.";

/** Names the Antigravity CLI executable; the server passes the one it found to each session worker. */
export const ANTIGRAVITY_COMMAND_ENV = "PI_ANTIGRAVITY_COMMAND";
