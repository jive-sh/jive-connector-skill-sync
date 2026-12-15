# jive-connector-skill-sync

The Jive connector for skill-sync. It gives workflows a library of synced skills they can browse and edit
conditionally. The Convex component opens the sealed device token only after Jive checks the caller, connection
reach, and grant. Workflow steps use the library without handling the token.

## Install

Add the dependency and mount the component in the server's `convex.config.ts`.

```sh
bun add jive-connector-skill-sync
```

```ts
import { defineApp } from "convex/server";
import { v } from "convex/values";
import skillSync from "jive-connector-skill-sync/convex.config.js";

const app = defineApp({ env: { CONNECTION_KEY: v.optional(v.string()) } });
app.use(skillSync, { name: "skillFilesSkillSync", env: { CONNECTION_KEY: app.env.CONNECTION_KEY } });

export default app;
```

The default mount name is `skillFilesSkillSync`. Pass the server's `CONNECTION_KEY` into the component's environment
to seal and open credentials. The component uses `https://skill-sync.jive.sh` by default. An organization lists the
connector with its exported identity, `skillSyncIdentity` from `jive-connector-skill-sync`. The identity declares no
sign-in, because organization sign-in for this connector is pending.

## Requested resources

The new-session selection starts unchecked. Checking the library requests both of its permissions.
`connection.request({ requested })` previews the credential and its access. When the page passes `replacing`, Jive
reads the earlier connection and adds the names of resources the new sign-in would drop.

| Provider | Resource type | Permissions | skill-sync credential |
| --- | --- | --- | --- |
| `skill-files` | `library` | `read` for inventory and text, `write` for conditional file edits | A device token bound to its machine |

Selecting the library requests `{ scopes: [], parameters: { credential: "device-token" } }`. The production
skill-sync service authenticates file requests with a bearer device token and its matching machine header. A token
can read, write and delete every synced file, add skills to the synced list, and report folders and usage as its
machine. See the [skill-sync service source](https://github.com/jive-sh/skill-sync-service/blob/48db48a4ae4367f4fd36f355c971e47c887c0a41/src/index.ts).

Organization sign-in for this connector is pending. The component serves credentials already sealed for its system
and revokes that device token when disconnecting.

## Use the library in a workflow

When the account owner approves a machine, skill-sync issues a device token for that machine. A workflow declares
a named `skill-files/library` resource with `read` to list skills and files or retrieve text, `write` for conditional
edits, or both. The workflow's organization binds that name to the `synced` instance on its own skill-sync connector.

For an edit, supply the hash returned by a read as `ifHash`, or supply null to create a file only when it is absent.
The service checks the condition atomically and a stale write returns `conflict` with the current hash. Reads and
writes transfer UTF-8 text up to 512 KiB.

## Moving from jive-connector-skill-files-skill-sync

The old name was used on a git branch. Rename the dependency to `jive-connector-skill-sync` and import
`jive-connector-skill-sync/convex.config.js`. When importing the provider directly, switch to
`jive-abstract-resource-provider-skill-files`. Keep the existing Convex mount, including any custom mount name.

Upgrade the package on the same deployment with the same `CONNECTION_KEY`. Rows created before resource selection
inherit only `skill-files/library`. Their existing grants still control which callers can read and conditionally write the synced library within the connection’s existing reach.
Keep their connection IDs, bindings and grants in place. The [jive-sh organization installation list](https://github.com/jive-sh/jive-sh-organization/blob/21abd7ac2350908f6e85de471639720f542fba6a/src/convex/installed.ts)
omits this connector. That configuration requires no migration for it.

## Verification

`bun run jive:cicd:audit` checks the built component and runs fixture tests for the credential request, sealed
access, grants and conditional writes against a local skill-sync service fixture.
