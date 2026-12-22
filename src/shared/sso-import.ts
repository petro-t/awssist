// Pure helpers for importing profiles from an SSO session. Shared by the
// renderer (import picker) and main (import safeguards) so both agree on
// identity and naming.

import type { Profile, SsoSessionConfig } from './types';

export interface AccountRoleRef {
  accountId: string;
  accountName?: string;
  roleName: string;
}

/** Row key for one account/role pair within a single SSO session. */
export function accountRoleKey(a: { accountId: string; roleName: string }): string {
  return `${a.accountId}:${a.roleName}`;
}

/** "My Account (Prod)" → "my-account-prod". */
export function slugify(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^-|-$/g, '');
}

/** "AdministratorAccess" → "administrator-access", "AWSReadOnlyAccess" → "aws-read-only-access". */
export function roleSlug(roleName: string): string {
  return slugify(roleName.replace(/([a-z0-9])([A-Z])/g, '$1-$2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1-$2'));
}

/**
 * Suggest a profile name for every account/role pair, keyed by accountRoleKey().
 *
 * - `<account>` when the account has exactly one role in the batch,
 *   `<account>-<role>` when it has several.
 * - Falls back to the account ID when the account has no usable name.
 * - Appends -2, -3, … to anything that still collides, within the batch or
 *   with `existingNames`.
 */
export function suggestProfileNames(
  rows: AccountRoleRef[],
  existingNames: Iterable<string>,
): Map<string, string> {
  const rolesPerAccount = new Map<string, number>();
  for (const r of rows) rolesPerAccount.set(r.accountId, (rolesPerAccount.get(r.accountId) ?? 0) + 1);

  const taken = new Set(existingNames);
  const out = new Map<string, string>();
  for (const r of rows) {
    const account = slugify(r.accountName ?? '') || r.accountId;
    const base = (rolesPerAccount.get(r.accountId) ?? 0) > 1 ? `${account}-${roleSlug(r.roleName) || r.roleName}` : account;
    let name = base;
    for (let n = 2; taken.has(name); n++) name = `${base}-${n}`;
    taken.add(name);
    out.set(accountRoleKey(r), name);
  }
  return out;
}

function normalizeStartUrl(url: string | undefined): string | undefined {
  return url?.trim().replace(/[/#]+$/, '');
}

/**
 * Whether a profile signs in through this SSO session: either it names the
 * session (`sso_session = <name>`), or it is a legacy profile that carries the
 * same `sso_start_url` inline (e.g. from an older `aws configure sso`).
 */
export function profileBelongsToSession(p: Profile, session: SsoSessionConfig): boolean {
  if (p.kind !== 'sso' || !p.ssoAccountId || !p.ssoRoleName) return false;
  if (p.ssoSession) return p.ssoSession === session.name;
  const url = normalizeStartUrl(p.ssoStartUrl);
  return !!url && url === normalizeStartUrl(session.ssoStartUrl);
}

/** Profiles of this SSO session, keyed by accountRoleKey(). First one wins on duplicates. */
export function profilesByAccountRole(profiles: Profile[], session: SsoSessionConfig): Map<string, Profile> {
  const out = new Map<string, Profile>();
  for (const p of profiles) {
    if (!profileBelongsToSession(p, session)) continue;
    const key = accountRoleKey({ accountId: p.ssoAccountId!, roleName: p.ssoRoleName! });
    if (!out.has(key)) out.set(key, p);
  }
  return out;
}
