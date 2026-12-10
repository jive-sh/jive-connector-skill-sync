import type { ConnectorIdentity } from "jive-abstract-connector";

/** Organization sign-in for skill-sync is pending. An organization can mount this connector before it has one. */
export const skillSyncIdentity = {
  system: "skill-sync",
  name: "skill-sync",
  connect: null,
} as const satisfies ConnectorIdentity;
