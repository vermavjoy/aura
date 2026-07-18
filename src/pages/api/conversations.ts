import type { APIRoute } from 'astro';
import { getDb } from '../../lib/db';
import { isAuthenticated } from './auth';

// GET - list conversations for a business, or get a single one
export const GET: APIRoute = async ({ request, url }) => {
  if (!isAuthenticated(request)) {
    return new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401 });
  }

  try {
    const db = await getDb();
    const businessId = url.searchParams.get('businessId');
    const sessionId  = url.searchParams.get('sessionId');
    const dedup      = url.searchParams.get('dedup') === 'true';

    // Single conversation detail
    if (sessionId) {
      const conv = await db.collection('conversations').findOne({ sessionId });
      if (!conv) return new Response(JSON.stringify({ error: 'Not found' }), { status: 404 });
      return new Response(JSON.stringify(conv), {
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const filter: Record<string, any> = {};
    if (businessId) filter.businessId = businessId;

    const convos = await db
      .collection('conversations')
      .find(filter)
      .sort({ updatedAt: -1 })
      .limit(200)
      .toArray();

    if (!dedup) {
      return new Response(JSON.stringify(convos), {
        headers: { 'Content-Type': 'application/json' },
      });
    }

    // ── Dedup: group by email, keep the one with the most messages ──────────
    const byEmail: Record<string, any[]> = {};
    const noEmail: any[] = [];

    convos.forEach((c) => {
      if (c.email) {
        const key = `${c.businessId}::${String(c.email).toLowerCase()}`;
        if (!byEmail[key]) byEmail[key] = [];
        byEmail[key].push(c);
      } else {
        noEmail.push(c);
      }
    });

    const duplicateSessions: string[] = [];

    Object.values(byEmail).forEach((group) => {
      if (group.length <= 1) return;
      // Sort by message count desc — keep the richest conversation
      group.sort((a, b) => (b.messages?.length ?? 0) - (a.messages?.length ?? 0));
      // Everything except the first is a duplicate
      group.slice(1).forEach((c) => duplicateSessions.push(c.sessionId));
    });

    return new Response(
      JSON.stringify({ conversations: convos, duplicateSessions }),
      { headers: { 'Content-Type': 'application/json' } }
    );
  } catch (err: any) {
    return new Response(JSON.stringify({ error: err.message }), { status: 500 });
  }
};

// DELETE - delete one or multiple conversations (including dedup batch)
export const DELETE: APIRoute = async ({ request }) => {
  if (!isAuthenticated(request)) {
    return new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401 });
  }

  try {
    const body = await request.json();
    const db   = await getDb();

    // Clear all data (conversations, leads, visitors) for a business
    if (body.all) {
      const filter: Record<string, any> = {};
      if (body.businessId) filter.businessId = body.businessId;

      const delConvs = await db.collection('conversations').deleteMany(filter);
      const delLeads = await db.collection('leads').deleteMany(filter);
      const delVisitors = await db.collection('visitors').deleteMany(filter);

      return new Response(JSON.stringify({
        ok: true,
        conversationsDeleted: delConvs.deletedCount,
        leadsDeleted: delLeads.deletedCount,
        visitorsDeleted: delVisitors.deletedCount
      }), {
        headers: { 'Content-Type': 'application/json' },
      });
    }

    // Batch delete (dedup)
    if (Array.isArray(body.sessionIds)) {
      const { deletedCount } = await db
        .collection('conversations')
        .deleteMany({ sessionId: { $in: body.sessionIds } });
      return new Response(JSON.stringify({ ok: true, deletedCount }), {
        headers: { 'Content-Type': 'application/json' },
      });
    }

    // Single delete
    const { sessionId } = body;
    if (!sessionId) {
      return new Response(JSON.stringify({ error: 'sessionId or sessionIds required' }), {
        status: 400,
      });
    }
    await db.collection('conversations').deleteOne({ sessionId });
    return new Response(JSON.stringify({ ok: true }), {
      headers: { 'Content-Type': 'application/json' },
    });
  } catch (err: any) {
    return new Response(JSON.stringify({ error: err.message }), { status: 500 });
  }
};
