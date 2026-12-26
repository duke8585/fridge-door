/**
 * Shared shopping list domain operations used by both the HTTP API (`worker/app.ts`)
 * and the MCP server (`worker/mcp.ts`) so placement, LWW timestamps and tombstones never drift.
 */
import { type Aisle, aisleLabel, buildCatalogue } from "../shared/catalogue";
import { parseIngredientLine } from "../shared/parse";
import { scaleSections } from "../shared/recipeMarkdown";
import { type MetricUnit, type Recipe, type ShoppingItem, ShoppingItemSchema, toFieldErrors } from "../shared/schema";
import { byAisle, groupShopping, ingredientsToShopping, nextTimestamp, placeOf } from "../shared/shopping";
import type { AiEnv } from "./ai";
import { placeShopping } from "./catalogue";
import * as repo from "./repo";

export type NewShoppingEntry =
  | string
  | {
      item: string;
      qty?: number;
      qtyMax?: number;
      unit?: MetricUnit;
      recipe_id?: string;
      recipe_title?: string;
      scale?: number;
      base?: string;
      aisle?: Aisle;
    };

export type ShoppingItemView = {
  id: string;
  item: string;
  qty: number | null;
  qty_max: number | null;
  unit: MetricUnit | null;
  base: string;
  aisle: Aisle;
  checked: boolean;
  recipe_id: string | null;
  recipe_title: string | null;
  scale: number | null;
};

export type ShoppingListView = {
  total: number;
  unchecked: number;
  checked: number;
  aisles: {
    aisle: Aisle;
    label: string;
    groups: {
      base: string;
      all_checked: boolean;
      items: ShoppingItemView[];
    }[];
  }[];
  items: ShoppingItemView[];
};

export type AddShoppingResult = { ok: true; items: ShoppingItem[] } | { ok: false; errors: string[] };

const toView = (it: ShoppingItem, base: string, aisle: Aisle): ShoppingItemView => ({
  id: it.id,
  item: it.item,
  qty: it.qty ?? null,
  qty_max: it.qtyMax ?? null,
  unit: it.unit ?? null,
  base,
  aisle,
  checked: it.checked,
  recipe_id: it.recipe_id ?? null,
  recipe_title: it.recipe_title ?? null,
  scale: it.scale ?? null,
});

function formatSchemaIssues(prefix: string, issues: readonly { path: readonly PropertyKey[]; message: string }[]): string {
  const fields = toFieldErrors(issues);
  const details = Object.entries(fields)
    .map(([k, msg]) => (k === "_" ? msg : `${k}: ${msg}`))
    .join("; ");
  return `${prefix}: ${details}`;
}

/** Validate structured constraints that ShoppingItemSchema does not express (e.g. unit without qty, qtyMax <= qty). */
function itemConstraintErrors(row: { qty?: number; qtyMax?: number; unit?: MetricUnit }): string[] {
  const out: string[] = [];
  if (row.qtyMax !== undefined && row.qty === undefined) out.push("qty: Range needs a min qty");
  if (row.qtyMax !== undefined && row.qty !== undefined && row.qtyMax <= row.qty) out.push("qtyMax: Max must be > qty");
  if (row.unit !== undefined && row.qty === undefined) out.push("qty: Unit without qty");
  return out;
}

/** Current live shopping list grouped by aisle (household order) and ingredient base. */
export async function listShopping(db: D1Database, opts: { includeChecked?: boolean } = {}): Promise<ShoppingListView> {
  const includeChecked = opts.includeChecked ?? true;
  const [live, catData, order] = await Promise.all([repo.listLiveShopping(db), repo.loadCatalogue(db), repo.getAisleOrder(db)]);
  const cat = buildCatalogue(catData);
  const filtered = includeChecked ? live : live.filter((i) => !i.checked);
  const groups = groupShopping(filtered, cat);
  const sections = byAisle(groups, order?.order);
  const items: ShoppingItemView[] = [];
  const aisles = sections.map((section) => ({
    aisle: section.aisle,
    label: aisleLabel(section.aisle),
    groups: section.groups.map((g) => {
      const groupItems = g.lines.map((l) => {
        const placed = placeOf(l, cat);
        const view = toView(l, placed.base, placed.aisle);
        items.push(view);
        return view;
      });
      return { base: g.key, all_checked: g.allChecked, items: groupItems };
    }),
  }));
  const checked = live.filter((i) => i.checked).length;
  return {
    total: live.length,
    unchecked: live.length - checked,
    checked,
    aisles,
    items,
  };
}

/**
 * Add one or more standalone/custom items, resolving bases and aisles via the catalogue.
 * Every row is validated against ShoppingItemSchema both before placement and after placement
 * so malformed items can never break downstream phone /api/shopping/sync batches.
 */
export async function addShoppingItems(
  env: AiEnv,
  entries: readonly NewShoppingEntry[],
  now: Date = new Date(),
  makeId: () => string = () => `s-${crypto.randomUUID()}`,
): Promise<AddShoppingResult> {
  let ts = nextTimestamp(undefined, now);
  const rows: ShoppingItem[] = [];
  const errors: string[] = [];

  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i]!;
    const label = typeof entry === "string" ? `items[${i}] (${JSON.stringify(entry)})` : `items[${i}] (${JSON.stringify(entry.item)})`;
    let candidate: ShoppingItem;
    if (typeof entry === "string") {
      const parsed = parseIngredientLine(entry);
      if (!parsed) {
        errors.push(`${label}: could not parse as a shopping item`);
        continue;
      }
      candidate = {
        id: makeId(),
        item: parsed.item,
        qty: parsed.qty,
        qtyMax: parsed.qtyMax,
        unit: parsed.unit,
        checked: false,
        updated_at: ts,
      };
    } else {
      candidate = {
        id: makeId(),
        item: entry.item.trim(),
        qty: entry.qty,
        qtyMax: entry.qtyMax,
        unit: entry.unit,
        recipe_id: entry.recipe_id,
        recipe_title: entry.recipe_title,
        scale: entry.scale,
        base: entry.base,
        aisle: entry.aisle,
        checked: false,
        updated_at: ts,
      };
    }

    const extra = itemConstraintErrors(candidate);
    const checked = ShoppingItemSchema.safeParse(candidate);
    if (!checked.success || extra.length > 0) {
      const parts: string[] = [];
      if (!checked.success) parts.push(formatSchemaIssues(label, checked.error.issues));
      if (extra.length > 0) parts.push(`${label}: ${extra.join("; ")}`);
      errors.push(parts.join("; "));
      continue;
    }

    rows.push(checked.data);
    ts = nextTimestamp(ts, now);
  }

  if (errors.length > 0) return { ok: false, errors };
  if (rows.length === 0) return { ok: false, errors: ["No valid shopping items were provided."] };

  const placed = await placeShopping(env, rows);
  const validated: ShoppingItem[] = [];
  for (let i = 0; i < placed.length; i++) {
    const row = placed[i]!;
    const safeRow = row.base && row.base.length > 60 ? { ...row, base: undefined } : row;
    const checked = ShoppingItemSchema.safeParse(safeRow);
    if (!checked.success) {
      errors.push(formatSchemaIssues(`items[${i}] (${JSON.stringify(row.item)})`, checked.error.issues));
      continue;
    }
    validated.push(checked.data);
  }
  if (errors.length > 0) return { ok: false, errors };

  await repo.applyShopping(env.DB, validated);
  return { ok: true, items: validated };
}

/** Add all scaled ingredients from a recipe to the shared shopping list, validating every row atomically. */
export async function addRecipeToShopping(
  env: AiEnv,
  recipe: Recipe,
  scale = 1,
  now: Date = new Date(),
): Promise<{ ok: true; items: ShoppingItem[] } | { ok: false; errors: string[] }> {
  const ingredients = scaleSections(recipe.sections, scale).flatMap((s) => s.ingredients);
  const rows = ingredientsToShopping(ingredients, { ...recipe, scale }, () => `s-${crypto.randomUUID()}`, now.toISOString());
  const placed = await placeShopping(env, rows);
  const validated: ShoppingItem[] = [];
  const errors: string[] = [];
  for (let i = 0; i < placed.length; i++) {
    const row = placed[i]!;
    const safeRow = row.base && row.base.length > 60 ? { ...row, base: undefined } : row;
    const extra = itemConstraintErrors(safeRow);
    const checked = ShoppingItemSchema.safeParse(safeRow);
    if (!checked.success || extra.length > 0) {
      const label = `ingredient[${i}] (${JSON.stringify(row.item)})`;
      const parts: string[] = [];
      if (!checked.success) parts.push(formatSchemaIssues(label, checked.error.issues));
      if (extra.length > 0) parts.push(`${label}: ${extra.join("; ")}`);
      errors.push(parts.join("; "));
      continue;
    }
    validated.push(checked.data);
  }
  if (errors.length > 0) return { ok: false, errors };
  await repo.applyShopping(env.DB, validated);
  return { ok: true, items: validated };
}

/** Patch a single live shopping item (LWW monotonic timestamp). Returns null if missing or deleted. */
export async function patchShoppingItem(
  db: D1Database,
  id: string,
  patch: { checked?: boolean; deleted?: boolean },
  now: Date = new Date(),
): Promise<ShoppingItem | null> {
  const existing = await repo.getShopping(db, id);
  if (!existing || existing.deleted) return null;
  const changed =
    (patch.checked !== undefined && patch.checked !== existing.checked) ||
    (patch.deleted !== undefined && Boolean(patch.deleted) !== Boolean(existing.deleted));
  if (!changed) return existing;
  const next: ShoppingItem = { ...existing, ...patch, updated_at: nextTimestamp(existing.updated_at, now) };
  await repo.applyShopping(db, [next]);
  return next;
}

/**
 * Check or uncheck shopping items by id (single query, LWW monotonic timestamps).
 * Rows already in the requested `checked` state are reported as matched without writing or bumping `updated_at`,
 * so a no-op re-check cannot overwrite a concurrent offline edit.
 */
export async function setShoppingItemsChecked(
  db: D1Database,
  ids: readonly string[],
  checked: boolean,
  now: Date = new Date(),
): Promise<{ updated: ShoppingItem[]; unchanged: ShoppingItem[]; not_found: string[] }> {
  const live = await repo.listLiveShopping(db);
  const byId = new Map(live.map((i) => [i.id, i]));
  const toWrite: ShoppingItem[] = [];
  const unchanged: ShoppingItem[] = [];
  const not_found: string[] = [];

  for (const id of new Set(ids)) {
    const existing = byId.get(id);
    if (!existing) {
      not_found.push(id);
      continue;
    }
    if (existing.checked === checked) {
      unchanged.push(existing);
      continue;
    }
    const next: ShoppingItem = { ...existing, checked, updated_at: nextTimestamp(existing.updated_at, now) };
    toWrite.push(next);
  }
  const accepted = toWrite.length > 0 ? await repo.applyShopping(db, toWrite) : [];
  const written = toWrite.filter((_, i) => accepted[i]);
  return { updated: [...unchanged, ...written], unchanged, not_found };
}

/** Soft-delete (tombstone) shopping items by id and/or recipe_id so removals sync to all devices (single query). */
export async function removeShoppingItems(
  db: D1Database,
  opts: { ids?: readonly string[]; recipeId?: string },
  now: Date = new Date(),
): Promise<{ removed: ShoppingItem[]; not_found: string[] }> {
  const live = await repo.listLiveShopping(db);
  const byId = new Map(live.map((i) => [i.id, i]));
  const toRemove = new Map<string, ShoppingItem>();
  const not_found: string[] = [];
  if (opts.ids) {
    for (const id of new Set(opts.ids)) {
      const existing = byId.get(id);
      if (!existing) {
        not_found.push(id);
      } else {
        toRemove.set(existing.id, existing);
      }
    }
  }
  if (opts.recipeId) {
    for (const item of live) {
      if (item.recipe_id === opts.recipeId) toRemove.set(item.id, item);
    }
  }
  const tombstones = [...toRemove.values()].map((item) => ({
    ...item,
    deleted: true,
    updated_at: nextTimestamp(item.updated_at, now),
  }));
  const accepted = tombstones.length > 0 ? await repo.applyShopping(db, tombstones) : [];
  return { removed: tombstones.filter((_, i) => accepted[i]), not_found };
}

/** Tombstone either all checked live items or all live items on the shopping list. */
export async function clearShopping(db: D1Database, scope: "checked" | "all", now: Date = new Date()): Promise<{ cleared: number }> {
  const live = await repo.listLiveShopping(db);
  const targets = scope === "checked" ? live.filter((i) => i.checked) : live;
  const tombstones = targets.map((item) => ({
    ...item,
    deleted: true,
    updated_at: nextTimestamp(item.updated_at, now),
  }));
  const accepted = tombstones.length > 0 ? await repo.applyShopping(db, tombstones) : [];
  return { cleared: accepted.filter(Boolean).length };
}
