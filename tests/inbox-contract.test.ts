import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { toInboxContract, type InboxSubmission } from '@/lib/inbox-contract';
import { leadEmail, leadName, LEAD_EMAIL_TOO_LONG } from '@/lib/lead-fields';
import { deliverLeadToInbox } from '@/lib/lead-inbox';
import type { IngestPayload, IngestResult } from '@/lib/inbox';

/**
 * The WitUS Inbox refuses a whole submission (400) when one top-level field breaks its ingest
 * schema. These tests pin the three guards added on 2026-12-09:
 *   1. the form's email rule is the Inbox's (with its 255 cap), so the visitor is told at the form;
 *   2. `toInboxContract` leaves out a blank name or a refusable email instead of sending it;
 *   3. a refusal is logged with form_type and status only, and the lead row is not marked sent.
 */

// The Inbox's schema, copied from witus-inbox app/api/ingest/route.ts (origin/main 2026-12-09).
const InboxIngest = z.object({
  form_type: z.string().min(1).max(120),
  submitter_email: z.string().email().max(255).optional(),
  submitter_name: z.string().min(1).max(255).optional(),
  priority: z.enum(['normal', 'high']).default('normal'),
  payload: z.record(z.string(), z.unknown()),
});

// The email rule before 2026-12-09 (app/actions.ts and components/LeadForm.tsx): no cap.
const oldLeadEmail = z.string().trim().toLowerCase().email();

const LONG_EMAIL = `${'a'.repeat(250)}@example.com`; // 262 characters

function lead(overrides: Partial<IngestPayload> = {}): IngestPayload {
  return {
    form_type: 'specialization-lead',
    submitter_email: 'sam@example.com',
    submitter_name: 'Sam Rivera',
    priority: 'high',
    payload: { interest: 'fitness' },
    ...overrides,
  };
}

describe('lead email rule matches the Inbox', () => {
  it('rejects an address over 255 characters that the old rule accepted', () => {
    expect(oldLeadEmail.safeParse(LONG_EMAIL).success).toBe(true);
    expect(InboxIngest.safeParse({ ...lead(), submitter_email: LONG_EMAIL }).success).toBe(false);

    const result = leadEmail.safeParse(LONG_EMAIL);
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.message).toBe(LEAD_EMAIL_TOO_LONG);
  });

  it('still accepts a normal address, trimmed and lowercased', () => {
    expect(leadEmail.parse('  Sam@Example.COM ')).toBe('sam@example.com');
  });

  it('trims the name before the required check', () => {
    expect(leadName.safeParse('   ').success).toBe(false);
    expect(leadName.parse('  Sam  ')).toBe('Sam');
  });
});

describe('toInboxContract', () => {
  it('omits a blank or whitespace-only name instead of sending it', () => {
    for (const blank of ['', '   ', '\t\n']) {
      const shaped = toInboxContract(lead({ submitter_name: blank }));
      expect('submitter_name' in shaped).toBe(false);
      expect(InboxIngest.safeParse(shaped).success).toBe(true);
    }
    // Before the fix the empty name went out as-is and the Inbox refused the whole lead.
    expect(InboxIngest.safeParse(lead({ submitter_name: '' })).success).toBe(false);
  });

  it('trims and caps the name at 255 characters', () => {
    const shaped = toInboxContract(lead({ submitter_name: `  ${'n'.repeat(300)}  ` }));
    expect(shaped.submitter_name).toHaveLength(255);
    expect(InboxIngest.safeParse(shaped).success).toBe(true);
  });

  it('omits an email the Inbox would refuse', () => {
    for (const bad of [LONG_EMAIL, 'sam@example.c', 'first&last@example.com', '   ']) {
      const shaped = toInboxContract(lead({ submitter_email: bad }));
      expect('submitter_email' in shaped).toBe(false);
      expect(InboxIngest.safeParse(shaped).success).toBe(true);
    }
  });

  it('keeps good fields and the payload untouched', () => {
    const shaped = toInboxContract(lead({ submitter_email: ' sam@example.com ' }));
    expect(shaped).toEqual({ ...lead(), submitter_email: 'sam@example.com' });
  });

  it('allows only the Inbox priorities in the type', () => {
    // @ts-expect-error 'low' is not an Inbox priority (the old type allowed it; the Inbox refuses it).
    const bad: InboxSubmission = { ...lead(), priority: 'low' };
    expect(InboxIngest.safeParse(bad).success).toBe(false);
  });
});

describe('postToInbox shapes the body it signs', () => {
  const ENV = {
    STORAGE_DATABASE_URL: 'postgres://placeholder@localhost/db',
    STORAGE_DATABASE_URL_UNPOOLED: 'postgres://placeholder@localhost/db',
    NEXT_PUBLIC_RECAPTCHA_SITE_KEY: 'placeholder',
    RECAPTCHA_SECRET_KEY: 'placeholder',
    INBOX_INGEST_URL: 'https://inbox.example.test/api/ingest',
    INBOX_INGEST_SECRET: 'x'.repeat(32),
    INBOX_SOURCE_SLUG: 'betterbud-ecs',
    AGE_GATE_COOKIE_SECRET: 'y'.repeat(32),
  };

  beforeEach(() => {
    vi.resetModules();
    for (const [k, v] of Object.entries(ENV)) vi.stubEnv(k, v);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('sends no submitter_name for a blank name, and reports a 400 with its status', async () => {
    const fetchMock = vi.fn(async () => new Response('{"ok":false}', { status: 400 }));
    vi.stubGlobal('fetch', fetchMock);
    const { postToInbox } = await import('@/lib/inbox');

    const result = await postToInbox(lead({ submitter_name: '   ' }));

    const init = (fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1];
    const sent = JSON.parse(String(init.body));
    expect('submitter_name' in sent).toBe(false);
    expect(InboxIngest.safeParse(sent).success).toBe(true);
    expect(result).toMatchObject({ ok: false, status: 400 });
  });
});

describe('deliverLeadToInbox', () => {
  afterEach(() => vi.restoreAllMocks());

  it('logs a refusal with form_type and status only, and does not mark the lead sent', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const markSent = vi.fn(async () => {});
    const post = vi.fn(async (): Promise<IngestResult> => ({ ok: false, status: 400, detail: 'inbox returned 400' }));

    await deliverLeadToInbox(lead(), { markSent, post });

    expect(markSent).not.toHaveBeenCalled();
    expect(errorSpy).toHaveBeenCalledTimes(1);
    const logged = JSON.stringify(errorSpy.mock.calls[0]);
    expect(logged).toContain('specialization-lead');
    expect(logged).toContain('400');
    expect(logged).not.toContain('sam@example.com');
    expect(logged).not.toContain('Sam Rivera');
  });

  it('marks the lead sent only on a real delivery', async () => {
    const markSent = vi.fn(async () => {});
    await deliverLeadToInbox(lead(), { markSent, post: async () => ({ ok: true, status: 200 }) });
    expect(markSent).toHaveBeenCalledTimes(1);

    const devMark = vi.fn(async () => {});
    await deliverLeadToInbox(lead(), { markSent: devMark, post: async () => ({ ok: true, detail: 'dev-log' }) });
    expect(devMark).not.toHaveBeenCalled();
  });
});
