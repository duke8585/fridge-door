import { resolve } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RecipeInput, User } from "../../shared/schema";
import worker, { mcpApi } from "../../worker/index";
import * as repo from "../../worker/repo";
import { b64url } from "../../worker/session";
import { type AuthedInit, authedRequest, fakeD1, fakeR2, oauthBindings, type StoredObject, TEST_LOGINS, TEST_ORIGIN, TEST_SECRET } from "./fakes";

let env: Record<string, unknown>;
let sqlite: DatabaseSync;
let objects: Map<string, StoredObject>;

beforeEach(() => {
  const db = fakeD1(resolve(import.meta.dirname, "../../migrations"));
  sqlite = db.sqlite;
  const r2 = fakeR2();
  objects = r2.objects;
  env = { ...oauthBindings(), DB: db.d1, COVERS: r2.r2, ASSETS: {} as Fetcher, SESSION_SECRET: TEST_SECRET, LOGINS: TEST_LOGINS };
});
afterEach(() => {
  vi.unstubAllGlobals();
});

/** Work a request handed to waitUntil, to await after its reply. */
let background: Promise<unknown>[] = [];
beforeEach(() => {
  background = [];
});
const ctx = (): ExecutionContext =>
  ({ waitUntil: (p: Promise<unknown>) => background.push(p), passThroughOnException: () => {}, props: {} }) as unknown as ExecutionContext;
const call = async (path: string, init: AuthedInit = {}): Promise<Response> =>
  (await worker.fetch((await authedRequest(`${TEST_ORIGIN}${path}`, init)) as never, env as never, ctx())) as Response;

const REDIRECT = "https://client.example/callback";

/** Set-Cookie headers of a response as a Cookie header (name=value pairs). */
const cookiesOf = (res: Response): string =>
  res.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");

async function register(name = "Claude"): Promise<string> {
  const res = await call("/register", {
    as: null,
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ redirect_uris: [REDIRECT], client_name: name, token_endpoint_auth_method: "none" }),
  });
  expect(res.status).toBe(201);
  return ((await res.json()) as { client_id: string }).client_id;
}

async function pkce(): Promise<{ verifier: string; challenge: string }> {
  const verifier = b64url(crypto.getRandomValues(new Uint8Array(32)));
  return { verifier, challenge: b64url(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))) };
}

const authorizePath = (clientId: string, challenge: string): string =>
  `/authorize?${new URLSearchParams({
    response_type: "code",
    client_id: clientId,
    redirect_uri: REDIRECT,
    state: "st-1",
    code_challenge: challenge,
    code_challenge_method: "S256",
    resource: `${TEST_ORIGIN}/mcp`,
  })}`;

/** GET /authorize as `as`: the approval page, its handle and the consent binding cookie. */
async function consentPage(clientId: string, challenge: string, as: User) {
  const res = await call(authorizePath(clientId, challenge), { as });
  const html = await res.text();
  const handle = html.match(/name="handle" value="([^"]+)"/)?.[1];
  return { res, html, handle: handle!, binding: cookiesOf(res) };
}

const approve = (fields: Record<string, string>, as: User | null, binding: string): Promise<Response> =>
  call("/authorize", {
    as,
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", cookie: binding },
    body: new URLSearchParams(fields).toString(),
  });

/** The whole browser + client dance: register, approve as `as`, exchange the code. Returns an access token. */
async function connect(as: User): Promise<string> {
  const clientId = await register();
  const { verifier, challenge } = await pkce();
  const page = await consentPage(clientId, challenge, as);
  const res = await approve({ handle: page.handle, user: as, action: "approve" }, as, page.binding);
  expect(res.status).toBe(302);
  const code = new URL(res.headers.get("location")!).searchParams.get("code")!;
  const token = await call("/token", {
    as: null,
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: REDIRECT,
      client_id: clientId,
      code_verifier: verifier,
      resource: `${TEST_ORIGIN}/mcp`,
    }).toString(),
  });
  expect(token.status).toBe(200);
  return ((await token.json()) as { access_token: string }).access_token;
}

type RpcResult = { result?: any; error?: { code: number; message: string } };

async function rpc(token: string, method: string, params: unknown = {}): Promise<RpcResult> {
  const res = await call("/mcp", {
    as: null,
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      "mcp-protocol-version": "2025-06-18",
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  expect(res.status).toBe(200);
  const text = await res.text();
  const data = res.headers.get("content-type")?.includes("text/event-stream")
    ? text
        .split("\n")
        .filter((l) => l.startsWith("data: "))
        .map((l) => l.slice(6))
        .at(-1)!
    : text;
  return JSON.parse(data) as RpcResult;
}

type ToolOutput = { isError?: boolean; text: string; data: any };

async function tool(token: string, name: string, args: Record<string, unknown>): Promise<ToolOutput> {
  const { result, error } = await rpc(token, "tools/call", { name, arguments: args });
  if (error) throw new Error(`${name}: ${error.message}`);
  const text = (result.content as { text: string }[]).map((c) => c.text).join("\n");
  return { isError: result.isError, text, data: result.structuredContent };
}

const dal = (over: Partial<RecipeInput> = {}): RecipeInput => ({
  title: "Red lentil dal",
  yield: { amount: 4, unit: "servings" },
  time: { total_min: 45, active_min: 15 },
  sections: [
    {
      ingredients: [
        { item: "red lentils", qty: 200, unit: "g", prep: "washed twice" },
        { item: "salt", note: "to taste" },
      ],
    },
  ],
  steps_md: "1. Rinse the lentils.\n2. Simmer 20 min.",
  notes_md: "",
  source_url: "https://www.example.com/dal/",
  tags: ["course:main", "cuisine:indian", "method:one-pot"],
  ...over,
});

describe("OAuth endpoints", () => {
  it("advertises the authorization server and the protected resource", async () => {
    const as = (await (await call("/.well-known/oauth-authorization-server", { as: null })).json()) as Record<string, unknown>;
    expect(as).toMatchObject({
      authorization_endpoint: `${TEST_ORIGIN}/authorize`,
      token_endpoint: `${TEST_ORIGIN}/token`,
      registration_endpoint: `${TEST_ORIGIN}/register`,
    });
    // RFC 9728: the metadata of resource /mcp lives at the well-known prefix + /mcp.
    const pr = (await (await call("/.well-known/oauth-protected-resource/mcp", { as: null })).json()) as Record<string, unknown>;
    expect(pr).toMatchObject({ resource: `${TEST_ORIGIN}/mcp`, authorization_servers: [TEST_ORIGIN] });
  });

  it("answers /mcp without a token with 401 and a WWW-Authenticate challenge", async () => {
    const res = await call("/mcp", { as: null, method: "POST", body: "{}" });
    expect(res.status).toBe(401);
    expect(res.headers.get("www-authenticate")).toContain(`resource_metadata="${TEST_ORIGIN}/.well-known/oauth-protected-resource/mcp"`);
  });

  it("does not let a web session reach /mcp", async () => {
    const res = await call("/mcp", { as: "alice", method: "POST", body: "{}" });
    expect(res.status).toBe(401);
  });
});

describe("/authorize", () => {
  it("sends a browser without a session to /login and back to the same /authorize URL", async () => {
    const clientId = await register();
    const path = authorizePath(clientId, (await pkce()).challenge);
    const res = await call(path, { as: null });
    expect(res.status).toBe(302);
    const login = new URL(res.headers.get("location")!, TEST_ORIGIN);
    expect(login.pathname).toBe("/login");
    expect(login.searchParams.get("next")).toBe(path);
    const back = await call(`/login?next=${encodeURIComponent(path)}`, { as: "alice" });
    expect(back.headers.get("location")).toBe(path);
  });

  it("shows the escaped client name and the acting user, with anti-framing headers", async () => {
    const clientId = await register('<img src=x onerror="alert(1)">');
    const page = await consentPage(clientId, (await pkce()).challenge, "bob");
    expect(page.res.status).toBe(200);
    expect(page.html).toContain(
      "&#60;img src=x onerror=&#34;alert(1)&#34;&#62;</strong> wants to read and edit your Fridge Door recipes and household shopping list as <strong>bob</strong>",
    );
    expect(page.html).not.toContain("<img");
    expect(page.res.headers.get("x-frame-options")).toBe("DENY");
    expect(page.res.headers.get("content-security-policy")).toContain("form-action 'self' https://client.example");
  });

  it("rejects an invalid authorization request", async () => {
    const res = await call(authorizePath("no-such-client", "x".repeat(43)), { as: "alice" });
    expect(res.status).toBe(400);
  });

  it("approves only with the browser's consent cookie, the right handle and the same session user", async () => {
    const clientId = await register();
    const { challenge } = await pkce();
    const page = await consentPage(clientId, challenge, "alice");
    expect((await approve({ handle: page.handle, user: "alice", action: "approve" }, "alice", "")).status).toBe(400);
    expect((await approve({ handle: "forged", user: "alice", action: "approve" }, "alice", page.binding)).status).toBe(400);
    expect((await approve({ handle: page.handle, user: "alice", action: "approve" }, null, page.binding)).status).toBe(401);
    expect((await approve({ handle: page.handle, user: "alice", action: "approve" }, "bob", page.binding)).status).toBe(400);
    const ok = await approve({ handle: page.handle, user: "alice", action: "approve" }, "alice", page.binding);
    expect(ok.status).toBe(302);
    const to = new URL(ok.headers.get("location")!);
    expect(`${to.origin}${to.pathname}`).toBe(REDIRECT);
    expect(to.searchParams.get("state")).toBe("st-1");
    expect(to.searchParams.get("code")).toBeTruthy();
    // single use
    expect((await approve({ handle: page.handle, user: "alice", action: "approve" }, "alice", page.binding)).status).toBe(400);
  });

  it("Cancel sends access_denied back to the client", async () => {
    const clientId = await register();
    const page = await consentPage(clientId, (await pkce()).challenge, "alice");
    const res = await approve({ handle: page.handle, user: "alice", action: "cancel" }, "alice", page.binding);
    expect(res.status).toBe(302);
    const to = new URL(res.headers.get("location")!);
    expect(to.searchParams.get("error")).toBe("access_denied");
    expect(to.searchParams.get("code")).toBeNull();
  });
});

describe("MCP tools", () => {
  it("lists the tools and gives instructions naming the token's user", async () => {
    const token = await connect("bob");
    const init = await rpc(token, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } });
    expect(init.result.instructions).toContain("You act as bob");
    const { result } = await rpc(token, "tools/list");
    expect((result.tools as { name: string }[]).map((t) => t.name).sort()).toEqual([
      "add_comment",
      "add_shopping_items",
      "add_to_shopping_list",
      "clear_shopping_list",
      "create_recipe",
      "get_recipe",
      "get_shopping_list",
      "get_style_guide",
      "list_ingredients",
      "list_tags",
      "lookup_ingredients",
      "rate",
      "remove_shopping_items",
      "search_recipes",
      "set_bookmark",
      "set_cover_from_url",
      "set_ingredient",
      "set_shopping_items_checked",
      "set_tags",
      "update_recipe",
    ]);
  });

  it("create_recipe replies first, then generates a cover in the background", async () => {
    const token = await connect("alice");
    let finish!: (out: { image: string }) => void;
    const run = vi.fn(() => new Promise((r) => (finish = r))).mockResolvedValueOnce({ choices: [{ message: { content: "A bowl of dal." } }] });
    env.AI = { run };
    const { data } = await tool(token, "create_recipe", { recipe: dal() });
    expect((await repo.getRecipe(env.DB as D1Database, data.id))?.cover_key).toBeUndefined();
    await vi.waitFor(() => expect(run).toHaveBeenCalledTimes(2));
    expect(run.mock.calls[1]).toEqual(["@cf/black-forest-labs/flux-2-klein-9b", expect.objectContaining({ multipart: expect.anything() })]);
    finish({ image: btoa("\xff\xd8\xff") });
    await Promise.all(background);
    expect(await repo.getRecipe(env.DB as D1Database, data.id)).toMatchObject({ cover_key: expect.stringMatching(/\.jpg$/), cover_ai: true });
  });

  it("create_recipe without the AI binding saves the recipe and leaves it without a cover", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const token = await connect("alice");
    const { isError, data } = await tool(token, "create_recipe", { recipe: dal() });
    expect(isError).toBeFalsy();
    await Promise.all(background);
    expect((await repo.getRecipe(env.DB as D1Database, data.id))?.cover_key).toBeUndefined();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("no AI binding"));
    warn.mockRestore();
  });

  it("refuses a grant whose user is not a current user", async () => {
    const req = new Request(`${TEST_ORIGIN}/mcp`, { method: "POST", body: "{}" });
    const res = await mcpApi.fetch(req as never, env as never, { ...ctx(), props: { user: "eve" } } as never);
    expect(res.status).toBe(403);
  });

  it("get_style_guide returns the normalization contract and the live tags", async () => {
    const token = await connect("alice");
    await tool(token, "create_recipe", { recipe: dal() });
    const { text } = await tool(token, "get_style_guide", {});
    expect(text).toContain("# Recipe normalization contract");
    expect(text).toContain("`course` (1-2): breakfast");
    expect(text).toMatch(/## Tags in use now\n\n.*cuisine:indian \(1\)/);
  });

  it("create_recipe lists every lint problem, then saves the fixed recipe as the token's user with source mcp", async () => {
    const token = await connect("bob");
    const bad = await tool(token, "create_recipe", {
      recipe: dal({
        title: "DAL MAKHANI 🍲",
        tags: ["list:next-up"],
        steps_md: "Rinse. Simmer.",
        notes_md: "Link in bio",
        sections: [{ ingredients: [{ item: "lentils", qty: 1, unit: "g" }, { item: "salt" }] }],
      }),
    });
    expect(bad.isError).toBe(true);
    expect(bad.text).toContain("Not saved: 8 problems");
    for (const p of [
      'tag "list:next-up": list tags are set by the server or the owners, not by the recipe writer',
      "needs 1-2 course tags, has 0",
      "emoji in title",
      "title in caps",
      "no qty and no note: salt",
      "steps_md is not a numbered list",
      "promo text in notes",
      'no step names ingredient "lentils": name it in the step that uses it',
    ]) {
      expect(bad.text).toContain(`- ${p}`);
    }
    expect(sqlite.prepare("SELECT COUNT(*) AS n FROM recipes").get()).toEqual({ n: 0 });

    const good = await tool(token, "create_recipe", { recipe: dal(), review_notes: ["time estimated: 5 prep + 40 simmer"] });
    expect(good.isError).toBeFalsy();
    expect(good.data).toMatchObject({
      id: "red-lentil-dal",
      tags: ["course:main", "cuisine:indian", "method:one-pot"],
      url: `${TEST_ORIGIN}/recipes/red-lentil-dal`,
    });
    expect(sqlite.prepare("SELECT author, source FROM recipe_revisions WHERE recipe_id = 'red-lentil-dal'").all()).toEqual([{ author: "bob", source: "mcp" }]);
    expect(sqlite.prepare("SELECT user, body_md FROM comments").all()).toEqual([
      { user: "bob", body_md: "Import notes:\n- time estimated: 5 prep + 40 simmer" },
    ]);
  });

  it("create_recipe reports a schema violation precisely", async () => {
    const token = await connect("alice");
    const res = await tool(token, "create_recipe", { recipe: { ...dal(), sections: [{ ingredients: [{ item: "flour", qty: 1, unit: "cup" }] }] } });
    expect(res.isError).toBe(true);
    expect(res.text).toContain('recipe.sections.0.ingredients.0.unit: Invalid option: expected one of "g"|"kg"');
  });

  it("create_recipe adds the board tags: todo:method without steps, status:stub for a stub", async () => {
    const token = await connect("alice");
    const noMethod = await tool(token, "create_recipe", { recipe: dal({ steps_md: "" }), review_notes: ["no method in source"] });
    expect(noMethod.data.tags).toEqual(["course:main", "cuisine:indian", "method:one-pot", "todo:method"]);
    const stub = await tool(token, "create_recipe", {
      recipe: {
        title: "Kimchi pancakes",
        sections: [{ ingredients: [] }],
        steps_md: "",
        notes_md: "",
        source_url: "https://instagram.com/p/abc",
        tags: ["course:snack", "cuisine:korean"],
      },
      review_notes: ["stub"],
    });
    expect(stub.data.tags).toEqual(["course:snack", "cuisine:korean", "status:stub"]);
  });

  it("create_recipe stops on a duplicate source_url or similar title unless confirmed", async () => {
    const token = await connect("alice");
    await tool(token, "create_recipe", { recipe: dal() });
    const sameUrl = await tool(token, "create_recipe", { recipe: dal({ title: "Masoor dal", source_url: "http://example.com/dal" }) });
    expect(sameUrl.isError).toBe(true);
    expect(sameUrl.text).toContain('"reason":"same source_url"');
    expect(sameUrl.text).toContain('"id":"red-lentil-dal"');
    const sameTitle = await tool(token, "create_recipe", { recipe: dal({ title: "Red lentil dhal", source_url: undefined }) });
    expect(sameTitle.text).toContain('"reason":"similar title"');
    const confirmed = await tool(token, "create_recipe", { recipe: dal({ title: "Red lentil dhal", source_url: undefined }), confirm_duplicate: true });
    expect(confirmed.isError).toBeFalsy();
    expect(confirmed.data.id).toBe("red-lentil-dhal");
  });

  it("search_recipes, get_recipe and list_tags read what was written", async () => {
    const token = await connect("alice");
    await tool(token, "create_recipe", { recipe: dal() });
    await tool(token, "create_recipe", {
      recipe: dal({ title: "Kimchi pancakes", source_url: undefined, steps_md: "", tags: ["course:snack", "cuisine:korean"] }),
      review_notes: ["stub", "no source"],
    });
    await tool(token, "rate", { id: "red-lentil-dal", stars: 5 });

    const search = await tool(token, "search_recipes", { query: "lentils", max_total_min: 60 });
    expect(search.data).toEqual({
      total: 1,
      results: [
        {
          id: "red-lentil-dal",
          title: "Red lentil dal",
          tags: ["course:main", "cuisine:indian", "method:one-pot"],
          total_min: 45,
          ratings: { alice: 5 },
          bookmarked_by: [],
          has_cover: false,
          source_url: "https://www.example.com/dal/",
        },
      ],
    });
    expect((await tool(token, "search_recipes", {})).data.total).toBe(1);
    expect((await tool(token, "search_recipes", { include_stubs: true, tags: ["cuisine:korean"] })).data.results[0].id).toBe("kimchi-pancakes");

    const got = await tool(token, "get_recipe", { id: "red-lentil-dal", scale: 2 });
    expect(got.data.recipe.sections[0].ingredients[0].qty).toBe(200);
    expect(got.data.scaled_sections[0].ingredients[0].qty).toBe(400);
    expect(got.data.markdown).toContain("- 400 g red lentils, washed twice");
    expect(got.data.markdown).toContain("Yield: 8 servings");
    expect(got.data.recipe.ratings).toEqual([{ user: "alice", stars: 5 }]);
    expect((await tool(token, "get_recipe", { id: "nope" })).isError).toBe(true);

    const tags = await tool(token, "list_tags", {});
    expect(tags.data.in_use).toContainEqual({ tag: "status:stub", count: 1 });
    expect(tags.data.vocabulary.course).toMatchObject({ values: expect.arrayContaining(["breakfast"]), min: 1, max: 2, set_by: "recipe writer" });
    expect(tags.data.vocabulary.list).toMatchObject({ values: null, set_by: "server or owners" });
  });

  it("update_recipe needs the current updated_at, lints, and recomputes todo:method", async () => {
    const token = await connect("alice");
    const created = await tool(token, "create_recipe", { recipe: dal({ steps_md: "" }) });
    const stale = await tool(token, "update_recipe", { id: created.data.id, recipe: dal(), expected_updated_at: "2020-01-01T00:00:00.000Z" });
    expect(stale.isError).toBe(true);
    expect(stale.text).toContain(`current updated_at: ${created.data.updated_at}`);
    const linted = await tool(token, "update_recipe", {
      id: created.data.id,
      recipe: dal({ steps_md: "Simmer" }),
      expected_updated_at: created.data.updated_at,
    });
    expect(linted.text).toContain("- steps_md is not a numbered list");
    const ok = await tool(token, "update_recipe", {
      id: created.data.id,
      recipe: dal({ tags: [...created.data.tags] }),
      expected_updated_at: created.data.updated_at,
    });
    expect(ok.isError).toBeFalsy();
    expect(ok.data.tags).toEqual(["course:main", "cuisine:indian", "method:one-pot"]);
    expect(sqlite.prepare("SELECT author, source FROM recipe_revisions WHERE recipe_id = ? ORDER BY id").all(created.data.id)).toEqual([
      { author: "alice", source: "mcp" },
      { author: "alice", source: "mcp" },
    ]);
  });

  it("update_recipe keeps the owner tags the model leaves out; status:stub and todo:method are recomputed", async () => {
    const token = await connect("alice");
    const created = await tool(token, "create_recipe", { recipe: dal({ steps_md: "" }) });
    expect(created.data.tags).toContain("todo:method");
    const tagged = await tool(token, "set_tags", { id: created.data.id, add: ["status:archived", "list:next-up", "todo:correction"] });
    const current = await tool(token, "get_recipe", { id: created.data.id });
    const ok = await tool(token, "update_recipe", { id: created.data.id, recipe: dal(), expected_updated_at: current.data.recipe.updated_at });
    expect(tagged.isError).toBeFalsy();
    expect(ok.isError).toBeFalsy();
    expect(ok.data.tags).toEqual(["course:main", "cuisine:indian", "method:one-pot", "status:archived", "list:next-up", "todo:correction"]);
  });

  it("search_recipes leaves archived recipes out unless include_archived", async () => {
    const token = await connect("alice");
    const created = await tool(token, "create_recipe", { recipe: dal() });
    await tool(token, "set_tags", { id: created.data.id, add: ["status:archived"] });
    expect((await tool(token, "search_recipes", { query: "dal" })).data.total).toBe(0);
    expect((await tool(token, "search_recipes", { query: "dal", include_archived: true })).data.results[0].id).toBe(created.data.id);
  });

  it("the guarded write itself refuses a row that changed after the check", async () => {
    const token = await connect("alice");
    const created = await tool(token, "create_recipe", { recipe: dal() });
    const change = { author: "bob", source: "mcp", now: "2099-01-01T00:00:00.000Z" } as const;
    expect(await repo.upsertRecipe(env.DB as D1Database, created.data.id, dal({ title: "Theirs" }), change)).toBe(true);
    expect(
      await repo.upsertRecipe(env.DB as D1Database, created.data.id, dal({ title: "Ours" }), { ...change, author: "alice" }, created.data.updated_at),
    ).toBe(false);
    expect(sqlite.prepare("SELECT title FROM recipes").get()).toEqual({ title: "Theirs" });
    expect(sqlite.prepare("SELECT author FROM recipe_revisions ORDER BY id").all()).toEqual([{ author: "alice" }, { author: "bob" }]);
  });

  it("set_bookmark is explicit and per person; search_recipes bookmarked means mine", async () => {
    const alice = await connect("alice");
    const bob = await connect("bob");
    await tool(alice, "create_recipe", { recipe: dal() });
    await tool(alice, "create_recipe", { recipe: dal({ title: "Kimchi pancakes", source_url: undefined, tags: ["course:snack"] }) });
    const ids = (r: ToolOutput): string[] => r.data.results.map((x: { id: string }) => x.id);

    expect((await tool(alice, "set_bookmark", { id: "red-lentil-dal", on: true })).data).toEqual({ id: "red-lentil-dal", bookmarked_by: ["alice"] });
    expect((await tool(alice, "set_bookmark", { id: "red-lentil-dal", on: true })).data.bookmarked_by).toEqual(["alice"]);
    await tool(bob, "set_bookmark", { id: "kimchi-pancakes", on: true });

    expect(ids(await tool(alice, "search_recipes", { bookmarked: true }))).toEqual(["red-lentil-dal"]);
    expect(ids(await tool(bob, "search_recipes", { bookmarked: true }))).toEqual(["kimchi-pancakes"]);
    expect((await tool(alice, "search_recipes", { bookmarked: false })).data.total).toBe(2);
    expect((await tool(alice, "search_recipes", { bookmarked: true, query: "kimchi" })).data.total).toBe(0);
    expect((await tool(alice, "get_recipe", { id: "kimchi-pancakes" })).data.bookmarked_by).toEqual(["bob"]);

    expect((await tool(alice, "set_bookmark", { id: "red-lentil-dal", on: false })).data.bookmarked_by).toEqual([]);
    expect((await tool(alice, "search_recipes", { bookmarked: true })).data.total).toBe(0);
    expect((await tool(alice, "set_bookmark", { id: "nope", on: true })).isError).toBe(true);
  });

  it("set_tags, rate, add_comment and add_to_shopping_list act as the token's user", async () => {
    const token = await connect("bob");
    const { data } = await tool(token, "create_recipe", { recipe: dal() });
    const tags = await tool(token, "set_tags", { id: data.id, add: ["method:batch", "list:next-up"], remove: ["method:one-pot"] });
    expect(tags.data.tags).toEqual(["course:main", "cuisine:indian", "method:batch", "list:next-up"]);
    expect((await tool(token, "set_tags", { id: data.id, add: ["pasta"] })).text).toContain('"pasta" has no group');
    expect((await tool(token, "set_tags", { id: data.id, add: ["course:pasta"] })).text).toContain('"course:pasta": course is one of');
    expect((await tool(token, "set_tags", { id: data.id, add: ["vegan"] })).data.tags).toContain("diet:vegan");
    expect((await tool(token, "set_tags", { id: data.id, add: ["course:side", "course:soup"] })).text).toContain("course allows at most 2");
    expect(sqlite.prepare("SELECT author, source FROM recipe_revisions WHERE recipe_id = ? ORDER BY id DESC LIMIT 1").get(data.id)).toEqual({
      author: "bob",
      source: "mcp",
    });

    expect((await tool(token, "rate", { id: data.id, stars: 4 })).data.ratings).toEqual({ bob: 4 });
    expect((await tool(token, "rate", { id: data.id, stars: 6 })).isError).toBe(true);

    const comment = await tool(token, "add_comment", { id: data.id, body_md: "Needs more **garlic**." });
    expect(sqlite.prepare("SELECT user, body_md FROM comments WHERE id = ?").get(comment.data.comment_id)).toEqual({
      user: "bob",
      body_md: "Needs more **garlic**.",
    });

    const shop = await tool(token, "add_to_shopping_list", { id: data.id, scale: 1.5 });
    expect(shop.data).toEqual({ id: data.id, scale: 1.5, added: 2 });
    expect(sqlite.prepare("SELECT item, qty, unit, recipe_id, recipe_title, scale FROM shopping_items ORDER BY item").all()).toEqual([
      { item: "red lentils", qty: 300, unit: "g", recipe_id: data.id, recipe_title: "Red lentil dal", scale: 1.5 },
      { item: "salt", qty: null, unit: null, recipe_id: data.id, recipe_title: "Red lentil dal", scale: 1.5 },
    ]);
  });
});

describe("set_cover_from_url", () => {
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);

  async function withRecipe(): Promise<{ token: string; id: string }> {
    const token = await connect("alice");
    const { data } = await tool(token, "create_recipe", { recipe: dal() });
    return { token, id: data.id };
  }

  it("follows a redirect and stores the image through the cover path, default focus", async () => {
    const { token, id } = await withRecipe();
    const seen: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => {
      seen.push(url);
      if (url === "https://img.example/a") return new Response(null, { status: 302, headers: { location: "/b.png" } });
      return new Response(png, { headers: { "content-type": "image/png", "content-length": String(png.length) } });
    });
    const res = await tool(token, "set_cover_from_url", { id, image_url: "https://img.example/a" });
    expect(res.isError).toBeFalsy();
    expect(seen).toEqual(["https://img.example/a", "https://img.example/b.png"]);
    expect(res.data.cover_key).toMatch(new RegExp(`^covers/${id}/[0-9a-f]{16}\\.png$`));
    expect(res.data.cover_focus).toBeNull();
    expect(objects.get(res.data.cover_key)?.contentType).toBe("image/png");
  });

  it("rejects a non-image content-type, an oversized image, plain http and too many redirects", async () => {
    const { token, id } = await withRecipe();
    vi.stubGlobal("fetch", async () => new Response("<html>", { headers: { "content-type": "text/html" } }));
    expect((await tool(token, "set_cover_from_url", { id, image_url: "https://img.example/page" })).text).toContain('got "text/html"');

    vi.stubGlobal("fetch", async () => new Response(png, { headers: { "content-type": "image/jpeg", "content-length": String(11 * 1024 * 1024) } }));
    expect((await tool(token, "set_cover_from_url", { id, image_url: "https://img.example/big.jpg" })).text).toContain("larger than 10 MB");

    const big = new ReadableStream({
      start(c) {
        for (let i = 0; i < 11; i++) c.enqueue(new Uint8Array(1024 * 1024));
        c.close();
      },
    });
    vi.stubGlobal("fetch", async () => new Response(big, { headers: { "content-type": "image/webp" } }));
    expect((await tool(token, "set_cover_from_url", { id, image_url: "https://img.example/chunked.webp" })).text).toContain("larger than 10 MB");

    expect((await tool(token, "set_cover_from_url", { id, image_url: "http://img.example/a.png" })).text).toContain("Only https");

    vi.stubGlobal("fetch", async () => new Response(null, { status: 301, headers: { location: "https://img.example/again" } }));
    expect((await tool(token, "set_cover_from_url", { id, image_url: "https://img.example/loop" })).text).toContain("More than 3 redirects");

    expect(objects.size).toBe(0);
  });
});

describe("MCP ingredient catalogue", () => {
  it("create_recipe and update_recipe store bases; search_recipes finds a recipe by base", async () => {
    const token = await connect("alice");
    const created = await tool(token, "create_recipe", {
      recipe: dal({
        steps_md: "1. Slice the apples.",
        sections: [
          {
            ingredients: [
              { item: "red apples", qty: 2, unit: "piece" },
              { item: "salt", note: "to taste" },
            ],
          },
        ],
      }),
    });
    const id = created.data.id as string;
    expect((await repo.getRecipe(env.DB as D1Database, id))!.sections[0]!.ingredients.map((i) => i.base)).toEqual(["apple", "salt"]);
    expect((await tool(token, "search_recipes", { query: "apples" })).data.results.map((r: { id: string }) => r.id)).toEqual([id]);
    const updated = await tool(token, "update_recipe", {
      id,
      recipe: dal({ steps_md: "1. Slice the pears.", sections: [{ ingredients: [{ item: "pears", qty: 2, unit: "piece" }] }] }),
      expected_updated_at: created.data.updated_at,
    });
    expect(updated.isError).toBeFalsy();
    expect((await repo.getRecipe(env.DB as D1Database, id))!.sections[0]!.ingredients.map((i) => i.base)).toEqual(["pear"]);
  });

  it("lookup_ingredients explains a resolution; set_ingredient teaches the catalogue and re-resolves recipes", async () => {
    const token = await connect("bob");
    const created = await tool(token, "create_recipe", {
      recipe: dal({ steps_md: "1. Slice the apples.", sections: [{ ingredients: [{ item: "Granny Smith apples", qty: 2, unit: "piece" }] }] }),
    });
    const look = await tool(token, "lookup_ingredients", { items: ["eggplants", "Granny Smith apples"] });
    expect(look.data.results).toEqual([
      { item: "eggplants", base: "aubergine", aisle: "produce", how: "rule", origin: "seed" },
      { item: "Granny Smith apples", base: "granny smith apple", aisle: "other", how: "unknown", origin: null },
    ]);
    const set = await tool(token, "set_ingredient", { item: "Granny Smith apples", base: "apple" });
    expect(set.data).toMatchObject({ base: "apple", aisle: "produce", origin: "seed", recipes_updated: 1 });
    expect((await repo.getRecipe(env.DB as D1Database, created.data.id))!.sections[0]!.ingredients[0]!.base).toBe("apple");
    expect((await tool(token, "list_ingredients", { origin: "user" })).data.total).toBe(0);
    await tool(token, "set_ingredient", { item: "yuzu", base: "yuzu", aisle: "produce" });
    expect((await tool(token, "list_ingredients", { origin: "user" })).data.bases).toEqual([{ base: "yuzu", aisle: "produce", origin: "user", aliases: [] }]);
  });

  it("add_to_shopping_list rows carry base and aisle", async () => {
    const token = await connect("alice");
    const created = await tool(token, "create_recipe", { recipe: dal() });
    await tool(token, "add_to_shopping_list", { id: created.data.id });
    expect(sqlite.prepare("SELECT item, base, aisle FROM shopping_items ORDER BY item").all()).toEqual([
      { item: "red lentils", base: "red lentil", aisle: "grains" },
      { item: "salt", base: "salt", aisle: "spices" },
    ]);
  });
});

describe("MCP shopping list parity", () => {
  it("declares READ / WRITE / DESTRUCTIVE annotations on shopping tools", async () => {
    const token = await connect("alice");
    const { result } = await rpc(token, "tools/list");
    const byName = new Map((result.tools as { name: string; annotations?: Record<string, unknown> }[]).map((t) => [t.name, t.annotations]));
    expect(byName.get("get_shopping_list")).toMatchObject({ readOnlyHint: true, openWorldHint: false });
    expect(byName.get("add_to_shopping_list")).toMatchObject({ readOnlyHint: false, destructiveHint: false });
    expect(byName.get("add_shopping_items")).toMatchObject({ readOnlyHint: false, destructiveHint: false });
    expect(byName.get("set_shopping_items_checked")).toMatchObject({ readOnlyHint: false, destructiveHint: false, idempotentHint: true });
    expect(byName.get("remove_shopping_items")).toMatchObject({ readOnlyHint: false, destructiveHint: true });
    expect(byName.get("clear_shopping_list")).toMatchObject({ readOnlyHint: false, destructiveHint: true });
  });

  it("round-trips standalone and recipe items between MCP and the HTTP API", async () => {
    const token = await connect("alice");
    const created = await tool(token, "create_recipe", { recipe: dal() });
    const recipeId = created.data.id as string;

    // Add recipe via MCP + custom items via MCP (free-text and structured)
    await tool(token, "add_to_shopping_list", { id: recipeId, scale: 2 });
    const added = await tool(token, "add_shopping_items", {
      items: ["2 l milk", { item: "olive oil", qty: 500, unit: "ml" }],
    });
    expect(added.isError).toBeFalsy();
    expect(added.data.added).toBe(2);
    expect(added.data.items).toEqual([
      expect.objectContaining({ item: "milk", qty: 2, unit: "l", base: "milk", aisle: "dairy", checked: false }),
      expect.objectContaining({ item: "olive oil", qty: 500, unit: "ml", base: "olive oil", aisle: "oils-sauces", checked: false }),
    ]);

    // Add another item via HTTP API and set custom aisle order via /api/shopping/sync
    const httpAdd = await call("/api/shopping", {
      as: "bob",
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ item: "red apples", qty: 3, unit: "piece" }),
    });
    expect(httpAdd.status).toBe(201);
    const httpItem = (await httpAdd.json()) as { id: string };

    const syncRes = await call("/api/shopping/sync", {
      as: "bob",
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        items: [],
        since: 0,
        aisle_order: { order: ["dairy", "produce"], updated_at: "2026-12-01T10:00:00.000Z" },
      }),
    });
    expect(syncRes.status).toBe(200);
    const synced = (await syncRes.json()) as { items: { id: string; item: string; recipe_id?: string; scale?: number }[]; rev: number };
    expect(synced.items).toHaveLength(5);

    // Read via MCP: matches household aisle order, grouping, recipe attribution and ids
    const list = await tool(token, "get_shopping_list", {});
    expect(list.isError).toBeFalsy();
    expect(list.data).toMatchObject({ total: 5, unchecked: 5, checked: 0 });
    expect(list.data.aisles.slice(0, 2).map((a: { aisle: string }) => a.aisle)).toEqual(["dairy", "produce"]);
    const dalLentils = list.data.items.find((i: { item: string }) => i.item === "red lentils");
    expect(dalLentils).toMatchObject({
      qty: 400,
      unit: "g",
      base: "red lentil",
      aisle: "grains",
      recipe_id: recipeId,
      recipe_title: "Red lentil dal",
      scale: 2,
      checked: false,
    });

    // Check via MCP, verify via HTTP GET /api/shopping
    const milkId = added.data.items[0].id as string;
    const checkRes = await tool(token, "set_shopping_items_checked", { ids: [milkId, httpItem.id, "missing-id"], checked: true });
    expect(checkRes.isError).toBeFalsy();
    expect(checkRes.data.updated).toHaveLength(2);
    expect(checkRes.data.not_found).toEqual(["missing-id"]);

    const afterCheckHttp = (await (await call("/api/shopping")).json()) as { items: { id: string; checked: boolean }[] };
    expect(afterCheckHttp.items.find((i) => i.id === milkId)?.checked).toBe(true);
    expect(afterCheckHttp.items.find((i) => i.id === httpItem.id)?.checked).toBe(true);

    // Uncheck via HTTP PATCH, verify via MCP get_shopping_list (including include_checked: false)
    const uncheckHttp = await call(`/api/shopping/${httpItem.id}`, {
      as: "bob",
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ checked: false }),
    });
    expect(uncheckHttp.status).toBe(200);

    const uncheckedOnly = await tool(token, "get_shopping_list", { include_checked: false });
    expect(uncheckedOnly.data).toMatchObject({ total: 5, unchecked: 4, checked: 1 });
    expect(uncheckedOnly.data.items.map((i: { id: string }) => i.id)).not.toContain(milkId);
    expect(uncheckedOnly.data.items.map((i: { id: string }) => i.id)).toContain(httpItem.id);

    // Clear checked via MCP -> removes only milk, leaves 4 unchecked items
    const clearChecked = await tool(token, "clear_shopping_list", { scope: "checked" });
    expect(clearChecked.data).toEqual({ scope: "checked", cleared: 1 });
    const afterClearChecked = (await (await call("/api/shopping")).json()) as { items: { id: string; deleted?: boolean }[] };
    expect(afterClearChecked.items.find((i) => i.id === milkId)?.deleted).toBe(true);
    expect(afterClearChecked.items.filter((i) => !i.deleted)).toHaveLength(4);

    // Remove by recipe_id and by item id via MCP -> tombstones sync via HTTP API
    const oilId = added.data.items[1].id as string;
    const removed = await tool(token, "remove_shopping_items", { ids: [oilId], recipe_id: recipeId });
    expect(removed.isError).toBeFalsy();
    expect(removed.data.removed).toBe(3); // 2 dal items + olive oil
    const remaining = await tool(token, "get_shopping_list", {});
    expect(remaining.data.total).toBe(1);
    expect(remaining.data.items[0].id).toBe(httpItem.id);

    // Clear all via MCP -> list becomes empty, tombstone visible in /api/shopping
    const clearAll = await tool(token, "clear_shopping_list", { scope: "all" });
    expect(clearAll.data).toEqual({ scope: "all", cleared: 1 });
    expect((await tool(token, "get_shopping_list", {})).data).toMatchObject({ total: 0, unchecked: 0, checked: 0, items: [], aisles: [] });
    const afterClearAll = (await (await call("/api/shopping")).json()) as { items: { deleted?: boolean }[] };
    expect(afterClearAll.items.every((i) => i.deleted)).toBe(true);
  });

  it("reports missing ids cleanly on check and remove", async () => {
    const token = await connect("bob");
    expect((await tool(token, "set_shopping_items_checked", { ids: ["nope"], checked: true })).isError).toBe(true);
    expect((await tool(token, "remove_shopping_items", { ids: ["nope"] })).isError).toBe(true);
  });

  it("validates free-text shopping items against ShoppingItemSchema and keeps overlong derived bases sync-safe", async () => {
    const token = await connect("alice");

    // Invalid free-text quantities, unparseable lines, and overlong item names are rejected atomically with explicit errors.
    for (const bad of [["0 l milk"], ["200000 g flour"], ["200 g"], ["x".repeat(125)]]) {
      const res = await tool(token, "add_shopping_items", { items: bad });
      expect(res.isError).toBe(true);
    }
    // Mixed valid + invalid batch rejects the whole call instead of silently dropping the bad line.
    const mixed = await tool(token, "add_shopping_items", { items: ["2 l milk", "0 g salt"] });
    expect(mixed.isError).toBe(true);
    expect(mixed.text).toContain("0 g salt");
    expect((await tool(token, "get_shopping_list", {})).data.total).toBe(0);

    // An unknown item whose rule-derived base would exceed 60 chars omits base rather than breaking phone /api/shopping/sync.
    const longUnknown = "supercalifragilistic artisanal heritage heirloom heirloom stoneground oat groat";
    expect(longUnknown.length).toBeGreaterThan(60);
    expect(longUnknown.length).toBeLessThanOrEqual(120);
    const okLong = await tool(token, "add_shopping_items", { items: [longUnknown] });
    expect(okLong.isError).toBeFalsy();
    expect(okLong.data.items[0]).toMatchObject({ item: longUnknown, base: null, aisle: "other" });

    // A phone that later echoes this item back in POST /api/shopping/sync (e.g. checking it off) must get 200, never 400.
    const fetched = (await (await call("/api/shopping")).json()) as { items: Record<string, unknown>[] };
    expect(fetched.items).toHaveLength(1);
    const syncRes = await call("/api/shopping/sync", {
      as: "bob",
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        items: [{ ...fetched.items[0], checked: true, updated_at: "2099-01-01T00:00:00.000Z" }],
        since: 0,
      }),
    });
    expect(syncRes.status).toBe(200);
  });

  it("no-op re-check via MCP does not bump updated_at or overwrite a newer offline uncheck", async () => {
    const token = await connect("alice");
    const added = await tool(token, "add_shopping_items", { items: ["1 l milk"] });
    const milkId = added.data.items[0].id as string;

    // First check marks it checked and records a timestamp + rev.
    const first = await tool(token, "set_shopping_items_checked", { ids: [milkId], checked: true });
    expect(first.isError).toBeFalsy();
    expect(first.data.unchanged_ids).toEqual([]);
    const before = sqlite.prepare("SELECT checked, updated_at, rev FROM shopping_items WHERE id = ?").get(milkId) as {
      checked: number;
      updated_at: string;
      rev: number;
    };
    expect(before.checked).toBe(1);

    // Meanwhile an offline phone unchecked the item 5ms after `before.updated_at`.
    const offlineUncheckAt = new Date(Date.parse(before.updated_at) + 5).toISOString();

    // Wait >10ms so wall clock moves past offlineUncheckAt, then re-check the already-checked item via MCP.
    await new Promise((r) => setTimeout(r, 15));
    const noop = await tool(token, "set_shopping_items_checked", { ids: [milkId], checked: true });
    expect(noop.isError).toBeFalsy();
    expect(noop.data.unchanged_ids).toEqual([milkId]);

    const after = sqlite.prepare("SELECT checked, updated_at, rev FROM shopping_items WHERE id = ?").get(milkId) as {
      checked: number;
      updated_at: string;
      rev: number;
    };
    expect(after).toEqual(before);

    // When the offline phone comes back and syncs its uncheck, it wins LWW cleanly.
    const syncRes = await call("/api/shopping/sync", {
      as: "bob",
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        items: [{ id: milkId, item: "milk", qty: 1, unit: "l", base: "milk", aisle: "dairy", checked: false, updated_at: offlineUncheckAt }],
        since: 0,
      }),
    });
    expect(syncRes.status).toBe(200);
    const list = await tool(token, "get_shopping_list", {});
    expect(list.data.items[0].checked).toBe(false);
  });
});
