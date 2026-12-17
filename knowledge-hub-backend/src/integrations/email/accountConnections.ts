import { ownerProfile, type OwnerEmailAccount } from '../../config/ownerProfile.js';

export interface EmailAccountConnection {
  id: string;
  email: string;
  provider: 'Microsoft 365' | 'Outlook.com' | 'Gmail';
  status: 'configured' | 'not-connected';
  detail: string;
}

/** Configuration is not proof of a successful sign-in or mailbox sync. Never return credentials. */
export interface AllianceMailState {
  enabled: boolean;
  /** Stored Alliance sign-in is connected and was granted Mail.Read. */
  mailAccess: boolean;
}

const PROVIDER_DETAIL: Record<OwnerEmailAccount['provider'], string> = {
  'Microsoft 365': 'Microsoft 365 mailbox authorisation is required.',
  'Outlook.com': 'This personal Microsoft account needs its own mailbox authorisation.',
  Gmail: 'Google mailbox authorisation is required. Microsoft sign-in does not connect Gmail.',
};

function allianceDetail(mail: AllianceMailState): string {
  if (mail.enabled && mail.mailAccess) return 'Mail.Read is granted to the Alliance sign-in. See source sync results for imported mail.';
  if (mail.enabled) return 'The current Alliance sign-in has no Mail.Read. Reconnect Alliance and accept the mail permission.';
  return 'Alliance mail sync is turned off (ALLIANCE_MAIL_ENABLED=false). The OneDrive sign-in does not grant mail access.';
}

/** Lists the Alliance Microsoft 365 account (ALLIANCE_ALLOWED_UPN) and the owner profile's other mail accounts. */
export function emailAccountConnections(
  allianceUpn: string | undefined,
  rawAccounts: string | undefined,
  allianceMail: AllianceMailState = { enabled: false, mailAccess: false },
  requestedAccounts: readonly OwnerEmailAccount[] = ownerProfile().emailAccounts,
): EmailAccountConnection[] {
  let accounts: unknown = [];
  if (rawAccounts) {
    accounts = JSON.parse(rawAccounts);
  }
  if (!Array.isArray(accounts)) throw new Error('EMAIL_ACCOUNTS must be an array');
  const configured = new Set<string>();
  for (const value of accounts) {
    if (!value || typeof value !== 'object') throw new Error('EMAIL_ACCOUNTS contains an invalid account');
    const account = value as Record<string, unknown>;
    if (typeof account.email !== 'string') throw new Error('EMAIL_ACCOUNTS contains an account without an email address');
    if (account.host && account.user && account.pass) configured.add(account.email.trim().toLowerCase());
  }
  const upn = allianceUpn?.trim();
  const requested: OwnerEmailAccount[] = [
    ...(upn ? [{ id: 'alliance', email: upn, provider: 'Microsoft 365' as const, detail: allianceDetail(allianceMail) }] : []),
    ...requestedAccounts.filter((account) => account.id !== 'alliance')
      .map((account) => ({ ...account, detail: account.detail || PROVIDER_DETAIL[account.provider] })),
  ];
  return requested.map((account) => account.id === 'alliance' && allianceMail.enabled && allianceMail.mailAccess ? {
    ...account, status: 'configured' as const,
  } : ({
    ...account,
    status: configured.has(account.email.toLowerCase()) ? 'configured' : 'not-connected',
    detail: configured.has(account.email.toLowerCase())
      ? 'IMAP configuration is present. See source sync results for successful imports; configuration alone does not verify access.'
      : account.detail,
  }));
}
