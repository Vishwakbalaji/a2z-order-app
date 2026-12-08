import 'fake-indexeddb/auto';
import { describe, it, expect } from 'vitest';
import { AppDB, useDb, db } from '../src/db/db';
import * as S from '../src/state/store';
import { BUNDLED_DATASETS } from '../src/data/bundled';
import { ADDED_FLAVORS } from '../src/data/addedFlavors';
import { CORRECTED_CATALOG } from '../src/data/correctedCatalog';
import { syncBundledData } from '../src/db/importer';
import { search } from '../src/lib/search';
import { displayName } from '../src/lib/products';

let n = 0;
async function fresh() {
  useDb(new AppDB(`flavors-${++n}`));
  await S.init();
  return S.getState();
}
const sizeOf = (name: string) => /(\d+(?:\.\d+)?)\s?OZ\b/.exec(name.replace(/120Z/, '12OZ'))?.[1];

describe('missing flavors added at catalog prices (bundled v11)', () => {
  it('every added flavor costs what the catalog charges that brand at the same size; no duplicates', () => {
    const catNames = new Set(CORRECTED_CATALOG.map((r) => r[0].replace(/\s+/g, ' ').toUpperCase()));
    const seen = new Set<string>();
    for (const [name, cents, group] of ADDED_FLAVORS) {
      expect(catNames.has(name), name).toBe(false);
      expect(seen.has(name), name).toBe(false);
      seen.add(name);
      const sz = sizeOf(name);
      const sameSize = CORRECTED_CATALOG.filter((r) => r[4] === group && r[1] != null && sizeOf(r[0]) === sz && !/VRTY|VARIETY|JAVA/.test(r[0]));
      expect(sameSize.length, `${name}: catalog has ${group} ${sz} oz`).toBeGreaterThan(0);
      expect(new Set(sameSize.map((r) => r[1])).has(cents), `${name} ${cents}`).toBe(true);
    }
    const by = (g: string) => ADDED_FLAVORS.filter((r) => r[2] === g).length;
    expect({ Monster: by('Monster'), Celsius: by('Celsius'), C4: by('C4'), Ghost: by('Ghost'), 'Red Bull': by('Red Bull'), Bang: by('Bang'), Alani: by('Alani'), Bloom: by('Bloom') }).toEqual({
      Monster: 35, Celsius: 5, C4: 21, Ghost: 18, 'Red Bull': 17, Bang: 4, Alani: 8, Bloom: 2,
    });
  });

  it('fresh phone: the flavors are on the list under their brand, priced (green), searchable', async () => {
    const s = await fresh();
    for (const [name, cents] of ADDED_FLAVORS) {
      const p = s.products.find((x) => x.listName === name)!;
      expect(p, name).toBeTruthy();
      expect(s.browseIds).toContain(p.id);
      expect(S.priceInfoOf(p.id), name).toMatchObject({ cents, status: 'confirmed' });
    }
    const names = (q: string) => search(q, s.browseIds, s.index).map((id) => displayName(s.productById.get(id)!));
    expect(names('ghost og')).toContain('GHOST OG 16OZ 12CT');
    expect(names('monster ultra peachy')).toContain('MONSTER ULTRA PEACHY KEEN 16OZ 24CT');
    expect(names('red bull zero 12')).toContain('RED BULL ZERO 12OZ 24CT');
    // listed right after the brand's catalog products (same brand heading)
    const ids = s.browseIds;
    const monster = ids.filter((id) => s.productById.get(id)!.category === 'Monster');
    expect(Math.max(...monster.map((id) => ids.indexOf(id))) - Math.min(...monster.map((id) => ids.indexOf(id)))).toBe(monster.length - 1);
    expect(s.settings.dataNotice?.title).toBe('Missing flavors added');
  });

  it('a phone with v10: nothing else changes; applied once', async () => {
    const later = BUNDLED_DATASETS.splice(10);
    try {
      await fresh();
      const before = await db.products.count();
      BUNDLED_DATASETS.push(...later);
      expect(await syncBundledData()).toEqual([11]);
      expect(await db.products.count()).toBe(before + ADDED_FLAVORS.length);
      expect(await syncBundledData()).toEqual([]);
    } finally {
      BUNDLED_DATASETS.splice(10, BUNDLED_DATASETS.length - 10, ...later);
    }
  });
});
