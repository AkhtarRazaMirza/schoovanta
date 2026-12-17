import { env } from '../../config/env.js';
import { logApplicationEvent } from '../../http/logger.js';

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export async function sendPasswordResetEmail(
  email: string,
  fullName: string,
  token: string,
): Promise<void> {
  const resetUrl = new URL('/reset-password', env.CLIENT_URL);
  resetUrl.searchParams.set('token', token);

  const resendApiKey = process.env.RESEND_API_KEY;
  const emailFrom = process.env.EMAIL_FROM;
  if (!resendApiKey || !emailFrom) {
    if (env.NODE_ENV === 'development') {
      logApplicationEvent('warn', 'auth.password_reset_email_skipped_in_development');
      return;
    }
    throw new Error('Password reset email delivery is not configured.');
  }

  const name = escapeHtml(fullName || 'there');
  const url = escapeHtml(resetUrl.toString());
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${resendApiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from: emailFrom,
      to: [email],
      subject: 'Reset your Schoovanta password',
      html: `<p>Hello ${name},</p><p>We received a request to reset your Schoovanta password.</p><p><a href="${url}">Reset password</a></p><p>This link expires in 30 minutes and can be used once. If you did not request this, you can ignore this email.</p>`,
      text: `Hello ${fullName || 'there'},\n\nReset your Schoovanta password using this link: ${resetUrl.toString()}\n\nThis link expires in 30 minutes and can be used once. If you did not request this, ignore this email.`,
    }),
  });

  if (!response.ok) {
    throw new Error(`Password reset email delivery failed with status ${response.status}.`);
  }
}
