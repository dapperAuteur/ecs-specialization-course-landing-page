import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * The preview ebook is not available yet (2026-12-15), and /ebook/[slug] answers 404 for every
 * slug, so no page may link to it or offer a download. The suite runs in the node environment, so
 * it scans source instead of rendering. Saying the ebook is not available yet is allowed;
 * offering it is not.
 */
const read = (rel: string) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf-8');

const PAGES = [
  'components/Hero.tsx',
  'components/SiteHeader.tsx',
  'components/Footer.tsx',
  'app/thanks/page.tsx',
  'app/page.tsx',
  'app/layout.tsx',
];

describe('no page links to the preview ebook while it is not available', () => {
  for (const file of PAGES) {
    it(`${file} has no /ebook/ href`, () => {
      // A string literal that starts with /ebook/ is a link; a comment naming the route file is not.
      expect(read(file)).not.toMatch(/["'`]\/ebook\//);
    });

    it(`${file} offers no ebook download`, () => {
      const src = read(file);
      expect(src).not.toMatch(/download the (free|preview) ebook/i);
      expect(src).not.toMatch(/free (preview )?ebook/i);
      expect(src).not.toMatch(/yours to read/i);
    });
  }

  it('the thanks page still thanks the visitor and links home', () => {
    const src = read('app/thanks/page.tsx');
    expect(src).toMatch(/on the list/i);
    expect(src).toMatch(/href="\/"/);
  });
});
