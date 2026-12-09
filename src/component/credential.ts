import type { ResourceTypeRef, SystemRequest } from "jive-abstract-connector";

export type RequestedResource = ResourceTypeRef;

/** The request for a sign-in, and what the credential it yields can do, in plain words. */
export interface CredentialFor {
  readonly request: SystemRequest;
  readonly warning: string;
}

/**
 * The narrowest skill-sync credential covering `requested`. skill-sync issues one kind of credential: a device token
 * bound to one machine, minted when a passkey approves that machine's sign-in request. The token has no scopes, and
 * every route behind the service's bearer check accepts it. So every set of requested resource types gets the same
 * device token, and the warning says everything that token can do.
 */
export const credentialFor = (_input: { readonly requested: ReadonlyArray<RequestedResource> }): CredentialFor => ({
  request: { scopes: [], parameters: { credential: "device-token" } },
  warning: "skill-sync has one kind of credential, a device token signed in as one machine, with no narrower scopes. "
    + "It can read, write and delete every file of every synced skill, add skills to the synced list, and report folders "
    + "and usage as that machine, until the connection is disconnected.",
});

export const libraryResource = { provider: "skill-files", resourceType: "library" } as const satisfies RequestedResource;
