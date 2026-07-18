import type { APIRoute } from 'astro';
import { getDb } from '../../lib/db';
import { isAuthenticated } from './auth';

const MAX_CRAWL_SIZE = 50000; // chars

/**
 * Simple recursive text crawler.
 * Fetches a URL, extracts meaningful text content, follows same-origin links up to depth 1.
 */
async function crawlUrl(url: string): Promise<string> {
  const origin = new URL(url).origin;
  const visited = new Set<string>();
  const texts: string[] = [];

  async function fetchPage(pageUrl: string, depth: number): Promise<void> {
    if (visited.has(pageUrl) || visited.size > 10) return;
    visited.add(pageUrl);

    try {
      const res = await fetch(pageUrl, {
        headers: {
          'User-Agent': 'Aura-AI-Bot/1.0 (training data crawler)',
          Accept: 'text/html',
        },
        signal: AbortSignal.timeout(8000),
      });

      if (!res.ok) return;
      const contentType = res.headers.get('content-type') || '';
      if (!contentType.includes('html')) return;

      const html = await res.text();

      // Extract text: remove scripts, styles, comments
      const cleanHtml = html
        .replace(/<script[\s\S]*?<\/script>/gi, '')
        .replace(/<style[\s\S]*?<\/style>/gi, '')
        .replace(/<!--[\s\S]*?-->/g, '')
        .replace(/<[^>]+>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();

      // Remove HTML entities
      const decoded = cleanHtml
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/&nbsp;/g, ' ');

      // Deduplicate sentences
      const pageText = decoded.slice(0, 8000);
      if (pageText.length > 100) {
        texts.push(`[Page: ${pageUrl}]\n${pageText}`);
      }

      // Follow same-origin links at depth 0
      if (depth < 1) {
        const linkRegex = /href=["']([^"']+)["']/gi;
        let match: RegExpExecArray | null;
        const links: string[] = [];
        while ((match = linkRegex.exec(html)) !== null) {
          try {
            const href = match[1];
            if (href.startsWith('#') || href.startsWith('javascript:') || href.startsWith('mailto:')) continue;
            const abs = new URL(href, pageUrl).href;
            if (abs.startsWith(origin) && !visited.has(abs)) {
              links.push(abs);
            }
          } catch { /* ignore invalid URLs */ }
        }
        // Limit to first 8 links
        for (const link of links.slice(0, 8)) {
          await fetchPage(link, depth + 1);
        }
      }
    } catch { /* ignore fetch errors */ }
  }

  await fetchPage(url, 0);
  return texts.join('\n\n').slice(0, MAX_CRAWL_SIZE);
}

// POST /api/crawl — admin-only: crawl website URL and save training data
export const POST: APIRoute = async ({ request }) => {
  if (!isAuthenticated(request)) {
    return new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401 });
  }

  try {
    const { businessId, url } = await request.json() as { businessId: string; url: string };

    if (!businessId || !url) {
      return new Response(JSON.stringify({ error: 'businessId and url required' }), { status: 400 });
    }

    // Validate URL
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(url);
    } catch {
      return new Response(JSON.stringify({ error: 'Invalid URL' }), { status: 400 });
    }

    if (!['http:', 'https:'].includes(parsedUrl.protocol)) {
      return new Response(JSON.stringify({ error: 'Only http/https URLs allowed' }), { status: 400 });
    }

    // Block private/local IPs
    const hostname = parsedUrl.hostname;
    if (
      hostname === 'localhost' ||
      hostname === '127.0.0.1' ||
      hostname.startsWith('192.168.') ||
      hostname.startsWith('10.') ||
      hostname.endsWith('.local')
    ) {
      return new Response(JSON.stringify({ error: 'Private/local URLs not allowed' }), { status: 400 });
    }

    const trainingData = await crawlUrl(parsedUrl.href);

    const db = await getDb();
    await db.collection('businesses').updateOne(
      { businessId },
      {
        $set: {
          trainingData,
          trainingDataFetchedAt: Date.now(),
          websiteUrl: parsedUrl.href,
          updatedAt: Date.now(),
        },
      }
    );

    return new Response(JSON.stringify({
      ok: true,
      chars: trainingData.length,
      pages: (trainingData.match(/\[Page:/g) || []).length,
    }), {
      headers: { 'Content-Type': 'application/json' },
    });
  } catch (err: any) {
    return new Response(JSON.stringify({ error: err.message || 'Crawl failed' }), { status: 500 });
  }
};
