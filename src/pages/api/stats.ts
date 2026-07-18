import type { APIRoute } from 'astro';
import { getDb } from '../../lib/db';
import { isAuthenticated } from './auth';

export const GET: APIRoute = async ({ request }) => {
  if (!isAuthenticated(request)) {
    return new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401 });
  }

  try {
    const db = await getDb();

    // Total conversations
    const totalChats = await db.collection('conversations').countDocuments();

    // Total leads
    const totalLeads = await db.collection('leads').countDocuments();

    // Active sessions — conversations updated in the last 15 minutes
    const fifteenMinAgo = Date.now() - 15 * 60 * 1000;
    const activeSessions = await db
      .collection('conversations')
      .countDocuments({ updatedAt: { $gte: fifteenMinAgo } });

    // Total businesses
    const totalBusinesses = await db.collection('businesses').countDocuments();

    // Total unique visitors
    const totalVisitors = await db.collection('visitors').countDocuments();

    // Visitors today
    const todayStart = new Date(); todayStart.setHours(0,0,0,0);
    const visitorsToday = await db.collection('visitors').countDocuments({ firstSeenAt: { $gte: todayStart.getTime() } });

    // Per-business breakdown
    const businesses = await db
      .collection('businesses')
      .find({}, { projection: { businessId: 1, name: 1 } })
      .toArray();

    const perBusiness = await Promise.all(
      businesses.map(async (b) => {
        const chats = await db
          .collection('conversations')
          .countDocuments({ businessId: b.businessId });
        const leads = await db
          .collection('leads')
          .countDocuments({ businessId: b.businessId });
        const active = await db
          .collection('conversations')
          .countDocuments({ businessId: b.businessId, updatedAt: { $gte: fifteenMinAgo } });
        return {
          businessId: b.businessId,
          name: b.name,
          chats,
          leads,
          active,
        };
      })
    );

    // Chats per day — last 7 days
    const sevenDaysAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;
    const recentConvos = await db
      .collection('conversations')
      .find({ createdAt: { $gte: sevenDaysAgo } }, { projection: { createdAt: 1 } })
      .toArray();

    const byDay: Record<string, number> = {};
    recentConvos.forEach((c) => {
      const day = new Date(Number(c.createdAt)).toISOString().slice(0, 10);
      byDay[day] = (byDay[day] || 0) + 1;
    });

    return new Response(
      JSON.stringify({
        totalChats,
        totalLeads,
        activeSessions,
        totalBusinesses,
        totalVisitors,
        visitorsToday,
        perBusiness,
        chatsByDay: byDay,
      }),
      { headers: { 'Content-Type': 'application/json' } }
    );
  } catch (err: any) {
    return new Response(JSON.stringify({ error: err.message }), { status: 500 });
  }
};
