import { createHash } from "node:crypto";
import { expect, test } from "bun:test";
import { makeFunctionReference } from "convex/server";
import { convexTest } from "convex-test";
import { seal } from "jive-abstract-connector";
import { credentialFor, libraryResource } from "../src/component/credential";
import schema from "../src/component/schema";

const modules = {
  "/convex/_generated/api.js": async () => ({}),
  "/convex/connection.ts": () => import("../src/component/connection"),
  "/convex/libraries.ts": () => import("../src/component/libraries"),
};
const caller = { organization: "org", holder: "workflow:org/refinement" };
const token = "fixture-service-credential";
const machine = "test-connector";
const path = "agentic-collaboration/SKILL.md";
const casePath = "agentic-collaboration/evals/cases/new.json";
const hashOf = (text: string) => createHash("sha256").update(text).digest("hex");

test("the gate reads and writes the synced library with the sealed credential and ifHash", async () => {
  const files = new Map([[path, "# Collaboration\n"]]);
  const initialHash = hashOf(files.get(path)!);
  const puts: Array<{ readonly path: string; readonly ifHash: string | null }> = [];
  const requests: string[] = [];
  const base = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      if (request.headers.get("authorization") !== `Bearer ${token}` || request.headers.get("x-skill-sync-machine") !== machine) {
        return new Response(null, { status: 401 });
      }
      const url = new URL(request.url);
      requests.push(`${request.method} ${url.pathname}`);
      if (url.pathname === "/skills") {
        return Response.json({ skills: [{ name: "agentic-collaboration", files: files.size, editedAt: 123, editedBy: machine }] });
      }
      if (url.pathname === "/files" && request.method === "PUT") {
        const write = await request.json() as { path: string; content: string; hash: string; ifHash: string | null };
        const old = files.get(write.path);
        const currentHash = old === undefined ? null : hashOf(old);
        puts.push({ path: write.path, ifHash: write.ifHash });
        if (write.ifHash !== currentHash) return Response.json({ currentHash }, { status: 409 });
        const text = Buffer.from(write.content, "base64").toString("utf8");
        if (hashOf(text) !== write.hash) return new Response(null, { status: 400 });
        files.set(write.path, text);
        return Response.json({ ok: true });
      }
      if (url.pathname === "/files") {
        // A tombstone-only page must advance; the actual service ends on an empty page.
        const since = Number(url.searchParams.get("since"));
        if (since === 0) return Response.json({ cursor: 1, files: [{ path: "agentic-collaboration/deleted.md", hash: null }] });
        if (since === 1) return Response.json({ cursor: 2, files: Array.from(files, ([path, text]) => ({ path, hash: hashOf(text) })) });
        return Response.json({ cursor: 2, files: [] });
      }
      const text = [...files.values()].find((text) => url.pathname === `/content/${hashOf(text)}`);
      return text === undefined ? new Response(null, { status: 404 }) : new Response(text);
    },
  });
  const key = `1:${Buffer.alloc(32, 9).toString("base64")}`;
  const before = { CONNECTION_KEY: process.env["CONNECTION_KEY"], SKILL_SYNC_API_URL: process.env["SKILL_SYNC_API_URL"] };
  process.env["CONNECTION_KEY"] = key;
  process.env["SKILL_SYNC_API_URL"] = base.url.origin;
  try {
    const app = convexTest(schema, modules);
    const credential = await seal(key, JSON.stringify({ token, machine }), JSON.stringify(["org", "skill-sync"]));
    if (typeof credential === "string") throw new Error("could not seal fixture credential");
    const stored = await app.mutation(makeFunctionReference<"mutation">("connection:store"), {
      ...credential,
      organization: "org",
      system: "skill-sync",
      account: { id: "fixture", name: "Fixture account" },
      reach: ["synced"],
      refreshable: false,
      expiresAt: null,
      resources: [libraryResource],
    });
    const { connection } = stored;
    expect(connection).toBeString();
    const requested = [libraryResource];
    const offers = await app.query(makeFunctionReference<"query">("connection:offers"), {});
    expect(offers).toEqual([{
      ...libraryResource, label: expect.any(String), description: expect.any(String), permissions: ["read", "write"],
    }]);
    const request = makeFunctionReference<"query">("connection:request");
    const plan = credentialFor({ requested });
    const replacing = { connection, organization: caller.organization };
    expect(await app.query(request, { requested })).toMatchObject(plan);
    expect(await app.query(request, { requested, replacing })).toMatchObject(plan);
    expect(await app.query(request, { requested: [], replacing })).toMatchObject({ status: "refused" });
    expect(await app.action(makeFunctionReference<"action">("connection:connect"), {
      organization: caller.organization, reach: ["synced"], blob: JSON.stringify({ token, machine }), requested,
    })).toEqual({ status: "refused", reason: "connecting failed: skill-sync sign-in is awaiting an organization connection flow" });

    // Simulate a row stored before sign-in selections were recorded.
    await app.run(async (ctx) => {
      const row = await ctx.db.query("connections").unique();
      if (row === null) throw new Error("missing fixture connection");
      await ctx.db.patch(row._id, { resources: undefined });
    });
    const allow = (permissions: ReadonlyArray<string>) => app.mutation(makeFunctionReference<"mutation">("connection:allow"), {
      connection,
      organization: caller.organization,
      holder: caller.holder,
      grants: permissions.map((permission) => ({ resourceType: "library", instance: "synced", permission })),
    });
    const call = (name: string, args: Record<string, unknown> = {}, id = "synced") => app.action(
      makeFunctionReference<"action">(`libraries:${name}`),
      { connection, caller, id, ...args },
    );

    expect(await call("readFile", { path })).toMatchObject({ status: "refused" });
    await allow(["read"]);
    expect(await call("readFile", { path }, "elsewhere")).toMatchObject({ status: "refused" });
    expect(await call("writeFile", { path, text: "new", ifHash: initialHash })).toMatchObject({ status: "refused" });
    expect(requests).toEqual([]);

    expect(await call("listSkills")).toEqual({
      status: "listed", skills: [{ name: "agentic-collaboration", files: 1, editedAt: 123, editedBy: machine }],
    });
    expect(await call("listFiles")).toEqual({ status: "listed", files: [], nextCursor: "1" });
    expect(await call("listFiles", { cursor: "1" })).toEqual({ status: "listed", files: [{ path, hash: initialHash }], nextCursor: "2" });
    expect(await call("listFiles", { cursor: "2" })).toEqual({ status: "listed", files: [], nextCursor: null });
    const read = await call("readFile", { path });
    expect(read).toEqual({ status: "found", text: "# Collaboration\n", hash: initialHash });

    await allow(["read", "write"]);
    const text = "# Collaboration 🌱\n";
    const hash = hashOf(text);
    expect(await call("writeFile", { path, text, ifHash: read.hash })).toEqual({ status: "written", hash });
    expect(await call("writeFile", { path, text: "stale", ifHash: read.hash })).toEqual({ status: "conflict", currentHash: hash });
    expect(await call("writeFile", { path: casePath, text: "{}", ifHash: null })).toEqual({ status: "written", hash: hashOf("{}") });
    expect(await call("readFile", { path })).toEqual({ status: "found", text, hash });
    expect(puts).toEqual([{ path, ifHash: initialHash }, { path, ifHash: initialHash }, { path: casePath, ifHash: null }]);

    files.set(path, token);
    const secret = await call("readFile", { path });
    expect(JSON.stringify(secret)).not.toContain(token);
    expect(secret).toMatchObject({ status: "refused" });
  } finally {
    base.stop(true);
    for (const [name, value] of Object.entries(before)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
});
