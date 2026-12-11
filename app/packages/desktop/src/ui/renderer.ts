// A Griffel renderer that works under our CSP (`style-src 'self'`, SPEC §3.7).
// Griffel's default renderer creates <style> elements, which the CSP blocks (they have no nonce). This one puts the same
// rules into constructable stylesheets and adopts them into the document, which the CSP does not restrict. The rules
// keep Griffel's bucket order (reset, default, link, ..., focus, hover, active, ..., @media), so specificity is unchanged.
import { createDOMRenderer, type GriffelRenderer } from '@fluentui/react-components';

/** Griffel's bucket order (getStyleSheetForBucket.js): later buckets win over earlier ones. */
const BUCKET_ORDER = ['r', 'd', 'l', 'v', 'w', 'f', 'i', 'h', 'a', 's', 'k', 't', 'm', 'c', 'x'];

interface Bucket {
  key: string;
  order: number;
  priority: number;
  condition: string;
  sheet: CSSStyleSheet;
}

type Entry = string | [string, { p?: number; m?: string; x?: string }];

export function createAdoptedStyleRenderer(doc: Document): GriffelRenderer {
  const renderer = createDOMRenderer(doc);
  const buckets = new Map<string, Bucket>();
  const view = doc.defaultView;
  if (view === null) throw new Error('the document has no window');

  const sorted = () =>
    [...buckets.values()].sort(
      (a, b) =>
        a.order - b.order ||
        a.priority - b.priority ||
        (a.condition < b.condition ? -1 : a.condition > b.condition ? 1 : 0),
    );

  function bucketFor(name: string, entry: Entry): Bucket {
    const meta = typeof entry === 'string' ? {} : entry[1];
    const priority = meta.p ?? 0;
    const condition = meta.m ?? meta.x ?? '';
    const key = `${name}|${priority}|${condition}`;
    let bucket = buckets.get(key);
    if (bucket === undefined) {
      bucket = { key, order: BUCKET_ORDER.indexOf(name), priority, condition, sheet: new view!.CSSStyleSheet() };
      buckets.set(key, bucket);
      doc.adoptedStyleSheets = sorted().map((b) => b.sheet);
    }
    return bucket;
  }

  renderer.insertCSSRules = (cssRules) => {
    const byBucket = cssRules as unknown as Record<string, Entry[]>;
    for (const name of Object.keys(byBucket)) {
      for (const entry of byBucket[name] ?? []) {
        const rule = typeof entry === 'string' ? entry : entry[0];
        if (renderer.insertionCache[rule] !== undefined) continue;
        renderer.insertionCache[rule] = name as never;
        try {
          const { sheet } = bucketFor(name, entry);
          sheet.insertRule(rule, sheet.cssRules.length);
        } catch {
          // Griffel ignores rules the browser rejects (vendor-prefixed selectors); so do we.
        }
      }
    }
  };
  return renderer;
}
