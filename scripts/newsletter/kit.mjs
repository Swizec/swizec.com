const KIT_API = 'https://api.kit.com/v4';

function broadcastResult(broadcast, created) {
  if (!Number.isSafeInteger(broadcast?.id) || broadcast.id <= 0) {
    throw new Error('Kit returned a broadcast without a valid ID. Check Kit before retrying.');
  }
  return {
    id: broadcast.id,
    url: `https://app.kit.com/broadcasts/${broadcast.id}`,
    created,
  };
}

// Keep a stable marker in Kit itself so retries also work from another checkout.
// Never update an existing broadcast: it might have been edited or sent in Kit.
export async function createNewsletterDraft({
  articleUrl,
  subject,
  html,
  previewText = '',
  apiKey = process.env.CONVERTKIT_APIKEY_V4,
  emailTemplateId = process.env.CONVERTKIT_EMAIL_TEMPLATE_ID,
  fetchImpl = fetch,
}) {
  if (!apiKey?.trim()) {
    throw new Error('CONVERTKIT_APIKEY_V4 is not set. Add the Kit v4 API key to .env.local and rerun pnpm article.');
  }
  if (!subject?.trim() || !html?.trim()) {
    throw new Error('A newsletter draft needs a subject and rendered HTML.');
  }
  const canonical = new URL(articleUrl);
  if (!['https:', 'http:'].includes(canonical.protocol)) {
    throw new Error('The newsletter article URL must be an absolute HTTP(S) URL.');
  }
  canonical.search = '';
  canonical.hash = '';
  canonical.pathname = `${canonical.pathname.replace(/\/+$/, '')}/`;
  const description = `swizec.com article: ${canonical.href}`;
  const templateId = emailTemplateId ? Number(emailTemplateId) : undefined;
  if (templateId !== undefined && (!Number.isSafeInteger(templateId) || templateId <= 0)) {
    throw new Error('CONVERTKIT_EMAIL_TEMPLATE_ID must be a positive integer.');
  }

  async function request(endpoint, body) {
    const method = body ? 'POST' : 'GET';
    const retryHint = method === 'POST'
      ? ' The draft may already exist; rerun pnpm article to look it up before creating another.'
      : '';
    let response;
    try {
      response = await fetchImpl(`${KIT_API}${endpoint}`, {
        method,
        headers: { 'X-Kit-Api-Key': apiKey, 'Content-Type': 'application/json' },
        ...(body ? { body: JSON.stringify(body) } : {}),
        signal: AbortSignal.timeout(30_000),
      });
    } catch {
      // Avoid logging request objects/errors that might include the API key.
      throw new Error(`Kit ${method} request failed or timed out.${retryHint}`);
    }
    if (!response.ok) {
      const hint = response.status === 401 || response.status === 403
        ? ' Check CONVERTKIT_APIKEY_V4 and its broadcast permissions.'
        : response.status === 429
          ? ' Kit rate limit reached; wait before retrying.'
          : response.status === 422
            ? ' Check the newsletter content and configured email template.'
            : retryHint;
      throw new Error(`Kit ${method} failed (HTTP ${response.status}).${hint}`);
    }
    try {
      return await response.json();
    } catch {
      throw new Error(`Kit ${method} returned invalid JSON.${retryHint}`);
    }
  }

  // Search every status, including sent/scheduled, before creating anything.
  // The description survives edits to subject/content in Kit's editor.
  let cursor;
  const cursors = new Set();
  for (;;) {
    const query = new URLSearchParams({ per_page: '1000', slim: 'true' });
    if (cursor) query.set('after', cursor);
    const page = await request(`/broadcasts?${query}`);
    if (!Array.isArray(page?.broadcasts) || typeof page.pagination?.has_next_page !== 'boolean') {
      throw new Error('Kit returned an invalid broadcast list; no draft was created.');
    }
    const existing = page.broadcasts.find((broadcast) => broadcast.description === description);
    if (existing) return broadcastResult(existing, false);
    if (!page.pagination.has_next_page) break;
    cursor = page.pagination.end_cursor;
    if (typeof cursor !== 'string' || !cursor || cursors.has(cursor)) {
      throw new Error('Kit returned invalid pagination; no draft was created.');
    }
    cursors.add(cursor);
  }

  // https://developers.kit.com/api-reference/broadcasts/create-a-broadcast
  // Explicit null send_at and public:false save a private, unscheduled draft.
  const body = {
    subject,
    content: html,
    preview_text: previewText,
    description,
    public: false,
    published_at: null,
    send_at: null,
    ...(templateId === undefined ? {} : { email_template_id: templateId }),
  };
  const result = await request('/broadcasts', body);
  return broadcastResult(result?.broadcast, true);
}
