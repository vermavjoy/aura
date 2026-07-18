import type { APIRoute } from 'astro';
import { getDb } from '../../lib/db';
import { buildSystemPrompt } from '../../scripts/personality';

/**
 * Try to call an AI provider with a given key.
 * Returns the reply text on success, or throws on error.
 */
async function callProvider(
  provider: string,
  apiKey: string,
  systemPrompt: string,
  messages: { role: string; content: string }[]
): Promise<string> {
  let url: string;
  let model: string;

  switch (provider) {
    case 'openai':
      url = 'https://api.openai.com/v1/chat/completions';
      model = 'gpt-4o-mini';
      break;
    case 'xai':
      url = 'https://api.x.ai/v1/chat/completions';
      model = 'grok-3-mini';
      break;
    case 'gemini':
      url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${apiKey}`;
      model = '';
      break;
    case 'groq':
    default:
      url = 'https://api.groq.com/openai/v1/chat/completions';
      model = 'llama-3.3-70b-versatile';
      break;
  }

  if (provider === 'gemini') {
    const contents = messages.map((m) => ({
      role: m.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: m.content }],
    }));
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        system_instruction: { parts: [{ text: systemPrompt }] },
        contents,
        generationConfig: { temperature: 0.75, maxOutputTokens: 450 },
      }),
    });
    const data = await res.json() as any;
    if (data.error) {
      // Quota exhausted codes
      if (data.error.code === 429 || data.error.status === 'RESOURCE_EXHAUSTED') {
        throw new Error('QUOTA_EXHAUSTED');
      }
      throw new Error(data.error.message || 'Gemini error');
    }
    return data.candidates?.[0]?.content?.parts?.[0]?.text || "I'm here to help! Could you tell me more?";
  } else {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        messages: [{ role: 'system', content: systemPrompt }, ...messages],
        temperature: 0.75,
        max_tokens: 450,
      }),
    });
    const data = await res.json() as any;
    if (data.error) {
      const errMsg = typeof data.error === 'string' ? data.error : (data.error.message || JSON.stringify(data.error));
      // Detect quota/rate limit
      if (res.status === 429 || errMsg.toLowerCase().includes('rate') || errMsg.toLowerCase().includes('quota')) {
        throw new Error('QUOTA_EXHAUSTED');
      }
      throw new Error(errMsg);
    }
    return data.choices?.[0]?.message?.content || "I'm here to help! Could you tell me more?";
  }
}

/**
 * Extract name and email from conversation messages using simple regex.
 * Returns null if not found.
 */
function extractLeadInfo(messages: { role: string; content: string }[]): { name?: string; email?: string; phone?: string } {
  const emailRegex = /\b[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}\b/;
  let email: string | undefined;
  let name: string | undefined;
  let phone: string | undefined;

  // Look through user messages for email and phone numbers
  for (const msg of messages) {
    if (msg.role === 'user') {
      const emailMatch = msg.content.match(emailRegex);
      if (emailMatch) {
        email = emailMatch[0].toLowerCase();
      }
      
      const phoneMatch = msg.content.match(/(?:\+\d{1,3}[-.\s]?)?\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4,9}/);
      if (phoneMatch) {
        const digits = phoneMatch[0].replace(/[^\d]/g, '');
        if (digits.length >= 7 && digits.length <= 15) {
          phone = phoneMatch[0].trim();
        }
      }
    }
  }

  // Look for name patterns in user messages: "I'm X", "my name is X", "call me X"
  const namePatterns = [
    /\bmy name is ([A-Z][a-z]+(?: [A-Z][a-z]+)*)/i,
    /\bi'?m ([A-Z][a-z]+(?: [A-Z][a-z]+)*)/i,
    /\bcall me ([A-Z][a-z]+(?: [A-Z][a-z]+)*)/i,
    /^([A-Z][a-z]+)(?:\s+[A-Z][a-z]+)?$/,  // just a name on its own line
  ];

  for (const msg of messages) {
    if (msg.role === 'user') {
      for (const pattern of namePatterns) {
        const match = msg.content.match(pattern);
        if (match && match[1] && match[1].length > 1 && match[1].length < 40) {
          name = match[1].trim();
          break;
        }
      }
      if (name) break;
    }
  }

  return { name, email, phone };
}

export const POST: APIRoute = async ({ request }) => {
  try {
    const body = await request.json() as {
      businessId: string;
      messages: { role: string; content: string }[];
      sessionId: string;
      visitorInfo?: { ip?: string; userAgent?: string; referrer?: string; page?: string };
    };
    const { businessId, messages, sessionId, visitorInfo } = body;

    if (!businessId || !messages || !sessionId) {
      return new Response(JSON.stringify({ error: 'Missing required fields' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    // Input validation: prevent excessively long messages
    for (const m of messages) {
      if (m.content && m.content.length > 4000) {
        m.content = m.content.slice(0, 4000);
      }
    }

    // Load business config from DB
    const db = await getDb();
    const business = await db.collection('businesses').findOne({ businessId });
    if (!business) {
      return new Response(JSON.stringify({ error: 'Business not found' }), {
        status: 404,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const systemPrompt = buildSystemPrompt(business as any);
    const provider = (business.provider as string) || 'groq';

    // Build keys array: new multi-key format takes priority, fall back to legacy
    const apiKeys: string[] = [];
    if (Array.isArray(business.apiKeys) && business.apiKeys.length > 0) {
      apiKeys.push(...business.apiKeys);
    } else if (business.apiKey) {
      apiKeys.push(business.apiKey as string);
    }

    if (apiKeys.length === 0) {
      return new Response(JSON.stringify({ error: 'No API keys configured' }), {
        status: 503,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    // Multi-key rotation: start from current active index, try all keys in order
    let currentIndex = (typeof business.apiKeyIndex === 'number') ? business.apiKeyIndex : 0;
    if (currentIndex >= apiKeys.length) currentIndex = 0;

    let reply: string | null = null;
    let usedIndex = currentIndex;
    let lastError: Error | null = null;

    for (let i = 0; i < apiKeys.length; i++) {
      const tryIndex = (currentIndex + i) % apiKeys.length;
      const key = apiKeys[tryIndex];
      if (!key?.trim()) continue;

      try {
        reply = await callProvider(provider, key, systemPrompt, messages);
        usedIndex = tryIndex;
        break; // success
      } catch (err: any) {
        lastError = err;
        if (err.message === 'QUOTA_EXHAUSTED') {
          // Rotate to next key
          continue;
        }
        // Non-quota error — don't rotate, just fail
        throw err;
      }
    }

    if (reply === null) {
      const errMsg = lastError?.message === 'QUOTA_EXHAUSTED'
        ? 'All API keys are currently rate-limited. Please try again shortly.'
        : (lastError?.message || 'AI service unavailable');
      return new Response(JSON.stringify({ error: errMsg }), {
        status: 503,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    // Update active key index in DB (non-blocking)
    if (usedIndex !== currentIndex || usedIndex !== business.apiKeyIndex) {
      db.collection('businesses').updateOne(
        { businessId },
        { $set: { apiKeyIndex: usedIndex } }
      ).catch(() => {});
    }

    // Save conversation to DB
    const now = Date.now();
    await db.collection('conversations').updateOne(
      { sessionId, businessId },
      {
        $push: {
          messages: {
            $each: [
              ...messages.slice(-1).map((m) => ({ ...m, time: now })),
              { role: 'assistant', content: reply, time: now },
            ],
          },
        } as any,
        $set: { updatedAt: now },
        $setOnInsert: { createdAt: now, sessionId, businessId },
      },
      { upsert: true }
    );

    // Track visitor on first message (message count === 1 means this is the first user message)
    const userMessages = messages.filter(m => m.role === 'user');
    if (userMessages.length === 1 && visitorInfo) {
      const ip =
        visitorInfo.ip ||
        request.headers.get('cf-connecting-ip') ||
        request.headers.get('x-forwarded-for')?.split(',')[0].trim() ||
        'unknown';

      await db.collection('visitors').updateOne(
        { sessionId, businessId },
        {
          $set: {
            ip,
            userAgent: visitorInfo.userAgent || request.headers.get('user-agent') || '',
            referrer: visitorInfo.referrer || '',
            page: visitorInfo.page || '',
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
    }

    // Auto-extract lead info from conversation if not yet captured
    const leadInfo = extractLeadInfo(messages);
    if (leadInfo.email || leadInfo.phone) {
      // Check if lead already saved for this session
      const existingLead = await db.collection('leads').findOne({ sessionId, businessId });
      if (!existingLead) {
        const ctx = messages[messages.length - 1]?.content?.slice(0, 200) || '';
        await db.collection('leads').insertOne({
          businessId,
          sessionId,
          email: leadInfo.email || null,
          phone: leadInfo.phone || null,
          name: leadInfo.name || null,
          context: ctx,
          source: 'auto-extracted',
          createdAt: now,
          updatedAt: now,
        });
        // Also update conversation with email and phone
        await db.collection('conversations').updateOne(
          { sessionId, businessId },
          { $set: { email: leadInfo.email || null, phone: leadInfo.phone || null, name: leadInfo.name || null } }
        );
      } else {
        // Update existing lead details if new info is captured
        const updateFields: any = { updatedAt: now };
        if (leadInfo.email) updateFields.email = leadInfo.email;
        if (leadInfo.phone) updateFields.phone = leadInfo.phone;
        if (leadInfo.name) updateFields.name = leadInfo.name;

        await db.collection('leads').updateOne(
          { sessionId, businessId },
          { $set: updateFields }
        );
        // Also update conversation
        await db.collection('conversations').updateOne(
          { sessionId, businessId },
          { 
            $set: { 
              ...(leadInfo.email && { email: leadInfo.email }), 
              ...(leadInfo.phone && { phone: leadInfo.phone }), 
              ...(leadInfo.name && { name: leadInfo.name }) 
            } 
          }
        );
      }
    }

    return new Response(JSON.stringify({ reply }), {
      headers: { 'Content-Type': 'application/json' },
    });
  } catch (err: any) {
    return new Response(JSON.stringify({ error: err.message || 'Server error' }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }
};
