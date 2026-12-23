import { and, eq, inArray, isNull, or, schema, sql, type Transaction } from "@devsfleet/db";
import type { ScanCandidate, ScanKind, ScanLineFlag, ScanLineState } from "@devsfleet/shared-types";
import { normalizeBarcode, searchKey } from "@devsfleet/shared-utils";

/**
 * MATCHING
 *
 * Deterministic and in the database: the model read the paper, but which of
 * our products a row means is decided here, from evidence a person can see,
 * and confirmed by that person. Best evidence first:
 *
 *   1. what this supplier/customer's wording meant last time (product_aliases);
 *   2. a code printed on the row: the supplier's own code, or our SKU/barcode;
 *   3. the closest names, by trigram similarity.
 */

/** A name match preselects only when it is this good… */
export const SUGGEST_MIN_SCORE = 0.55;
/** …and clearly better than the runner-up, so two near-identical items are never guessed between. */
export const SUGGEST_MIN_LEAD = 0.1;
/** Below this a name is not worth offering at all. */
const OFFER_MIN_SCORE = 0.3;
const MAX_CANDIDATES = 5;

/** A party is picked for the person only when its name is this close and stands out. */
const PARTY_PICK_SCORE = 0.6;
const PARTY_PICK_LEAD = 0.15;

export interface LineToMatch {
  text: string;
  code: string | null;
  unit: string | null;
}

export interface LineMatch {
  state: ScanLineState;
  variantId: string | null;
  unitId: string | null;
  candidates: ScanCandidate[];
  flags: ScanLineFlag[];
}

export interface Party {
  type: "supplier" | "customer";
  id: string | null;
}

/**
 * What people write for a unit, grouped. A row saying "ctn" matches a
 * packaging named "Carton" or abbreviated "CTN"; "nos" is the base piece.
 */
const UNIT_GROUPS: string[][] = [
  ["pc", "pcs", "piece", "pieces", "nos", "no", "each", "ea", "unit", "units", "pce"],
  ["ctn", "ctns", "carton", "cartons", "cs", "case", "cases"],
  ["box", "boxes", "bx"],
  ["bag", "bags"],
  ["doz", "dozen", "dz"],
  ["kg", "kgs", "kilo", "kilogram", "kilograms"],
  ["g", "gm", "gms", "gram", "grams"],
  ["m", "mtr", "mtrs", "meter", "meters", "metre", "metres"],
  ["ft", "feet", "foot"],
  ["roll", "rolls", "rl"],
  ["set", "sets"],
  ["pkt", "pkts", "packet", "packets", "pack", "packs", "pk"],
  ["l", "ltr", "ltrs", "litre", "litres", "liter", "liters"],
  ["gal", "gallon", "gallons"],
  ["bundle", "bundles", "bdl"],
  ["pair", "pairs", "pr"],
  ["sheet", "sheets", "sht"],
  ["coil", "coils"],
  ["drum", "drums"],
  ["tin", "tins", "can", "cans"],
];
const UNIT_CANON = new Map<string, string>(UNIT_GROUPS.flatMap((group) => group.map((w) => [w, group[0]!] as const)));

/** "CTN." → "ctn", "Cartons" → "ctn", "Box" → "box"; anything unknown comes back lower-cased. */
export function canonicalUnit(text: string | null | undefined): string | null {
  if (!text) return null;
  const word = text.toLowerCase().replace(/[^a-z]/g, "");
  if (!word) return null;
  return UNIT_CANON.get(word) ?? word;
}

export interface UnitOption {
  /** Null = the product's base unit. */
  id: string | null;
  name: string;
  abbreviation: string;
  factor: string;
}

/**
 * The packaging a written unit means. No unit written → the base unit. A unit
 * nothing matches → the base unit, flagged, because the person has to check
 * whether "2 ctn" was two cartons or two pieces.
 */
export function resolveUnit(unitText: string | null, options: UnitOption[]): { unitId: string | null; known: boolean } {
  const wanted = canonicalUnit(unitText);
  if (!wanted) return { unitId: null, known: true };
  const hit = options.find((o) => canonicalUnit(o.name) === wanted || canonicalUnit(o.abbreviation) === wanted);
  if (hit) return { unitId: hit.id, known: true };
  return { unitId: null, known: false };
}

/** Whether the best name match is good enough, and far enough ahead, to preselect. */
export function shouldSuggest(scores: number[]): boolean {
  const [best, second] = scores;
  if (best === undefined || best < SUGGEST_MIN_SCORE) return false;
  return second === undefined || best - second >= SUGGEST_MIN_LEAD;
}

interface VariantRow {
  variantId: string;
  productId: string;
  name: string;
  variantName: string | null;
  sku: string;
}

/** Name, variant and SKU of live variants, keyed by id. A deleted or switched-off one is simply absent. */
export async function describeVariants(tx: Transaction, variantIds: string[]): Promise<Map<string, VariantRow>> {
  if (variantIds.length === 0) return new Map();
  const rows = await tx
    .select({
      variantId: schema.productVariants.id,
      productId: schema.products.id,
      name: schema.products.name,
      variantName: schema.productVariants.variantName,
      sku: schema.productVariants.sku,
    })
    .from(schema.productVariants)
    .innerJoin(schema.products, eq(schema.productVariants.productId, schema.products.id))
    .where(
      and(
        inArray(schema.productVariants.id, variantIds),
        isNull(schema.productVariants.deletedAt),
        eq(schema.productVariants.isActive, true),
        isNull(schema.products.deletedAt),
        eq(schema.products.isActive, true),
      ),
    );
  return new Map(rows.map((r) => [r.variantId, r]));
}

/** The base unit and every packaging of each variant, for choosing and checking units. */
export async function unitOptions(tx: Transaction, variantIds: string[]): Promise<Map<string, UnitOption[]>> {
  const out = new Map<string, UnitOption[]>();
  if (variantIds.length === 0) return out;
  const base = await tx
    .select({ variantId: schema.productVariants.id, name: schema.units.name, abbreviation: schema.units.abbreviation })
    .from(schema.productVariants)
    .innerJoin(schema.products, eq(schema.productVariants.productId, schema.products.id))
    .innerJoin(schema.units, eq(schema.products.unitId, schema.units.id))
    .where(inArray(schema.productVariants.id, variantIds));
  for (const b of base) out.set(b.variantId, [{ id: null, name: b.name, abbreviation: b.abbreviation, factor: "1" }]);

  const packs = await tx
    .select({
      id: schema.variantUnits.id,
      variantId: schema.variantUnits.variantId,
      name: schema.units.name,
      abbreviation: schema.units.abbreviation,
      factor: schema.variantUnits.conversionFactor,
    })
    .from(schema.variantUnits)
    .innerJoin(schema.units, eq(schema.variantUnits.unitId, schema.units.id))
    .where(inArray(schema.variantUnits.variantId, variantIds));
  for (const p of packs) out.get(p.variantId)?.push({ id: p.id, name: p.name, abbreviation: p.abbreviation, factor: p.factor });
  return out;
}

/** Closest live variants by name, best first. */
export async function nameCandidates(tx: Transaction, text: string, limit = MAX_CANDIDATES): Promise<(VariantRow & { score: number })[]> {
  const needle = searchKey(text);
  if (!needle) return [];
  // `<%` uses the trigram index on search_key; the default 0.6 threshold
  // would drop exactly the misspellings this exists for ("elbo" for "elbow").
  await tx.execute(sql`SELECT set_config('pg_trgm.word_similarity_threshold', ${String(OFFER_MIN_SCORE)}, true)`);
  const rows = await tx.execute<{
    variant_id: string;
    product_id: string;
    name: string;
    variant_name: string | null;
    sku: string;
    score: number;
  }>(sql`
    SELECT pv.id AS variant_id, p.id AS product_id, p.name, pv.variant_name, pv.sku,
           greatest(word_similarity(${needle}, pv.search_key), similarity(pv.search_key, ${needle}))::real AS score
    FROM product_variants pv
    JOIN products p ON p.id = pv.product_id
    WHERE pv.deleted_at IS NULL AND pv.is_active
      AND p.deleted_at IS NULL AND p.is_active
      AND ${needle} <% pv.search_key
    ORDER BY score DESC, similarity(pv.search_key, ${needle}) DESC, pv.sku
    LIMIT ${limit}
  `);
  return [...rows].map((r) => ({
    variantId: r.variant_id,
    productId: r.product_id,
    name: r.name,
    variantName: r.variant_name,
    sku: r.sku,
    score: Math.round(Number(r.score) * 100) / 100,
  }));
}

/**
 * Candidates and a starting state for every line of one invoice. Batched by
 * evidence type rather than per line, so a 40-line invoice is a handful of
 * queries plus one similarity search per line.
 */
export async function matchLines(tx: Transaction, lines: LineToMatch[], party: Party): Promise<LineMatch[]> {
  const keys = lines.map((l) => searchKey(l.text));

  // 1. What this party's wording meant before; a business-wide alias as fallback.
  const aliasRows = keys.some(Boolean)
    ? await tx
        .select({
          aliasKey: schema.productAliases.aliasKey,
          partyType: schema.productAliases.partyType,
          variantId: schema.productAliases.variantId,
          unitId: schema.productAliases.unitId,
        })
        .from(schema.productAliases)
        .where(
          and(
            inArray(schema.productAliases.aliasKey, [...new Set(keys.filter(Boolean))]),
            party.id
              ? or(
                  and(eq(schema.productAliases.partyType, party.type), eq(schema.productAliases.partyId, party.id)),
                  eq(schema.productAliases.partyType, "any"),
                )
              : eq(schema.productAliases.partyType, "any"),
          ),
        )
    : [];
  const aliasFor = (key: string) =>
    aliasRows.find((a) => a.aliasKey === key && a.partyType !== "any") ?? aliasRows.find((a) => a.aliasKey === key && a.partyType === "any");

  // 2. Codes printed on the rows: the supplier's own, then ours.
  const codes = [...new Set(lines.map((l) => l.code).filter((c): c is string => !!c))];
  const supplierCodeRows =
    codes.length && party.type === "supplier" && party.id
      ? await tx
          .select({
            variantId: schema.productSupplierLinks.variantId,
            sku: schema.productSupplierLinks.supplierSku,
            barcode: schema.productSupplierLinks.supplierBarcode,
          })
          .from(schema.productSupplierLinks)
          .where(
            and(
              eq(schema.productSupplierLinks.supplierId, party.id),
              or(inArray(schema.productSupplierLinks.supplierSku, codes), inArray(schema.productSupplierLinks.supplierBarcode, codes)),
            ),
          )
      : [];
  const ownCodeRows = codes.length
    ? await tx
        .select({ variantId: schema.productVariants.id, sku: schema.productVariants.sku, barcode: schema.productVariants.barcode })
        .from(schema.productVariants)
        .where(
          and(
            isNull(schema.productVariants.deletedAt),
            or(inArray(schema.productVariants.sku, codes), inArray(schema.productVariants.barcode, codes.map(normalizeBarcode))),
          ),
        )
    : [];

  type Hit = { variantId: string; unitId: string | null; via: ScanCandidate["via"] };
  const strongHits: (Hit | null)[] = lines.map((line, i) => {
    const alias = keys[i] ? aliasFor(keys[i]!) : undefined;
    if (alias) return { variantId: alias.variantId, unitId: alias.unitId, via: "alias" };
    if (line.code) {
      const supplierHit = supplierCodeRows.find((r) => r.sku === line.code || r.barcode === line.code);
      if (supplierHit) return { variantId: supplierHit.variantId, unitId: null, via: "supplier_code" };
      const own = ownCodeRows.find((r) => r.sku === line.code);
      if (own) return { variantId: own.variantId, unitId: null, via: "sku" };
      const barcode = ownCodeRows.find((r) => r.barcode && r.barcode === normalizeBarcode(line.code!));
      if (barcode) return { variantId: barcode.variantId, unitId: null, via: "barcode" };
    }
    return null;
  });

  // 3. Names, for every line: even a strong hit gets alternatives in the picker.
  const named: Awaited<ReturnType<typeof nameCandidates>>[] = [];
  for (const line of lines) named.push(await nameCandidates(tx, line.text));

  const allIds = [...new Set([...strongHits.flatMap((h) => (h ? [h.variantId] : [])), ...named.flat().map((c) => c.variantId)])];
  const described = await describeVariants(tx, allIds);
  const units = await unitOptions(tx, allIds);

  return lines.map((line, i) => {
    const hit = strongHits[i];
    const flags: ScanLineFlag[] = [];
    const candidates: ScanCandidate[] = [];
    const add = (variantId: string, score: number, via: ScanCandidate["via"], unitId: string | null) => {
      const v = described.get(variantId);
      if (!v || candidates.some((c) => c.variantId === variantId)) return;
      const options = units.get(variantId) ?? [];
      const resolved = unitId !== null ? { unitId, known: true } : resolveUnit(line.unit, options);
      const unit = options.find((o) => o.id === resolved.unitId);
      candidates.push({
        variantId,
        productId: v.productId,
        name: v.name,
        variantName: v.variantName,
        sku: v.sku,
        score,
        via,
        unitId: resolved.unitId,
        unitName: unit?.name ?? null,
      });
    };

    if (hit) add(hit.variantId, 1, hit.via, hit.unitId);
    for (const c of named[i]!) add(c.variantId, c.score, "name", null);

    const top = candidates[0];
    let state: ScanLineState = "unmatched";
    if (hit && top?.variantId === hit.variantId) state = "matched";
    else if (top && shouldSuggest(named[i]!.map((c) => c.score))) state = "suggested";

    const chosen = state === "unmatched" ? null : top!;
    if (chosen && line.unit) {
      const known = resolveUnit(line.unit, units.get(chosen.variantId) ?? []).known || chosen.via === "alias";
      if (!known) flags.push("unit_unknown");
    }

    return {
      state,
      variantId: chosen?.variantId ?? null,
      unitId: chosen?.unitId ?? null,
      candidates: candidates.slice(0, MAX_CANDIDATES),
      flags,
    };
  });
}

const LEGAL_FORMS = new Set(["llc", "wll", "fze", "fzc", "fzco", "fz", "est", "ltd", "limited", "pvt", "pte", "inc", "co", "company"]);

/** A business name without punctuation or its legal form: "SAFFRON TIME TRADING L.L.C" → "saffron time trading". */
export function businessKey(name: string): string {
  const words = name
    .toLowerCase()
    .replace(/\bl\s+l\s+c\b/g, "llc")
    .replace(/&/g, " and ")
    .replace(/[.'’]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .split(" ");
  const kept = words.filter((w) => !LEGAL_FORMS.has(w));
  return (kept.length ? kept : words).join(" ");
}

/**
 * Suppliers or customers whose name is close to what the paper says, best
 * first. A supplier is picked only when it is the same business, by TRN or by
 * name: a merely similar one is offered, because the alternative is adding
 * the supplier, not leaving it blank.
 */
export async function partyCandidates(
  tx: Transaction,
  kind: ScanKind,
  name: string | null,
  trn: string | null = null,
): Promise<{ candidates: { id: string; name: string; score: number }[]; pick: string | null }> {
  const table = kind === "purchase" ? sql`suppliers` : sql`customers`;
  const taxId = trn?.replace(/[^A-Za-z0-9]/g, "").toUpperCase();
  if (taxId) {
    const [same] = await tx.execute<{ id: string; name: string }>(sql`
      SELECT t.id, t.name FROM ${table} t
      WHERE t.deleted_at IS NULL AND t.is_active
        AND upper(regexp_replace(t.trn, '[^A-Za-z0-9]', '', 'g')) = ${taxId}
      ORDER BY t.created_at LIMIT 1
    `);
    if (same) return { candidates: [{ id: same.id, name: same.name, score: 1 }], pick: same.id };
  }
  const needle = name?.toLowerCase().trim();
  if (!needle) return { candidates: [], pick: null };
  const rows = await tx.execute<{ id: string; name: string; score: number }>(sql`
    SELECT t.id, t.name,
           greatest(word_similarity(${needle}, lower(t.name)), similarity(lower(t.name), ${needle}))::real AS score
    FROM ${table} t
    WHERE t.deleted_at IS NULL AND t.is_active
    ORDER BY score DESC, t.name
    LIMIT 10
  `);
  const key = businessKey(needle);
  const exact = [...rows].find((r) => businessKey(r.name) === key);
  if (exact) return { candidates: [{ id: exact.id, name: exact.name, score: 1 }], pick: exact.id };
  const candidates = [...rows]
    .slice(0, 3)
    .map((r) => ({ id: r.id, name: r.name, score: Math.round(Number(r.score) * 100) / 100 }))
    .filter((r) => r.score >= OFFER_MIN_SCORE);
  if (kind === "purchase") return { candidates, pick: null };
  const [best, second] = candidates;
  const pick = best && best.score >= PARTY_PICK_SCORE && (!second || best.score - second.score >= PARTY_PICK_LEAD) ? best.id : null;
  return { candidates, pick };
}

/**
 * Remember what each confirmed line's wording meant, for this party and, if
 * no other product already claims that wording, for the whole business.
 */
export async function learnAliases(
  tx: Transaction,
  tenantId: string,
  party: Party,
  confirmed: { text: string; variantId: string; unitId: string | null }[],
): Promise<void> {
  for (const line of confirmed) {
    const aliasKey = searchKey(line.text);
    if (!aliasKey) continue;
    const targets: { partyType: "supplier" | "customer" | "any"; partyId: string | null }[] = [{ partyType: "any", partyId: null }];
    if (party.id) targets.unshift({ partyType: party.type, partyId: party.id });
    for (const target of targets) {
      await tx
        .insert(schema.productAliases)
        .values({ tenantId, ...target, aliasKey, variantId: line.variantId, unitId: line.unitId })
        .onConflictDoUpdate({
          target: [schema.productAliases.tenantId, schema.productAliases.partyType, schema.productAliases.partyId, schema.productAliases.aliasKey],
          // The party's own alias follows the latest confirmation. The
          // business-wide one is only counted when it still agrees, so two
          // suppliers using one word for different items can't flip it back
          // and forth.
          set:
            target.partyType === "any"
              ? {
                  uses: sql`CASE WHEN product_aliases.variant_id = ${line.variantId} THEN product_aliases.uses + 1 ELSE product_aliases.uses END`,
                  lastUsedAt: sql`now()`,
                }
              : { variantId: line.variantId, unitId: line.unitId, uses: sql`product_aliases.uses + 1`, lastUsedAt: sql`now()` },
        });
    }
  }
}
