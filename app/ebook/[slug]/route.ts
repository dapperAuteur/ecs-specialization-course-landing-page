import { type NextRequest } from 'next/server';

/**
 * The preview ebook is not available yet (BAM's decision, 2026-12-15, with the FDAC ebooks review
 * in that repo's plans/22-ebooks-rubric-review.md, gitignored): no `ecs-specialization.pdf` has
 * been written, and when it is, it is published only once it passes the course's review standard
 * (every claim traced to the source it cites). Until then every slug answers 404 with this plain
 * HTML page. No PDF is streamed and no download is logged, because none happens.
 *
 * The age-gate proxy still runs before this handler (proxy.ts), so the page is only reachable by
 * 21+-attested visitors, like every other page outside the bypass list.
 *
 * The delivery code this replaced (stat and stream app/ebooks/<slug>.pdf, then log the download
 * to download_log with the age-gate session id) is in git history at commit 5c99ba9 and comes
 * back with the PDF. app/ebooks/README.md still documents where the file goes.
 */

// Route files may only export handlers, so the sentence the tests look for lives here unexported.
const NOT_YET_SENTENCE =
  "is not available yet. It is published once it passes the course's review standard: every claim traced to the source it cites.";

const EBOOK_TITLES: Readonly<Record<string, string>> = {
  'ecs-specialization': 'The ECS Specialization preview ebook',
};

// Only these titles are written into the page, never the slug itself.
function notYetPage(title: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>Preview ebook not available yet | ECS Specialization</title>
<style>
  body { margin: 0; font-family: system-ui, sans-serif; background: #ecfdf5; color: #0f172a; }
  main { max-width: 36rem; margin: 10vh auto; padding: 2rem 1.25rem; }
  h1 { font-size: 1.5rem; line-height: 1.3; }
  p { font-size: 1rem; line-height: 1.6; }
  a { color: #047857; }
  a:focus-visible { outline: 2px solid #047857; outline-offset: 2px; }
</style>
</head>
<body>
<main id="main">
<p><strong>ECS Specialization</strong></p>
<h1>${title} ${NOT_YET_SENTENCE}</h1>
<p><a href="/">Back to the course page</a></p>
<p><a href="/#lead-form">Join the list</a> to get an email when enrollment opens.</p>
<p>Educational content. 21+. Not medical advice.</p>
</main>
</body>
</html>
`;
}

interface RouteContext {
  params: Promise<{ slug: string }>;
}

export async function GET(_req: NextRequest, ctx: RouteContext) {
  const { slug } = await ctx.params;
  const title = EBOOK_TITLES[slug] ?? 'This ebook';

  return new Response(notYetPage(title), {
    status: 404,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Robots-Tag': 'noindex, nofollow',
    },
  });
}
