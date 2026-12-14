import { postToInbox, type IngestPayload, type IngestResult } from './inbox';

/**
 * Send one saved lead to the WitUS Inbox and keep the lead row honest about it.
 *
 * - Delivered (a real HTTP 2xx from the Inbox): `markSent()` stamps `lead.sent_to_inbox_at`, so
 *   every lead the Inbox never got can be listed with
 *   `SELECT id, received_at FROM lead WHERE sent_to_inbox_at IS NULL`.
 * - Refused or failed: logged with form_type and HTTP status only (never the email or name),
 *   and the row stays unmarked. A 4xx is permanent (the same body gets the same answer), so
 *   nothing retries it.
 * - The dev-log fallback (Inbox env unset in development) is not a delivery, so it does not mark.
 *
 * Runs inside `after()` in app/actions.ts. Never throws: postToInbox catches network errors and
 * the caller's `markSent` goes through safeWrite.
 */
export async function deliverLeadToInbox(
  submission: IngestPayload,
  deps: { markSent: () => Promise<unknown>; post?: (s: IngestPayload) => Promise<IngestResult> },
): Promise<IngestResult> {
  const post = deps.post ?? postToInbox;
  const result = await post(submission);

  if (result.ok && typeof result.status === 'number') {
    await deps.markSent();
    return result;
  }
  if (!result.ok) {
    console.error('[lead.submit] inbox send failed', {
      form_type: submission.form_type,
      http_status: result.status ?? null,
      // Only for failures with no HTTP answer (env missing, network error): a fixed string or
      // the fetch error's message. It never carries the request body.
      ...(result.status === undefined ? { detail: result.detail } : {}),
    });
  }
  return result;
}
