# Fridge Door

A shared recipe box and shopping list for a household of two, built as an installable,
offline-first web app on Cloudflare Workers.

<p>
  <img src="docs/screenshots/list.png" width="220" alt="Recipe list with sort buttons and the course filter open, showing counts per tag">
  <img src="docs/screenshots/recipe.png" width="220" alt="A recipe with servings scaling and the add to shopping list button">
  <img src="docs/screenshots/shopping.png" width="220" alt="Shopping list grouped by ingredient under aisle headings, with recipe chips">
  <img src="docs/screenshots/recipe-dark.png" width="220" alt="A recipe in dark mode">
</p>

The screenshots show the demo data from `seed/seed.sql` (`npm run dev` loads it).

## Features

- **Settings & Help** open from the gear icon in the header. Settings groups device appearance
  (light/dark theme), account details (signed-in user, SSO provider and Sign out) and household
  MCP endpoint / Help links. The Help guide lets you try combining courses and a diet on sample
  recipes without changing your filters, and covers shared tags, personal bookmarks, archiving,
  shopping, cooking, link imports and connecting Claude over MCP. It opens in a new tab during
  editing or import so you can keep your draft.
- **Recipes** with structured ingredients in sections, ranges ("2-3 cloves"), markdown steps and
  notes, yield, total and active time, source link and a cover image with a chosen focal point.
  A recipe without a cover shows up to three initials of its title ("Air-fryer crispy tofu" is
  ACT) on a card coloured by its course: mains orange, salads green, soups amber, drinks blue and
  so on. Of two courses, the first in the tag scheme's order picks the colour.
- **Generated covers**: a recipe created over MCP or saved from a link without a cover image gets
  one drawn by FLUX.2 Klein 9B after saving. GPT-OSS 120B reads the ingredients and all the steps
  and adds a short description of the finished dish to the usual recipe prompt.
  A small "AI" badge marks it on the card and the recipe until someone sets another image. A
  generated cover does not count as a change: the recipe keeps its place in the Modified sort.
  Recipes made in the editor do not get one. It needs the Workers AI binding (`AI` in `wrangler.jsonc`);
  without it recipes keep the placeholder. Existing recipes can be given one with a backfill
  (docs/DEPLOY.md, "Generated covers").
- **Scaling** by servings or by factor, with per-unit rounding and g/ml promoted to kg/l.
  Changing the serving count shows the same multiplier as the shopping list. Exact quarters
  use fractions (×2¼), while 22 buns from a batch of 10 shows ×2.2.
- **Cooking mode**: bigger text, screen kept awake, tap to tick off steps and ingredients. Steps
  always show the amount of each ingredient they name, at the current scale, right after the word.
  A step that names a section ("blend the sauce ingredients") lists that section once, unless the
  steps already name each of its ingredients.
- **Amounts in steps**: the steps never state amounts; the app finds the ingredients a step names
  from the recipe's own list. Reading a recipe, a dotted underline marks an ingredient (tap it for
  its amount), a dashed one a section ("the sauce", tap for the section's list) and a wavy one a
  word that fits two lines ("a or b"). "The rest of the butter" shows "of 113 g". Ingredients
  without an amount (salt to taste) are not marked. Nothing is stored. MCP and link imports, and
  MCP updates, are rejected unless every ingredient with an amount is named in some step and no
  step states one. A bare count ("set aside 4 cookies") is a portion, shown as "of 310 g".
- **Ratings and comments** per person, markdown comments with preview.
- **Bookmarks** per person: tap the bookmark on a card or a recipe. "Saved" in the All / Saved /
  Archived switch above the cards narrows the list to yours, with search and filters on top. Bookmarked recipes open offline, and an import offers to
  bookmark the new recipe.
- **Archive** a recipe from its page (two-tap confirmation) to hide it from the list for everyone in the household (it is
  shared, not per person). Nothing is lost: it keeps its comments, ratings and history, opens by
  link, and "Unarchive" on its page brings it back. "Archived" in the All / Saved / Archived switch
  shows only the archived recipes (greyed out); All and Saved leave them out. Search, filters and
  sort apply as usual, and the count under the switch says how many recipes are shown. Outside
  Archived, a search that would find archived recipes says so. It is
  the tag `status:archived`, so the change syncs offline and shows in the version history. There
  is no delete in the app: docs/DEPLOY.md, "Deleting a recipe", has the database commands.
- **Tags** in groups (`course:main`, `cuisine:thai`, `list:next-up`, ...), defined once in
  `shared/tags.ts`. The list filters by group and searches titles, ingredients, tags and notes.
  Search, filters and sort stay while the app is open: Back, "← Recipes" and the logo all return to
  the same list. "clear" resets them, and reopening the app starts on Modified, unfiltered.
- **Shopping list** shared by the household, filled from a recipe at its current scale. A scaled
  recipe shows its yield, multiplier and ingredient count separately, e.g. "22 buns ×2.2 19 items".
  Tap its name to reopen that batch size. When the same recipe was added at different scales,
  the summary shows each multiplier and you can tap an ingredient's recipe link to open its batch.
  The markdown download keeps the multiplier as "(×2)". Items
  are grouped by ingredient base ("red apple" and "apples" are one "apple") under aisle headings,
  in one household aisle order that anyone can reorder. Staples such as water and ice sit
  last under "Likely at home". "change category" on an item is permanent and shared: it moves the
  item for everyone and every later time it lands on the list, from any recipe. The cart
  opens it as a side panel on wide screens and as its own page on phones, with a pinned search.
- **Ingredient catalogue** in D1 (`shared/catalogue.ts`): canonical bases with aliases and an aisle.
  Every saved ingredient gets a base through catalogue lookup, deterministic rules, or Claude
  Haiku for unknown names. Successful model answers become `auto` entries for review. Without AI,
  unknown names keep a rule-derived base. Recipe search matches bases too, so "apples" finds "red apple".
- **Offline first**: the app shell is cached by a service worker, data lives in IndexedDB, and
  edits made offline (shopping items, ratings, bookmarks, tags, comments, cover crop) sync when back online.
- **Version history** for every recipe, with a diff and restore.
- **Import from a link**: paste a recipe URL (or share it from the phone) and Claude Sonnet 5.5
  turns the page and your notes into a draft. Fridge Door checks the recipe schema and flags
  problems for review before you save. Without an API key, pages with schema.org Recipe data are still
  mapped field by field.
- **MCP server** at `/mcp`, so Claude (claude.ai connectors, Claude Code) can search, read, create
  and edit recipes as one of the users, and manage the shared shopping list (`get_shopping_list`,
  `add_to_shopping_list`, `add_shopping_items`, `set_shopping_items_checked`,
  `remove_shopping_items`, `clear_shopping_list`). It archives by tag (`set_tags` with
  `status:archived`), and `search_recipes` leaves archived recipes out unless asked.
  `update_recipe` rewrites the content but keeps a recipe's `list:`, `status:archived` and
  `todo:correction` tags.
- **Appearance & source link** via the Settings drawer (light/dark toggle, remembering your choice
  on this device) and an optional GitHub link in the header driven by `REPO_URL`.
- **Login** with Google or GitHub, limited to an allowlist. The session is an HttpOnly cookie that lasts 90 days and is renewed for another 90 days when the app is used at least a day after the last renewal, so a phone that opens the app now and then stays logged in. Log out ends it on that device only.
- **Home screen app** on iPhone (Safari, Share, Add to Home Screen) and Android: it opens fullscreen with its own icon and name, and login happens inside the app. On iPhone, adding the app to the home screen carries over the login from Safari. The PNG icons are rendered from `public/icon.svg` by `scripts/icons.sh`; rerun it after editing the SVG.

## When ingredient classification uses AI

Classification runs on the server when a recipe is saved. This covers editor creates and edits,
MCP creates and updates, saved URL imports, changed batch imports, and revision restores.
Reading recipes, searching, and opening the shopping list do not trigger classification.

For each ingredient, the resolver tries these steps in order:

1. Look up its name in the catalogue of bases and aliases.
2. Apply deterministic rules, such as singularizing and removing preparation or size words,
   then look up the result again. Product-changing words such as "dried" and "ground" stay.
3. Send remaining unknown names to Claude Haiku in batches of up to 30 names. The model proposes
   a canonical base and aisle. Successful answers are stored with origin `auto`, so later uses
   normally resolve without another model call.

Shopping items also pass through the resolver when added or submitted during sync. Only live
items without a base can trigger AI. An item with a base but no aisle gets its aisle from the
catalogue. Items that already have both fields skip classification. Offline additions appear
immediately and can be classified when they sync. Adding a known recipe ingredient to the list
normally needs no model call.

The [recipe backfill](docs/DEPLOY.md#ingredient-bases-for-existing-recipes) also enables AI for
unknown names. It processes existing recipes in pages and can be rerun after AI becomes available.
A "change category" on the shopping list updates the catalogue with origin `user` without calling
a model; catalogue migrations and the backfill never override it. The MCP
`set_ingredient` correction re-resolves recipes without AI. User corrections take priority over
automatic catalogue entries.

Classification requires `ANTHROPIC_API_KEY`. Without a key, during a recorded outage, or after a
model failure, unknown names keep a rule-derived base under **Other**. The resolver does not store
that fallback as a learned catalogue entry, so later recipe saves or backfill runs can retry.
Credit exhaustion or a rejected key pauses AI calls for one hour. Unknown ingredients can delay
a save while the server waits for the model, with a 20-second timeout per batch.

Shopping rows that already carry a fallback base and aisle skip later classification. They do not
automatically retry when AI recovers. The recipe backfill places live shopping rows again, so they
regroup after the catalogue changed.

This classifier is separate from the model that extracts a recipe from a URL. Saving the imported
recipe runs ingredient resolution after extraction.

## Architecture

One Worker serves the built SPA and a Hono JSON API under `/api`. Every request goes through the
Worker first (`assets.run_worker_first`), so the login check covers the static files too.

```
shared/      zod schemas and types shared by client and server, tag scheme, line parser,
             scaler, search, lint rules for recipe content
worker/      entry with the MCP OAuth provider (index.ts), Hono app (app.ts), D1 access (repo.ts),
             login (auth.ts, session.ts), MCP consent page (oauth.ts) and tools (mcp.ts),
             covers on R2 (covers.ts), generated covers (coverGen.ts), link import (urlImport.ts,
             pageFetch.ts, extract.ts, recipeLlm.ts, ldDraft.ts)
src/         React 19 client: pages, components, lib (router, signal, api client),
             store (IndexedDB, outbox, sync)
sw/sw.js     hand-written service worker; sw-plugin.ts injects the precache list at build time
migrations/  D1 schema
seed/        four demo recipes with ratings and comments
import/      normalization contract (NORMALIZE.md) and tooling for a one-off Asana import
```

Storage:

| binding    | type | holds                                                                                                     |
| ---------- | ---- | --------------------------------------------------------------------------------------------------------- |
| `DB`       | D1   | recipes, ratings, comments, shopping items, revisions, link-import log, ingredient catalogue, aisle order |
| `COVERS`   | R2   | cover images, keyed by content hash                                                                       |
| `OAUTH_KV` | KV   | MCP OAuth clients, grants and tokens                                                                      |

The client renders from IndexedDB first and revalidates from `/api`. Offline writes are applied
optimistically and queued in an outbox of idempotent requests. The shopping list merges per item
with last-write-wins on the edit time and tombstones for deletes, and polls with a server
revision cursor.

The users are the keys of `LOGINS` in `wrangler.jsonc`, each with its Google email and GitHub user
id. Adding a person is a config change and a deploy; removing one ends their sessions.

## Local development

Needs Node 22 or newer (the worker tests use `node:sqlite`).

```sh
npm ci
npm run dev
```

`npm run dev` copies `wrangler.example.jsonc` to `wrangler.jsonc` and `.dev.vars.example` to
`.dev.vars` when they are missing, applies the migrations to a local D1, seeds the demo recipes
and serves the app on http://localhost:8788.

`.dev.vars` sets `DEV_LOGIN=true`, so local dev needs no OAuth app: the login page offers
"log in as <user>" for each `LOGINS` key. Dev login also requires a localhost or
127.0.0.1 host, and `wrangler deploy` never uploads `.dev.vars`, so it cannot work on a deployed
Worker. Open a normal and a private window to act as two users at once.

Link import needs `ANTHROPIC_API_KEY` in `.dev.vars`. Without it the import still works without AI.

Other scripts:

```sh
npm run build       # dist/client (assets and sw.js) and the Worker bundle
npm run preview     # the production build on :8788; the service worker only runs here
npm run db:reset    # wipe the local D1, migrate and seed again
```

To try offline mode, run `npm run build && npm run preview`, open a few recipes, then switch
DevTools to offline and reload.

## Tests

```sh
npm run check       # tsc for the app, the Worker, the node scripts and the Worker tests
npm test            # vitest
```

The worker tests in `test/worker/` run the real Hono app and OAuth provider against the real
migrations on `node:sqlite`, with an in-memory R2 and KV and a fake network. They need no
Cloudflare account and no `wrangler.jsonc`.

## Deploy

See [docs/DEPLOY.md](docs/DEPLOY.md) for a deploy from zero: D1, R2 and KV, OAuth apps, secrets,
allowlists, staging, a custom domain and connecting Claude over MCP.

## License

MIT, see [LICENSE](LICENSE).
