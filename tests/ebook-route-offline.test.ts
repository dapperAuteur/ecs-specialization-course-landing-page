import { describe, expect, it, vi } from 'vitest';

/**
 * The preview ebook is not available yet (2026-12-15): no PDF exists, and when one does it is
 * published only after it passes the course's review standard. Until then /ebook/[slug] answers
 * 404 with a plain HTML page for every slug, streams no PDF, touches no disk and logs no download.
 * The mocks below are regression guards: if streaming comes back by accident, they fire.
 */
const stat = vi.fn(async () => ({ isFile: () => true }));
const readFile = vi.fn(async () => Buffer.from('%PDF-1.4 test'));
const insert = vi.fn();
const safeWrite = vi.fn();
const fetchSpy = vi.fn();

vi.stubGlobal('fetch', fetchSpy);

vi.mock('node:fs/promises', () => ({ stat, readFile }));
vi.mock('next/headers', () => ({
  headers: async () => new Headers({ 'user-agent': 'vitest' }),
  cookies: async () => ({ get: () => undefined }),
}));
vi.mock('next/server', () => ({
  after: (fn: () => unknown) => {
    void fn();
  },
}));
vi.mock('@/lib/db', () => ({ getDb: () => ({ insert }) }));
vi.mock('@/lib/db-safe', () => ({ safeWrite }));

const { GET } = await import('@/app/ebook/[slug]/route');

type RouteRequest = Parameters<typeof GET>[0];

function get(slug: string) {
  const req = new Request(
    `https://ecs-specialization.betterbud.club/ebook/${slug}`,
  ) as unknown as RouteRequest;
  return GET(req, { params: Promise.resolve({ slug }) });
}

const NOT_YET = /not available yet/;

describe('GET /ebook/[slug] while the preview ebook is not available', () => {
  const slugs = [
    ['the preview ebook slug', 'ecs-specialization'],
    ['an unknown slug', 'some-other-ebook'],
    ['a slug that would fail the old path check', '../etc/passwd'],
  ] as const;

  for (const [label, slug] of slugs) {
    it(`answers 404 with the plain HTML page for ${label}`, async () => {
      const res = await get(slug);
      const body = await res.text();

      expect(res.status).toBe(404);
      expect(res.headers.get('Content-Type')).toBe('text/html; charset=utf-8');
      expect(res.headers.get('X-Robots-Tag')).toBe('noindex, nofollow');
      expect(body).toMatch(/^<!doctype html>/i);
      expect(body).toMatch(NOT_YET);
      expect(body).toMatch(/review standard/);
      expect(body).toMatch(/href="\/"/);
      expect(body).toMatch(/href="\/#lead-form"/);
    });

    it(`sends no PDF and no attachment for ${label}`, async () => {
      const res = await get(slug);
      const body = await res.text();

      expect(res.status).not.toBe(200);
      expect(res.headers.get('Content-Disposition')).toBeNull();
      expect(body.startsWith('%PDF')).toBe(false);
      expect(body).not.toMatch(/\.pdf/);
    });
  }

  it('names the ebook, never the raw slug', async () => {
    const known = await (await get('ecs-specialization')).text();
    expect(known).toContain('The ECS Specialization preview ebook');
    expect(known).not.toContain('ecs-specialization');

    const unknown = await (await get('<script>alert(1)</script>')).text();
    expect(unknown).toContain('This ebook');
    expect(unknown).not.toContain('<script>');
  });

  it('does not stat or read the disk, write a download_log row, or fetch anything', async () => {
    stat.mockClear();
    readFile.mockClear();
    insert.mockClear();
    safeWrite.mockClear();
    fetchSpy.mockClear();

    for (const [, slug] of slugs) {
      await get(slug);
    }

    expect(stat).not.toHaveBeenCalled();
    expect(readFile).not.toHaveBeenCalled();
    expect(insert).not.toHaveBeenCalled();
    expect(safeWrite).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('loads no external asset on the page', async () => {
    const body = await (await get('ecs-specialization')).text();
    expect(body).not.toMatch(/<script/i);
    expect(body).not.toMatch(/<link/i);
    expect(body).not.toMatch(/src=/i);
    expect(body).not.toMatch(/https?:\/\//);
  });
});
