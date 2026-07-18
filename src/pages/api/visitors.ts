import type { APIRoute } from 'astro';
import { getDb } from '../../lib/db';
import { isAuthenticated } from './auth';

// GET - list visitors (admin only)
export const GET: APIRoute = async ({ request, url }) => {
  if (!isAuthenticated(request)) {
    return new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401 });
  }

  try {
    const businessId = url.searchParams.get('businessId');
    const db = await getDb();

    const filter: Record<string, string> = {};
    if (businessId) filter.businessId = businessId;

    const visitors = await db
      .collection('visitors')
      .find(filter)
      .sort({ firstSeenAt: -1 })
      .limit(500)
      .toArray();

    return new Response(JSON.stringify(visitors), {
      headers: { 'Content-Type': 'application/json' },
    });
  } catch (err: any) {
    return new Response(JSON.stringify({ error: err.message }), { status: 500 });
  }
};

// POST - track a new visitor session (called from client on page load)
export const POST: APIRoute = async ({ request }) => {
  try {
    const body = await request.json() as {
      businessId: string;
      sessionId: string;
      referrer?: string;
      page?: string;
    };

    const { businessId, sessionId, referrer, page } = body;
    if (!businessId || !sessionId) {
      return new Response(JSON.stringify({ error: 'businessId and sessionId required' }), { status: 400 });
    }

    const ip =
      request.headers.get('cf-connecting-ip') ||
      request.headers.get('x-forwarded-for')?.split(',')[0].trim() ||
      'unknown';

    const userAgent = request.headers.get('user-agent') || '';
    const now = Date.now();
    const db = await getDb();

    await db.collection('visitors').updateOne(
      { sessionId, businessId },
      {
        $set: {
          ip,
          userAgent,
          referrer: referrer || '',
          page: page || '',
          updatedAt: now,
        },
        $setOnInsert: {
          sessionId,
          businessId,
          firstSeenAt: now,
        },
      },
      { upsert: true }
    );

    return new Response(JSON.stringify({ ok: true }), {
      headers: { 'Content-Type': 'application/json' },
    });
  } catch (err: any) {
    return new Response(JSON.stringify({ error: err.message }), { status: 500 });
  }
};
