import { Effect, Schema } from "effect";
import type { ConnectorSystem, SystemFailure } from "jive-abstract-connector";
import type { skillFiles } from "jive-abstract-resource-provider-skill-files";
import { skillSyncIdentity } from "../client/index";
import { credentialFor, libraryResource } from "./credential";

const LIBRARY = "synced";
const MAX_TEXT_BYTES = 512 * 1024;
const Hash = Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/));
const Token = Schema.Struct({ token: Schema.NonEmptyString, machine: Schema.NonEmptyString });
type Token = typeof Token.Type;
type SkillSyncSystem = ConnectorSystem<readonly [typeof skillFiles], Token>;

const Path = Schema.String.check(Schema.makeFilter((path) => (
  path.length > 0 && path.length <= 512
  && !path.includes("\\") && !path.includes("\0")
  && !/^[A-Za-z]:/.test(path)
  && path.split("/").every((part) => part !== "" && part !== "." && part !== "..")
)));
const FilePage = Schema.Struct({
  cursor: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  files: Schema.Array(Schema.Struct({ path: Path, hash: Schema.NullOr(Hash) })).check(Schema.isMaxLength(500)),
});
const Skills = Schema.Struct({
  skills: Schema.Array(Schema.Struct({
    name: Schema.String,
    files: Schema.Finite,
    editedAt: Schema.NullOr(Schema.Finite),
    editedBy: Schema.NullOr(Schema.String),
  })).check(Schema.isMaxLength(8000)),
});
const Conflict = Schema.Struct({ currentHash: Schema.NullOr(Hash) });
const Written = Schema.Struct({ ok: Schema.Literal(true) });

const failure = (message: string, code?: string): SystemFailure => ({
  _tag: "SystemFailure",
  message,
  ...(code === undefined ? {} : { code }),
});

const requireLibrary = (input: { readonly id: string; readonly immutableIds: ReadonlyArray<string> | null }) =>
  input.id === LIBRARY && input.immutableIds === null
    ? Effect.void
    : Effect.fail(failure("the connection does not identify that library"));

const unsupported = () => Effect.fail(failure("this connection's library is managed by skill-sync"));
const valid = <S extends Schema.Top>(schema: S, value: unknown, message: string) =>
  Schema.decodeUnknownEffect(schema)(value).pipe(Effect.mapError(() => failure(message)));

const readJson = <S extends Schema.Top>(schema: S, response: Response) => Effect.gen(function* () {
  const message = "skill-sync returned an invalid reply";
  const json = yield* Effect.tryPromise({ try: () => response.json() as Promise<unknown>, catch: () => failure(message) });
  return yield* valid(schema, json, message);
});

const sha256 = (bytes: Uint8Array<ArrayBuffer>) => Effect.tryPromise({
  try: async () => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)), (byte) => byte.toString(16).padStart(2, "0")).join(""),
  catch: () => failure("the file's hash could not be computed"),
});

const textDecoder = () => new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

const contentOf = (response: Response) => Effect.tryPromise({
  try: async () => {
    const reader = response.body?.getReader();
    if (reader === undefined) throw new Error("missing content");
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      while (true) {
        const read = await reader.read();
        if (read.done) break;
        size += read.value.length;
        if (size > MAX_TEXT_BYTES) throw new Error("file too large");
        chunks.push(read.value);
      }
    } finally {
      await reader.cancel();
      reader.releaseLock();
    }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.length;
    }
    const text = textDecoder().decode(bytes);
    if (text.includes("\0")) throw new Error("binary content");
    return { text, bytes };
  },
  catch: () => failure("skill-sync did not return a UTF-8 text file within 512 KiB"),
});

/** Transport for a credential already sealed by the component. Acquisition is a separate sign-in decision. */
export const system: SkillSyncSystem = {
  system: skillSyncIdentity.system,
  credentialFor,
  // Earlier connectors only used sealed device tokens, which authorize every library route for their own machine.
  legacyResources: [libraryResource],
  refusals: { signInPending: "skill-sync sign-in is awaiting an organization connection flow" },
  exchange: () => Effect.fail(failure("sign-in is unavailable", "signInPending")),
  refresh: () => Effect.fail(failure("this credential cannot be refreshed")),
  tokenOf: (blob) => Schema.decodeUnknownSync(Token)(JSON.parse(blob)),
  secretsOf: ({ token }) => [token],
  end: ({ token }) => Effect.asVoid(request(token, "/cli/token", { method: "DELETE" })),
  issue: () => Effect.succeed({ status: "unavailable", reason: "use the library through the connector" }),
  resources: {
    library: {
      create: unsupported,
      update: unsupported,
      remove: unsupported,
      get: ({ id, immutableIds }) => Effect.succeed(id === LIBRARY && immutableIds === null
        ? { status: "found", resource: { id } }
        : { status: "missing" }),
      list: () => Effect.succeed([{ id: LIBRARY }]),
      listSkills: (input) => Effect.gen(function* () {
        yield* requireLibrary(input);
        const response = yield* request(input.token, "/skills");
        const { skills } = yield* readJson(Skills, response);
        return { status: "listed", skills: [...skills] };
      }),
      listFiles: (input) => Effect.gen(function* () {
        yield* requireLibrary(input);
        const cursor = input.cursor === undefined ? 0 : Number(input.cursor);
        if (!Number.isSafeInteger(cursor) || cursor < 0 || (input.cursor !== undefined && String(cursor) !== input.cursor)) {
          return yield* Effect.fail(failure("invalid file listing cursor"));
        }
        const page = yield* filesAt(input.token, cursor);
        return {
          status: "listed",
          files: page.files.flatMap(({ path, hash }) => hash === null ? [] : [{ path, hash }]),
          nextCursor: page.files.length === 0 ? null : String(page.cursor),
        };
      }),
      readFile: (input) => Effect.gen(function* () {
        yield* requireLibrary(input);
        const path = yield* valid(Path, input.path, "invalid skill file path");
        const hash = yield* hashAt(input.token, path);
        if (hash === null) return { status: "missing" };
        const response = yield* request(input.token, `/content/${hash}`);
        const { text, bytes } = yield* contentOf(response);
        if ((yield* sha256(bytes)) !== hash) return yield* Effect.fail(failure("skill-sync returned content with a different hash"));
        return { status: "found", hash, text };
      }),
      writeFile: (input) => Effect.gen(function* () {
        yield* requireLibrary(input);
        const path = yield* valid(Path, input.path, "invalid skill file path");
        const ifHash = yield* valid(Schema.NullOr(Hash), input.ifHash, "ifHash must be a SHA-256 hash or null");
        const bytes = new TextEncoder().encode(input.text);
        if (bytes.length > MAX_TEXT_BYTES || input.text.includes("\0") || textDecoder().decode(bytes) !== input.text) {
          return yield* Effect.fail(failure("only UTF-8 text files up to 512 KiB can be written"));
        }
        const hash = yield* sha256(bytes);
        const content = btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join(""));
        const response = yield* request(input.token, "/files", {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ path, ifHash, hash, content, editedAt: Date.now() }),
        }, 409);
        if (response.status === 409) {
          const { currentHash } = yield* readJson(Conflict, response);
          return { status: "conflict", currentHash };
        }
        yield* readJson(Written, response);
        return { status: "written", hash };
      }),
    },
  },
};

const request = (credential: Token, path: string, init?: RequestInit, allowedStatus?: number) => Effect.gen(function* () {
  const response = yield* Effect.tryPromise({
    try: (signal) => {
      const base = new URL(process.env["SKILL_SYNC_API_URL"] ?? "https://skill-sync.jive.sh");
      const loopback = base.protocol === "http:" && base.hostname === "127.0.0.1";
      if ((!loopback && base.protocol !== "https:") || base.username || base.password) throw new Error("invalid service origin");
      const headers = new Headers(init?.headers);
      headers.set("authorization", `Bearer ${credential.token}`);
      headers.set("x-skill-sync-machine", credential.machine);
      return fetch(new URL(path, base.origin), { ...init, headers, redirect: "error", signal });
    },
    catch: () => failure("skill-sync could not be reached"),
  });
  if (!response.ok && response.status !== allowedStatus) return yield* Effect.fail(failure(`skill-sync returned HTTP ${response.status}`));
  return response;
});

const filesAt = (token: Token, cursor: number) => Effect.gen(function* () {
  const response = yield* request(token, `/files?since=${cursor}`);
  const page = yield* readJson(FilePage, response);
  if (page.files.length > 0 && page.cursor <= cursor) return yield* Effect.fail(failure("the skill-sync file listing cursor did not advance"));
  return page;
});

const hashAt = (token: Token, path: string) => Effect.gen(function* () {
  let cursor = 0;
  for (;;) {
    const page = yield* filesAt(token, cursor);
    const found = page.files.find((file) => file.path === path);
    if (found !== undefined) return found.hash;
    if (page.files.length === 0) return null;
    cursor = page.cursor;
  }
});
