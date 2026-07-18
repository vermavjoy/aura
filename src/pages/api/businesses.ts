import type { APIRoute } from 'astro';
import { getDb } from '../../lib/db';

function generateUUID(): string {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function(c) {
    const r = Math.random() * 16 | 0, v = c === 'x' ? r : (r & 0x3 | 0x8);
    return v.toString(16);
  });
}

// GET - list all businesses or get one by businessId
export const GET: APIRoute = async ({ url }) => {
  try {
    const db = await getDb();
    const businessId = url.searchParams.get('businessId');

    if (businessId) {
      const business = await db.collection('businesses').findOne({ businessId });
      if (!business) return new Response(JSON.stringify({ error: 'Not found' }), { status: 404 });
      
      // Mask keys so they are not exposed, but the frontend knows how many exist and can display placeholder/mask
      if (business.apiKeys) {
        business.apiKeys = business.apiKeys.map((k: string) => {
          if (!k) return '';
          return k.length > 8 ? `${k.slice(0, 4)}...${k.slice(-4)}` : '••••••••';
        });
      }
      delete business.apiKey; // never expose the actual key
      
      return new Response(JSON.stringify(business), { headers: { 'Content-Type': 'application/json' } });
    }

    const businesses = await db
      .collection('businesses')
      .find({})
      .sort({ createdAt: -1 })
      .toArray();

    // Mask keys for list too
    businesses.forEach((b: any) => {
      if (b.apiKeys) {
        b.apiKeys = b.apiKeys.map((k: string) => {
          if (!k) return '';
          return k.length > 8 ? `${k.slice(0, 4)}...${k.slice(-4)}` : '••••••••';
        });
      }
      delete b.apiKey;
    });

    return new Response(JSON.stringify(businesses), {
      headers: { 'Content-Type': 'application/json' },
    });
  } catch (err: any) {
    return new Response(JSON.stringify({ error: err.message }), { status: 500 });
  }
};

// POST - create a new business (single-tenant: enforce only one business)
export const POST: APIRoute = async ({ request }) => {
  try {
    const body = await request.json();
    const {
      name,
      description,
      products,
      tone,
      offers,
      objections,
      greeting,
      contact,
      apiKey,
      apiKeys,  // array of up to 7 keys
      provider,
      botName,
      avatarEmoji,
      avatarColor,
      avatarType,
      widgetPosition,
      websiteUrl,
      calendlyUrl,
      clientEmail,
      clientPhone,
      ownerPhone,
      ownerEmail,
    } = body;

    if (!name) {
      return new Response(JSON.stringify({ error: 'Business name is required' }), { status: 400 });
    }

    // Require at least one API key
    const keysArray: string[] = [];
    if (Array.isArray(apiKeys)) {
      keysArray.push(...apiKeys.filter((k: string) => k?.trim()));
    }
    if (apiKey?.trim() && !keysArray.includes(apiKey.trim())) {
      keysArray.push(apiKey.trim());
    }

    const db = await getDb();

    // Single-tenant: only allow one business
    const existing = await db.collection('businesses').find({}).toArray();
    if (existing.length > 0) {
      return new Response(JSON.stringify({ error: 'A business is already configured. Use PUT to update it.' }), { status: 409 });
    }

    const businessId = generateUUID();

    const doc = {
      businessId,
      name: name.trim(),
      description: description?.trim() || '',
      products: products?.trim() || '',
      tone: tone || 'friendly',
      offers: offers?.trim() || '',
      objections: objections?.trim() || '',
      greeting: greeting?.trim() || `Hi! How can I help you today?`,
      contact: contact?.trim() || '',
      apiKeys: keysArray,         // Store all keys
      apiKey: keysArray[0] || '',       // Legacy compat: primary key
      provider: provider || 'groq',
      botName: botName?.trim() || 'Aura',
      avatarEmoji: avatarEmoji?.trim() || '🤖',
      avatarColor: avatarColor?.trim() || '#fa520f',
      avatarType: avatarType?.trim() || 'bot',
      widgetPosition: widgetPosition?.trim() || 'bottom-right',
      websiteUrl: websiteUrl?.trim() || '',
      calendlyUrl: calendlyUrl?.trim() || '',
      clientEmail: clientEmail?.trim() || '',
      clientPhone: clientPhone?.trim() || '',
      ownerPhone: ownerPhone?.trim() || '',
      ownerEmail: ownerEmail?.trim() || '',
      trainingData: '',
      trainingDataFetchedAt: null,
      apiKeyIndex: 0,  // tracks which key is currently active
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };

    await db.collection('businesses').insertOne(doc);

    return new Response(JSON.stringify({ ok: true, businessId }), {
      status: 201,
      headers: { 'Content-Type': 'application/json' },
    });
  } catch (err: any) {
    return new Response(JSON.stringify({ error: err.message }), { status: 500 });
  }
};

// PUT - update the existing business
export const PUT: APIRoute = async ({ request }) => {
  try {
    const body = await request.json();
    const { businessId, apiKey, apiKeys: rawApiKeys, ...fields } = body;

    if (!businessId) {
      return new Response(JSON.stringify({ error: 'businessId required' }), { status: 400 });
    }

    const db = await getDb();

    // Get existing business doc to preserve keys that are masked
    const existingDoc = await db.collection('businesses').findOne({ businessId });
    if (!existingDoc) {
      return new Response(JSON.stringify({ error: 'Business not found' }), { status: 404 });
    }
    const existingKeys = existingDoc.apiKeys || [];

    // Build final keys array
    const keysArray: string[] = [];
    if (Array.isArray(rawApiKeys)) {
      rawApiKeys.forEach((k: string, idx: number) => {
        if (!k) return;
        const trimmed = k.trim();
        if (!trimmed) return;
        
        // If it's a masked key, restore the original key from existingKeys
        if (trimmed.includes('...') || trimmed === '••••••••') {
          if (existingKeys[idx]) {
            keysArray.push(existingKeys[idx]);
          }
        } else {
          keysArray.push(trimmed);
        }
      });
    }

    if (apiKey?.trim()) {
      const trimmed = apiKey.trim();
      if (!trimmed.includes('...') && trimmed !== '••••••••' && !keysArray.includes(trimmed)) {
        keysArray.push(trimmed);
      }
    }

    // Remove protected fields
    const { _id, createdAt, trainingData, trainingDataFetchedAt, apiKeyIndex, ...safeFields } = fields;

    const updateSet: Record<string, any> = {
      ...safeFields,
      updatedAt: Date.now(),
    };

    // Only update keys if new ones were provided
    if (keysArray.length > 0) {
      updateSet.apiKeys = keysArray;
      updateSet.apiKey = keysArray[0];
      updateSet.apiKeyIndex = 0; // reset rotation on key update
    }

    await db.collection('businesses').updateOne(
      { businessId },
      { $set: updateSet }
    );

    return new Response(JSON.stringify({ ok: true }), {
      headers: { 'Content-Type': 'application/json' },
    });
  } catch (err: any) {
    return new Response(JSON.stringify({ error: err.message }), { status: 500 });
  }
};

// DELETE - remove a business
export const DELETE: APIRoute = async ({ request }) => {
  try {
    const body = await request.json();
    const { businessId } = body;

    if (!businessId) {
      return new Response(JSON.stringify({ error: 'businessId required' }), { status: 400 });
    }

    const db = await getDb();
    await db.collection('businesses').deleteOne({ businessId });

    return new Response(JSON.stringify({ ok: true }), {
      headers: { 'Content-Type': 'application/json' },
    });
  } catch (err: any) {
    return new Response(JSON.stringify({ error: err.message }), { status: 500 });
  }
};
