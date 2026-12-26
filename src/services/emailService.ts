import type { BotgDocket, BotgSettings } from '../modules/delivery-dockets/types';
import { generateDocketA4Pdf } from '../modules/delivery-dockets/services/pdfService';
import {
  formatDateAU,
  formatTime12AU,
  formatTimestampAest,
  summarizeLineItems,
} from '../modules/delivery-dockets/utils/docketFormatters';
import type { BusinessConfig } from '../types';

export interface EmailDispatchResult {
  dispatchedVia: 'relay' | 'mailto_fallback' | 'pdf_only';
  recipients: string[];
  filename: string;
  message: string;
}

export interface TestEmailResult {
  ok: boolean;
  message: string;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function uniqueValidEmails(candidates: Array<string | undefined | null>): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of candidates) {
    const cleaned = (raw || '').trim();
    if (!cleaned || !cleaned.includes('@')) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(cleaned);
  }
  return out;
}

export function resolveEmailRelayConfig(
  businessConfig?: BusinessConfig | null,
  legacyBotgSettings?: Partial<BotgSettings> | null
): {
  relayUrl: string;
  secret: string;
} {
  const envUrl =
    typeof import.meta.env.VITE_EMAIL_WEBHOOK_URL === 'string'
      ? import.meta.env.VITE_EMAIL_WEBHOOK_URL.trim()
      : '';
  const masterUrl = (businessConfig?.smtpConfig?.webhookUrl || '').trim();
  const legacyUrl = (legacyBotgSettings?.email_webhook_url || '').trim();

  const masterSecret = (businessConfig?.smtpConfig?.webhookSecret || '').trim();
  const legacySecret = (legacyBotgSettings?.email_webhook_secret || '').trim();

  return {
    relayUrl: masterUrl || envUrl || legacyUrl,
    secret: masterSecret || legacySecret,
  };
}

function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function triggerMailtoLink(
  toRecipients: string[],
  subject: string,
  body: string,
  ccRecipients: string[] = []
): void {
  const to = toRecipients.join(',');
  const queryParts = [
    ...(ccRecipients.length > 0 ? [`cc=${encodeURIComponent(ccRecipients.join(','))}`] : []),
    `subject=${encodeURIComponent(subject)}`,
    `body=${encodeURIComponent(body)}`,
  ];
  const href = `mailto:${encodeURIComponent(to)}?${queryParts.join('&')}`;
  const anchor = document.createElement('a');
  anchor.href = href;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
}

export function buildCustomerDocketEmailSubject(
  businessName: string,
  docketNumber: string,
  customerName: string
): string {
  const safeBusiness = (businessName || '').trim() || 'Boba On The Go';
  const safeCustomer = (customerName || '').trim() || 'Customer';
  return `${safeBusiness} — Delivery Docket ${docketNumber} (${safeCustomer})`;
}

export function buildAccountDocketEmailSubject(customerName: string): string {
  const safeCustomer = (customerName || '').trim() || 'Customer';
  return `BOTG Delivery Docket ${safeCustomer}`;
}

function buildDocketEmailText(
  docket: BotgDocket,
  settings: BotgSettings,
  timeZone?: string
): string {
  const summary = summarizeLineItems(docket.items);
  const itemLines = docket.items
    .map((item, idx) => {
      const isSor = item.lineType === 'sor' || item.quantity < 0;
      const qty = isSor ? -Math.abs(item.quantity) : Math.abs(item.quantity);
      const sorTag = isSor
        ? ` [SOR / Return${item.sorReason ? `: ${item.sorReason}` : ''}]`
        : '';
      return `${idx + 1}. ${item.product_name}${sorTag} — ${qty} ${item.unit}`;
    })
    .join('\n');

  return [
    `${settings.business_name || 'Boba On The Go'} — Delivery Docket Copy`,
    `========================================`,
    `Docket Number: ${docket.docket_number}`,
    `Date: ${formatDateAU(docket.docket_date, timeZone)}`,
    `Time (AEST): ${formatTime12AU(docket.docket_time, timeZone)}`,
    docket.delivered_at
      ? `Delivered At: ${formatTimestampAest(docket.delivered_at, timeZone)} AEST`
      : '',
    ``,
    `Customer: ${docket.customer_name}`,
    docket.customer_account_number
      ? `Account #: ${docket.customer_account_number}`
      : '',
    docket.customer_address ? `Address: ${docket.customer_address}` : '',
    docket.customer_phone ? `Phone: ${docket.customer_phone}` : '',
    docket.customer_email ? `Customer Email: ${docket.customer_email}` : '',
    ``,
    `Items:`,
    itemLines,
    ``,
    `Total Supplied: ${summary.totalSupplied}`,
    `Total SOR / Returns: ${summary.totalSor}`,
    `Net Docket Total: ${summary.formattedNetTotal}`,
    `Received & Signed By: ${docket.receiver_name || '—'}`,
    ``,
    `Please find the attached A4 PDF delivery docket (${docket.docket_number}).`,
    settings.business_name ? `Regards,\n${settings.business_name}` : '',
    settings.phone ? `Tel: ${settings.phone}` : '',
  ]
    .filter((line) => line !== undefined)
    .join('\n')
    .replace(/\n{3,}/g, '\n\n');
}

function buildDocketEmailHtml(
  docket: BotgDocket,
  settings: BotgSettings,
  timeZone?: string
): string {
  const summary = summarizeLineItems(docket.items);
  const rowsHtml = docket.items
    .map((item) => {
      const isSor = item.lineType === 'sor' || item.quantity < 0;
      const qty = isSor ? -Math.abs(item.quantity) : Math.abs(item.quantity);
      const sorDetail = isSor
        ? ` <span style="color:#be123c;font-size:12px;">(SOR / Return${item.sorReason ? `: ${escapeHtml(item.sorReason)}` : ''})</span>`
        : '';
      const rowBg = isSor ? 'background:#fff1f2;' : '';
      const qtyColor = isSor ? 'color:#be123c;font-weight:700;' : 'color:#0f172a;font-weight:600;';
      return `<tr style="${rowBg}">
        <td style="padding:8px 10px;border-bottom:1px solid #e2e8f0;">${escapeHtml(item.product_name)}${sorDetail}</td>
        <td style="padding:8px 10px;border-bottom:1px solid #e2e8f0;">${escapeHtml(item.unit)}</td>
        <td style="padding:8px 10px;border-bottom:1px solid #e2e8f0;text-align:right;${qtyColor}">${qty}</td>
      </tr>`;
    })
    .join('');

  return `
    <div style="font-family:Arial,Helvetica,sans-serif;color:#0f172a;max-width:640px;margin:0 auto;line-height:1.5;">
      <h2 style="margin:0 0 4px;">${escapeHtml(settings.business_name || 'Boba On The Go')}</h2>
      <p style="margin:0 0 16px;color:#475569;font-size:13px;">
        Delivery Docket <strong>${escapeHtml(docket.docket_number)}</strong> · ${escapeHtml(formatDateAU(docket.docket_date, timeZone))} ${escapeHtml(formatTime12AU(docket.docket_time, timeZone))} AEST
      </p>
      <div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:12px 14px;margin-bottom:16px;font-size:13px;">
        <div><strong>Customer:</strong> ${escapeHtml(docket.customer_name)}</div>
        ${docket.customer_account_number ? `<div><strong>Account #:</strong> ${escapeHtml(docket.customer_account_number)}</div>` : ''}
        ${docket.customer_address ? `<div><strong>Address:</strong> ${escapeHtml(docket.customer_address)}</div>` : ''}
        <div><strong>Received By:</strong> ${escapeHtml(docket.receiver_name || '—')}</div>
      </div>
      <table style="width:100%;border-collapse:collapse;font-size:13px;border:1px solid #e2e8f0;">
        <thead>
          <tr style="background:#0f172a;color:#ffffff;text-align:left;">
            <th style="padding:8px 10px;">Product</th>
            <th style="padding:8px 10px;">Unit</th>
            <th style="padding:8px 10px;text-align:right;">Qty</th>
          </tr>
        </thead>
        <tbody>${rowsHtml}</tbody>
        <tfoot>
          <tr style="background:#f8fafc;">
            <td colspan="2" style="padding:7px 10px;border-top:1px solid #cbd5e1;">Total Supplied</td>
            <td style="padding:7px 10px;border-top:1px solid #cbd5e1;text-align:right;font-weight:600;">${summary.totalSupplied}</td>
          </tr>
          <tr style="background:#f8fafc;">
            <td colspan="2" style="padding:7px 10px;color:#be123c;">Total SOR / Returns</td>
            <td style="padding:7px 10px;text-align:right;color:#be123c;font-weight:600;">${summary.totalSor}</td>
          </tr>
          <tr style="background:#f1f5f9;">
            <td colspan="2" style="padding:9px 10px;border-top:1px solid #94a3b8;font-weight:700;">Net Docket Total</td>
            <td style="padding:9px 10px;border-top:1px solid #94a3b8;text-align:right;font-weight:700;">${escapeHtml(summary.formattedNetTotal)}</td>
          </tr>
        </tfoot>
      </table>
      <p style="margin-top:16px;font-size:12px;color:#64748b;">
        A4 Delivery Docket PDF (${escapeHtml(docket.docket_number)}) attached.
      </p>
    </div>
  `.trim();
}

async function postToEmailRelay(
  relayUrl: string,
  payload: Record<string, unknown>
): Promise<{ ok: boolean; errorMessage?: string }> {
  const response = await fetch(relayUrl, {
    method: 'POST',
    // text/plain avoids CORS preflight on Google Apps Script Web Apps while supporting Edge Functions
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify(payload),
  });

  if (!response.ok) {
    return { ok: false, errorMessage: `Relay returned HTTP ${response.status}` };
  }

  try {
    const text = await response.text();
    if (text) {
      const parsed = JSON.parse(text) as {
        ok?: boolean;
        success?: boolean;
        error?: string;
        message?: string;
      };
      if (parsed.ok === false || parsed.success === false) {
        return {
          ok: false,
          errorMessage: parsed.error || parsed.message || 'Relay rejected request.',
        };
      }
    }
  } catch {
    // Non-JSON 200 OK response from webhook is treated as success
  }

  return { ok: true };
}

export async function dispatchDocketEmail(
  docket: BotgDocket,
  settings: BotgSettings,
  businessConfig?: BusinessConfig | null
): Promise<EmailDispatchResult> {
  const timeZone = businessConfig?.timezone;
  const customerEmail = (docket.customer_email || '').trim();
  const accountEmail = (
    settings.account_email ||
    businessConfig?.smtpConfig?.alertRecipientEmail ||
    businessConfig?.email ||
    ''
  ).trim();
  const hasValidCustomerEmail = Boolean(customerEmail && customerEmail.includes('@'));
  const hasValidAccountEmail = Boolean(accountEmail && accountEmail.includes('@'));
  const recipients = uniqueValidEmails([customerEmail, accountEmail]);

  const pdf = await generateDocketA4Pdf(docket, settings, timeZone);
  const customerSubject = buildCustomerDocketEmailSubject(
    settings.business_name || 'Boba On The Go',
    docket.docket_number,
    docket.customer_name
  );
  const accountSubject = buildAccountDocketEmailSubject(docket.customer_name);
  const textBody = buildDocketEmailText(docket, settings, timeZone);
  const htmlBody = buildDocketEmailHtml(docket, settings, timeZone);

  const { relayUrl, secret } = resolveEmailRelayConfig(businessConfig, settings);
  const isOnline = typeof navigator === 'undefined' || navigator.onLine !== false;

  if (relayUrl && isOnline && recipients.length > 0) {
    const jobs: Array<{
      role: 'customer' | 'accounting';
      to: string;
      subject: string;
    }> = [];

    if (
      hasValidCustomerEmail &&
      hasValidAccountEmail &&
      customerEmail.toLowerCase() === accountEmail.toLowerCase()
    ) {
      // Same address for customer and Account Email: send once using fixed Account Email subject so Make.com filter matches
      jobs.push({
        role: 'accounting',
        to: accountEmail,
        subject: accountSubject,
      });
    } else {
      if (hasValidCustomerEmail) {
        jobs.push({
          role: 'customer',
          to: customerEmail,
          subject: customerSubject,
        });
      }
      if (hasValidAccountEmail) {
        jobs.push({
          role: 'accounting',
          to: accountEmail,
          subject: accountSubject,
        });
      }
    }

    const succeeded: Array<{ role: 'customer' | 'accounting'; to: string }> = [];
    const failed: Array<{ role: 'customer' | 'accounting'; to: string }> = [];

    for (const job of jobs) {
      try {
        const relayRes = await postToEmailRelay(relayUrl, {
          secret,
          to: job.to,
          cc: '',
          recipients: [job.to],
          subject: job.subject,
          htmlBody,
          textBody,
          pdfBase64: pdf.base64,
          fileName: pdf.filename,
          docketNumber: docket.docket_number,
          customerName: (docket.customer_name || '').trim(),
          recipientRole: job.role,
        });

        if (relayRes.ok) {
          succeeded.push({ role: job.role, to: job.to });
        } else {
          failed.push({ role: job.role, to: job.to });
        }
      } catch {
        failed.push({ role: job.role, to: job.to });
      }
    }

    if (succeeded.length > 0) {
      const sentEmails = succeeded.map((s) => s.to);
      const sentAccount = succeeded.some((s) => s.role === 'accounting');
      const sentCustomer = succeeded.some((s) => s.role === 'customer');

      let message = `A4 Docket ${docket.docket_number} emailed via KSBM relay to ${sentEmails.join(', ')}.`;
      if (sentCustomer && sentAccount) {
        message = `A4 Docket ${docket.docket_number} emailed to ${customerEmail} & Account Email ${accountEmail} (Subject: "${accountSubject}").`;
      } else if (sentAccount) {
        message = `A4 Docket ${docket.docket_number} emailed to Account Email ${accountEmail} (Subject: "${accountSubject}").`;
      }

      if (failed.length > 0) {
        message += ` Failed to deliver to ${failed.map((f) => f.to).join(', ')}.`;
      }

      return {
        dispatchedVia: 'relay',
        recipients: sentEmails,
        filename: pdf.filename,
        message,
      };
    }
  }

  triggerBlobDownload(pdf.blob, pdf.filename);

  if (recipients.length > 0) {
    const isAccountOnlyOrSame =
      !hasValidCustomerEmail ||
      (hasValidAccountEmail && customerEmail.toLowerCase() === accountEmail.toLowerCase());

    if (isAccountOnlyOrSame) {
      triggerMailtoLink([accountEmail], accountSubject, textBody);
    } else {
      const ccList = hasValidAccountEmail ? [accountEmail] : [];
      triggerMailtoLink([customerEmail], customerSubject, textBody, ccList);
    }

    return {
      dispatchedVia: 'mailto_fallback',
      recipients,
      filename: pdf.filename,
      message: `Downloaded ${pdf.filename} & opened email draft to ${recipients.join(', ')}.`,
    };
  }

  return {
    dispatchedVia: 'pdf_only',
    recipients: [],
    filename: pdf.filename,
    message: `Downloaded ${pdf.filename}. Add a Customer Email or BOTG Account Email to pre-address emails.`,
  };
}

export async function sendTestRelayEmail(
  businessConfig: BusinessConfig
): Promise<TestEmailResult> {
  const { relayUrl, secret } = resolveEmailRelayConfig(businessConfig);
  if (!relayUrl) {
    return {
      ok: false,
      message: 'Enter an Automated Email Relay URL first before sending a test email.',
    };
  }

  const targetTo = (
    businessConfig.smtpConfig.alertRecipientEmail ||
    businessConfig.email ||
    ''
  ).trim();
  if (!targetTo || !targetTo.includes('@')) {
    return {
      ok: false,
      message: 'Enter a valid Alert Recipient Email or Store Email to receive the test email.',
    };
  }

  const storeName = businessConfig.smtpConfig.senderName || businessConfig.storeName || 'Kwik Stop';
  const nowAest = formatTimestampAest(new Date().toISOString(), businessConfig.timezone);
  const subject = `${storeName} — Automated Email Relay Test`;
  const htmlBody = `
    <div style="font-family:Arial,Helvetica,sans-serif;color:#0f172a;max-width:560px;line-height:1.5;">
      <h2 style="margin:0 0 8px;">${escapeHtml(storeName)} — Email Relay Connected</h2>
      <p style="margin:0 0 10px;font-size:14px;color:#334155;">
        This test confirms your centralized KSBM Automated Email Relay is working properly for delivery docket and compliance dispatches.
      </p>
      <p style="margin:0;font-size:12px;color:#64748b;">
        Sent at ${escapeHtml(nowAest)} AEST · Recipient: ${escapeHtml(targetTo)}
      </p>
    </div>
  `.trim();

  try {
    const res = await postToEmailRelay(relayUrl, {
      secret,
      to: targetTo,
      cc:
        businessConfig.email &&
        businessConfig.smtpConfig.alertRecipientEmail &&
        businessConfig.email.toLowerCase() !==
          businessConfig.smtpConfig.alertRecipientEmail.toLowerCase()
          ? businessConfig.email
          : '',
      subject,
      htmlBody,
      textBody: `${storeName} — Automated Email Relay Test\nSent at ${nowAest} AEST.`,
      pdfBase64: '',
      fileName: '',
      isTest: true,
    });

    if (!res.ok) {
      return {
        ok: false,
        message: res.errorMessage || 'Email relay returned an error.',
      };
    }

    return {
      ok: true,
      message: `Test email sent to ${targetTo}.`,
    };
  } catch (err) {
    return {
      ok: false,
      message:
        err instanceof Error
          ? `Relay request failed: ${err.message}`
          : 'Unable to reach Email Relay URL.',
    };
  }
}
