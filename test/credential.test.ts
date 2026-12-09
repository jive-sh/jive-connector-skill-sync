import { expect, test } from "bun:test";
import { skillFiles } from "jive-abstract-resource-provider-skill-files";
import { credentialFor, libraryResource } from "../src/component/credential";

test("the sole skill-files resource asks for a machine-bound device token", () => {
  expect(skillFiles.kind).toBe(libraryResource.provider);
  expect(Object.keys(skillFiles.resourceTypes)).toEqual([libraryResource.resourceType]);
  expect(skillFiles.resourceTypes.library.permissions).toEqual(["read", "write"]);
  expect(credentialFor({ requested: [libraryResource] }).request)
    .toEqual({ scopes: [], parameters: { credential: "device-token" } });
});

test("the plan for a repeated type still asks for one device token", () => {
  expect(credentialFor({ requested: [libraryResource, libraryResource] }))
    .toEqual(credentialFor({ requested: [libraryResource] }));
});

test("the warning describes the machine's access to synced files", () => {
  const { warning } = credentialFor({ requested: [libraryResource] });
  expect(warning).toContain("one kind of credential");
  expect(warning).toContain("no narrower scopes");
  expect(warning).toContain("read, write and delete every file of every synced skill");
  expect(warning.split(". ").length).toBeLessThanOrEqual(2);
});
