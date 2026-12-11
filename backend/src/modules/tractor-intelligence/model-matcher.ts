import { normKey, type ModelToken } from './text-parsers.js';

/**
 * Ties a model written in a spreadsheet ("575 DI", "Novo", "5036D") to models in our catalogue. Strict on purpose: a filter that
 * is wrongly tied to a tractor gets fitted to it, so every tie that is not an exact name carries a tier and the apps warn.
 *
 *  EXACT      the same name (spaces, case and punctuation ignored): "5036D" = "5036 D".
 *  FAMILY     the sheet's name is the start of the catalogue name ("575 DI" -> "575 DI XP Plus"), or, when it has two or more
 *             words, all of its words appear in order ("Yuvo 275" -> "Yuvo Tech+ 275"). A name completed from shorthand
 *             ("Agrolux 50" from "Agrolux 45, 50, 55") is never better than FAMILY.
 *  GROUP      the sheet names a family ("Novo", "DI"), or a brand alone: every model of the brand whose name or series
 *             contains those words, or (brand alone) no model at all.
 *  UNMATCHED  nothing in the catalogue; kept so an admin can link it by hand.
 * Nothing is matched by similarity of spelling.
 */
export interface CatalogueModel {
  id: string;
  brandId: string;
  brandName: string;
  name: string;
  seriesName: string | null;
}
export interface CatalogueBrand {
  id: string;
  name: string;
}
export type Tier = 'EXACT' | 'FAMILY' | 'GROUP' | 'UNMATCHED';
export interface Match {
  token: string;
  tier: Tier;
  brandId: string | null;
  modelId: string | null;
  note: string | null;
}

const words = (s: string): string[] => normKey(s).split(' ').filter(Boolean);

function startsWithWords(model: string[], token: string): boolean {
  const want = token;
  let joined = '';
  for (let k = 0; k < model.length - 1; k++) {
    joined += model[k];
    if (joined === want) return true;
    if (joined.length >= want.length) return false;
  }
  return false;
}

function inOrder(model: string[], token: string[]): boolean {
  let at = 0;
  for (const w of model) if (w === token[at] && ++at === token.length) return true;
  return false;
}

export class ModelMatcher {
  private readonly byBrandName = new Map<string, CatalogueBrand>();
  private readonly modelsByBrand = new Map<string, CatalogueModel[]>();

  constructor(brands: CatalogueBrand[], models: CatalogueModel[]) {
    for (const b of brands) this.byBrandName.set(normKey(b.name), b);
    for (const m of models) {
      const list = this.modelsByBrand.get(m.brandId) ?? [];
      list.push(m);
      this.modelsByBrand.set(m.brandId, list);
    }
  }

  brandId(canonical: string): string | null {
    return this.byBrandName.get(normKey(canonical))?.id ?? null;
  }

  /** `rowBrands` are the brands the row's brand cell means; they are tried when the token names none. */
  match(token: ModelToken, rowBrands: string[]): Match[] {
    const brands = (token.brand ? [token.brand] : rowBrands).map((b) => ({ name: b, id: this.brandId(b) }));
    const out: Match[] = [];
    const seen = new Set<string>();
    const written = normKey(token.raw) === normKey(token.name) ? '' : ` Written as "${token.raw}" in the source.`;
    const add = (m: Match): void => {
      m = { ...m, note: m.note || written ? `${m.note ?? ''}${written}`.trim() : null };
      const key = `${m.modelId ?? `brand:${m.brandId}:${m.tier}`}`;
      if (!seen.has(key)) {
        seen.add(key);
        out.push(m);
      }
    };

    if (token.kind === 'BRAND') {
      const id = brands[0]?.id ?? null;
      add({ token: token.name, tier: id ? 'GROUP' : 'UNMATCHED', brandId: id, modelId: null, note: `Listed for ${token.name} tractors in general, not for a particular model.` });
      return out;
    }

    const tokenWords = words(token.name);
    const tokenCompact = tokenWords.join('');
    for (const b of brands) {
      if (!b.id) continue;
      for (const m of this.modelsByBrand.get(b.id) ?? []) {
        const modelWords = words(m.name);
        if (token.kind === 'GROUP') {
          const own = new Set([...modelWords, ...words(m.seriesName ?? '')]);
          if (tokenWords.length > 0 && tokenWords.every((w) => own.has(w))) {
            add({ token: token.name, tier: 'GROUP', brandId: b.id, modelId: m.id, note: `The source lists "${token.name}" as a group, not this exact model.` });
          }
          continue;
        }
        const same = modelWords.join('') === tokenCompact;
        if (same && !token.derived) add({ token: token.name, tier: 'EXACT', brandId: b.id, modelId: m.id, note: null });
        else if (same || startsWithWords(modelWords, tokenCompact)) {
          add({ token: token.name, tier: 'FAMILY', brandId: b.id, modelId: m.id, note: same ? `The source gives only part of the name ("${token.raw}"); read as "${token.name}".` : `The source lists "${token.name}"; this model's full name is "${m.name}".` });
        }
      }
    }
    // The looser "all words in order" rule only when nothing closer was found, and only for names of two or more words.
    if (out.length === 0 && tokenWords.length >= 2 && token.kind === 'MODEL') {
      for (const b of brands) {
        if (!b.id) continue;
        for (const m of this.modelsByBrand.get(b.id) ?? []) {
          if (inOrder(words(m.name), tokenWords)) add({ token: token.name, tier: 'FAMILY', brandId: b.id, modelId: m.id, note: `The source lists "${token.name}"; this model's full name is "${m.name}".` });
        }
      }
    }
    if (out.length === 0) {
      const only = brands.length === 1 ? brands[0]!.id : null;
      add({ token: token.name, tier: 'UNMATCHED', brandId: only, modelId: null, note: `"${token.name}" is not in the catalogue.` });
    }
    return out;
  }
}
