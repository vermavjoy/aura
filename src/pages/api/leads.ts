import type { APIRoute } from 'astro';
import { getDb } from '../../lib/db';

// POST - capture a visitor's email as a lead
export const POST: APIRoute = async ({ request }) => {
  try {
    const body = await request.json();
    const { businessId, sessionId, email, name, context } = body as {
      businessId: string;
      sessionId: string;
      email: string;
      name?: string;
      context?: string;
    };

    if (!businessId || !sessionId || !email) {
      return new Response(JSON.stringify({ error: 'businessId, sessionId and email are required' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    // Basic email validation
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(email)) {
      return new Response(JSON.stringify({ error: 'Invalid email address' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const db = await getDb();

    // Upsert so re-submitting same email in the same session doesn't duplicate
    await db.collection('leads').updateOne(
      { businessId, sessionId },
      {
        $set: {
          email: email.toLowerCase().trim(),
          name: name?.trim() || null,
          context: context?.trim() || null,
          updatedAt: Date.now(),
        },
        $setOnInsert: { businessId, sessionId, createdAt: Date.now() },
      },
      { upsert: true }
    );

    // Also attach email to the conversation record
    await db.collection('conversations').updateOne(
      { sessionId, businessId },
      { $set: { email: email.toLowerCase().trim(), name: name?.trim() || null } }
    );

    return new Response(JSON.stringify({ ok: true }), {
      headers: { 'Content-Type': 'application/json' },
    });
  } catch (err: any) {
    return new Response(JSON.stringify({ error: err.message }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }
};

// GET - list leads (admin use) — no businessId required for admin view
export const GET: APIRoute = async ({ url }) => {
  try {
    const businessId = url.searchParams.get('businessId');
    const db = await getDb();

    const filter: Record<string, string> = {};
    if (businessId) filter.businessId = businessId;

    const leads = await db
      .collection('leads')
      .find(filter)
      .sort({ createdAt: -1 })
      .toArray();

    return new Response(JSON.stringify(leads), {
      headers: { 'Content-Type': 'application/json' },
    });
  } catch (err: any) {
    return new Response(JSON.stringify({ error: err.message }), { status: 500 });
  }
};
