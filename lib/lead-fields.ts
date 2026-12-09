import { z } from 'zod';
import { INBOX_EMAIL_MAX } from './inbox-contract';

/**
 * Name and email rules for the lead form, shared by the browser form (components/LeadForm.tsx)
 * and the server action (app/actions.ts) so the two can never disagree.
 *
 * The email rule is the WitUS Inbox's own (`z.string().email().max(255)`, see
 * lib/inbox-contract.ts), so the form refuses, with a message the visitor can act on, any
 * address the Inbox would refuse later. Before 2026-12-09 there was no 255 cap, so a longer
 * address was saved here and then lost at the Inbox with a 400.
 */

export const LEAD_EMAIL_INVALID = 'Enter a valid email address.';
export const LEAD_EMAIL_TOO_LONG = `Email must be ${INBOX_EMAIL_MAX} characters or fewer.`;
export const LEAD_NAME_REQUIRED = 'Name is required.';
export const LEAD_NAME_MAX = 120;
export const LEAD_NAME_TOO_LONG = `Name must be ${LEAD_NAME_MAX} characters or fewer.`;

export const leadEmail = z
  .string()
  .trim()
  .toLowerCase()
  .email(LEAD_EMAIL_INVALID)
  .max(INBOX_EMAIL_MAX, LEAD_EMAIL_TOO_LONG);

export const leadName = z.string().trim().min(1, LEAD_NAME_REQUIRED).max(LEAD_NAME_MAX, LEAD_NAME_TOO_LONG);
