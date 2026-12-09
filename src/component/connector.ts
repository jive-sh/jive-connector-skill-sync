import { defineConnector } from "jive-abstract-connector";
import { skillFiles } from "jive-abstract-resource-provider-skill-files";
import { system } from "./system";

/** The system's code is in system.ts; the functions are in connection.ts and one file per resource type. */
export const connector: ReturnType<typeof defineConnector<readonly [typeof skillFiles], ReturnType<typeof system.tokenOf>>> =
  defineConnector({ providers: [skillFiles], system });
