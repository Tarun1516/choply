// Transactional email (FR-7.3). Resend is used over plain HTTP so the same
// code runs on Workers and Node without an SDK. Missing configuration is a
// soft failure: the invite/inbox row already exists, and the caller reports
// emailSent:false rather than failing the request.
import type { Env } from '../env';

export interface EmailMessage {
  to: string;
  subject: string;
  html: string;
  text?: string;
}

export interface EmailResult {
  sent: boolean;
  reason?: string;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export async function sendEmail(env: Env, message: EmailMessage): Promise<EmailResult> {
  const apiKey = env.RESEND_API_KEY ?? process.env.RESEND_API_KEY;
  if (!apiKey) return { sent: false, reason: 'EMAIL_NOT_CONFIGURED' };
  const from = env.EMAIL_FROM ?? process.env.EMAIL_FROM ?? 'Choply <no-reply@example.invalid>';
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from,
        to: [message.to],
        subject: message.subject,
        html: message.html,
        ...(message.text ? { text: message.text } : {}),
      }),
    });
    if (!res.ok) return { sent: false, reason: `EMAIL_PROVIDER_${res.status}` };
    return { sent: true };
  } catch {
    return { sent: false, reason: 'EMAIL_PROVIDER_UNREACHABLE' };
  }
}

/** Workspace invite email (FR-7.3). The link points at the web app; the mobile
 *  deep link is /invite/[id] and resolves the same invite row. */
export function workspaceInviteEmail(input: {
  to: string;
  workspaceName: string;
  inviterName: string;
  role: string;
  inviteId: string;
  appBaseUrl: string;
}): EmailMessage {
  const link = `${input.appBaseUrl.replace(/\/$/, '')}/invite/${input.inviteId}`;
  const safe = {
    workspace: escapeHtml(input.workspaceName),
    inviter: escapeHtml(input.inviterName),
    role: escapeHtml(input.role),
    link: escapeHtml(link),
  };
  return {
    to: input.to,
    subject: `${input.inviterName} invited you to ${input.workspaceName} on Choply`,
    text: `${input.inviterName} invited you to join ${input.workspaceName} as ${input.role}. Open ${link} to accept.`,
    html: `<p><strong>${safe.inviter}</strong> invited you to join <strong>${safe.workspace}</strong> as ${safe.role}.</p><p><a href="${safe.link}">Accept the invitation</a></p><p>This invite expires in 7 days.</p>`,
  };
}
