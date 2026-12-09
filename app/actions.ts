'use server';

import { after } from 'next/server';
import { headers } from 'next/headers';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { verifyRecaptcha } from '@/lib/recaptcha';
import { verifyAgeGate } from '@/lib/age-gate';
import { deliverLeadToInbox } from '@/lib/lead-inbox';
import { leadEmail, leadName } from '@/lib/lead-fields';
import { safeWrite } from '@/lib/db-safe';
import { getDb } from '@/lib/db';
import { lead } from '@/db/schema';

// Name and email use the shared rules in lib/lead-fields.ts (the WitUS Inbox's own email rule,
// including its 255-character cap), so nothing saved here is refused by the Inbox later.
const submissionSchema = z.object({
  email: leadEmail,
  name: leadName,
  phone: z
    .string()
    .trim()
    .max(40)
    .optional()
    .transform((v) => (v && v.length > 0 ? v : undefined)),
  interest: z
    .enum(['fitness', 'nutrition', 'neuroscience', 'complete', 'business'])
    .optional()
    .transform((v) => v ?? undefined),
  industryRoles: z
    .array(z.enum(['Industry Professional', 'Naturopathic Doctor', 'Medical Doctor', 'Personal wellness / self-study']))
    .max(4)
    .default([]),
  recaptchaToken: z.string().min(1),
});

export type SubmissionInput = z.input<typeof submissionSchema>;

export type SubmissionResult =
  | { ok: true; redirectTo: string }
  | { ok: false; code: 'invalid' | 'recaptcha' | 'age-gate' | 'duplicate' | 'server-error'; message: string };

export async function submitLead(input: SubmissionInput): Promise<SubmissionResult> {
  // 1. Zod-validate
  const parsed = submissionSchema.safeParse(input);
  if (!parsed.success) {
    // Name the field when it is the email or name, so the visitor knows what to fix.
    const fieldIssue = parsed.error.issues.find((i) => i.path[0] === 'email' || i.path[0] === 'name');
    return {
      ok: false,
      code: 'invalid',
      message: fieldIssue?.message ?? 'Please fill out all required fields correctly.',
    };
  }
  const data = parsed.data;

  // 2. reCAPTCHA verify
  const captcha = await verifyRecaptcha(data.recaptchaToken);
  if (!captcha.ok) {
    const message =
      captcha.reason === 'low-score'
        ? "We couldn't verify you as human. Please try again."
        : 'Verification failed. Please refresh and try again.';
    return { ok: false, code: 'recaptcha', message };
  }

  // 3. Age-gate verify (Phase 9 makes this load-bearing)
  const gate = await verifyAgeGate();
  if (!gate.ok) {
    return {
      ok: false,
      code: 'age-gate',
      message: 'Please confirm you are 21 or older before submitting.',
    };
  }

  // 4. Capture request context for the lead row + downstream logging
  const headerStore = await headers();
  const ip =
    headerStore.get('x-forwarded-for')?.split(',')[0]?.trim() ??
    headerStore.get('x-real-ip') ??
    null;
  const userAgent = headerStore.get('user-agent') ?? null;

  // 5. PII-safe insert
  const db = getDb();
  const inserted = await safeWrite('lead.insert', () =>
    db
      .insert(lead)
      .values({
        email: data.email,
        name: data.name,
        phone: data.phone,
        interest: data.interest,
        industryRoles: data.industryRoles.length > 0 ? data.industryRoles : null,
        ip,
        userAgent,
        recaptchaScore: captcha.score?.toFixed(2),
        ageAttested: true,
        consentLog: gate.attestedAt
          ? {
              attested_at: gate.attestedAt,
              ip,
              user_agent: userAgent,
              session_id: gate.sessionId ?? 'unknown',
            }
          : null,
      })
      .returning({ id: lead.id }),
  );

  if (!inserted.ok) {
    const message =
      inserted.code === 'duplicate'
        ? "This email is already on the list. We'll be in touch."
        : 'Something went wrong on our end. Please try again in a minute.';
    return { ok: false, code: inserted.code === 'duplicate' ? 'duplicate' : 'server-error', message };
  }

  // Used to stamp sent_to_inbox_at once the Inbox has the lead. The ebook download is
  // public-and-decoupled (no per-lead URL minted).
  const leadId = inserted.data[0]!.id;

  // 6. Fire inbox webhook in the background. On delivery, stamp lead.sent_to_inbox_at so
  // unsent leads can be listed; a refusal is logged with form_type and status only.
  after(async () => {
    await deliverLeadToInbox(
      {
        form_type: 'specialization-lead',
        submitter_email: data.email,
        submitter_name: data.name,
        priority: 'high',
        payload: {
          phone: data.phone,
          interest: data.interest,
          industry_roles: data.industryRoles,
          recaptcha_score: captcha.score,
          age_attested: true,
        },
      },
      {
        markSent: () =>
          safeWrite('lead.mark-sent-to-inbox', () =>
            db.update(lead).set({ sentToInboxAt: new Date() }).where(eq(lead.id, leadId)),
          ),
      },
    );
  });

  // 7. Redirect target carries just the email for /thanks UX. Ebook download
  // is decoupled from the form (lives at /ebook/<slug>, public + age-gated).
  const redirectTo = `/thanks?email=${encodeURIComponent(data.email)}`;
  return { ok: true, redirectTo };
}
