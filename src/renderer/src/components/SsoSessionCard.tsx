import { useEffect, useMemo, useRef, useState } from 'react';
import { LogIn, LogOut, Search, Loader2, Trash2, X } from 'lucide-react';

const COMMON_REGIONS = [
  'us-east-1',
  'us-east-2',
  'us-west-1',
  'us-west-2',
  'ca-central-1',
  'eu-west-1',
  'eu-west-2',
  'eu-west-3',
  'eu-central-1',
  'eu-north-1',
  'ap-south-1',
  'ap-southeast-1',
  'ap-southeast-2',
  'ap-northeast-1',
  'ap-northeast-2',
  'sa-east-1',
];
import { useApp } from '../store';
import {
  accountRoleKey,
  profileBelongsToSession,
  profilesByAccountRole,
  suggestProfileNames,
} from '@shared/sso-import';
import type {
  ImportSelection,
  Profile,
  SsoAccountRole,
  SsoSessionConfig,
  SsoSessionStatus,
} from '@shared/types';

export function SsoSessionCard({ session }: { session: SsoSessionConfig }): JSX.Element {
  const refreshProfiles = useApp((s) => s.refreshProfiles);
  const profiles = useApp((s) => s.profiles);

  const [status, setStatus] = useState<SsoSessionStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [deviceInfo, setDeviceInfo] = useState<{ userCode: string; uri: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [accounts, setAccounts] = useState<SsoAccountRole[] | null>(null);
  const [picker, setPicker] = useState(false);
  const [removing, setRemoving] = useState(false);

  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  async function refresh(): Promise<void> {
    setStatus(await window.awssist.ssoSessionStatus(session.name));
  }

  useEffect(() => {
    void refresh();
    const id = setInterval(() => void refresh(), 60_000);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session.name]);

  function stopPolling(): void {
    if (pollRef.current) {
      clearInterval(pollRef.current);
      pollRef.current = null;
    }
  }

  useEffect(() => stopPolling, []);

  async function signIn(): Promise<void> {
    setError(null);
    setBusy(true);
    try {
      const dev = await window.awssist.ssoSessionDeviceLogin(session.name);
      setDeviceInfo({ userCode: dev.userCode, uri: dev.verificationUriComplete });
      // Poll every 3s until we get a token (or fail).
      stopPolling();
      pollRef.current = setInterval(async () => {
        const out = await window.awssist.ssoSessionPoll(dev.pollKey);
        if (out.done) {
          stopPolling();
          setDeviceInfo(null);
          setBusy(false);
          await refresh();
        } else if (out.error) {
          stopPolling();
          setError(out.error);
          setBusy(false);
          setDeviceInfo(null);
        }
      }, 3000);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  }

  async function remove(removeProfiles: boolean): Promise<void> {
    setError(null);
    setBusy(true);
    try {
      stopPolling();
      setDeviceInfo(null);
      await window.awssist.removeSsoSession(session.name, { removeProfiles });
      setRemoving(false);
      await refreshProfiles();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setRemoving(false);
    } finally {
      setBusy(false);
    }
  }

  async function discover(): Promise<void> {
    setError(null);
    setBusy(true);
    try {
      const list = await window.awssist.ssoListAccountsAndRoles(session.name);
      setAccounts(list);
      setPicker(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function signOut(): Promise<void> {
    if (!confirm(`Sign out of SSO session "${session.name}"? Profiles linked to it will need a fresh sign-in before they can call AWS.`)) {
      return;
    }
    setError(null);
    setBusy(true);
    try {
      stopPolling();
      setDeviceInfo(null);
      await window.awssist.ssoSessionSignOut(session.name);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card p-4 mb-3">
      <div className="flex items-center gap-3">
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2">
            <span className="font-semibold text-fg">{session.name}</span>
            {status?.loggedIn ? (
              <span className="text-[10px] uppercase tracking-wide px-1.5 py-0.5 rounded bg-ok/15 text-ok border border-ok/30">
                signed in
              </span>
            ) : (
              <span className="text-[10px] uppercase tracking-wide px-1.5 py-0.5 rounded bg-gray-500/15 text-fg-muted border border-gray-500/30">
                signed out
              </span>
            )}
          </div>
          <div className="text-xs text-fg-subtle mt-0.5 selectable truncate">
            {session.ssoStartUrl} · {session.ssoRegion}
          </div>
        </div>
        <div className="flex items-center gap-2">
          {status?.loggedIn ? (
            <>
              <button className="btn-secondary" disabled={busy} onClick={() => void discover()}>
                {busy ? <Loader2 size={14} className="animate-spin" /> : <Search size={14} />}
                Discover accounts
              </button>
              <button
                className="btn-icon text-warn"
                title="Sign out"
                disabled={busy}
                onClick={() => void signOut()}
              >
                <LogOut size={14} />
              </button>
            </>
          ) : (
            <button className="btn-primary" disabled={busy} onClick={() => void signIn()}>
              {busy ? <Loader2 size={14} className="animate-spin" /> : <LogIn size={14} />}
              Sign in
            </button>
          )}
          <button
            className="btn-icon text-err/80 hover:text-err"
            title="Remove SSO session"
            disabled={busy}
            onClick={() => setRemoving(true)}
          >
            <Trash2 size={14} />
          </button>
        </div>
      </div>

      {deviceInfo && (
        <div className="mt-3 p-3 rounded bg-bg-2 border border-border text-sm">
          <div className="flex items-center gap-2 text-fg-muted">
            <Loader2 size={14} className="animate-spin text-accent" />
            Waiting for browser sign-in…
          </div>
          <div className="text-xs text-fg-subtle mt-2">
            A browser window should have opened. Approve the AWS access prompt and you'll be signed in here automatically.
          </div>
          <div className="text-[11px] text-fg-subtle mt-2 selectable break-all opacity-60">{deviceInfo.uri}</div>
        </div>
      )}

      {error && (
        <div className="mt-3 text-xs px-2 py-1.5 bg-err/10 border border-err/40 rounded text-err selectable whitespace-pre-wrap">
          {error}
        </div>
      )}

      {picker && accounts && (
        <ImportPicker
          session={session}
          accounts={accounts}
          profiles={profiles}
          defaultRegion="us-east-1"
          onClose={() => setPicker(false)}
          onProfilesChanged={refreshProfiles}
          onImported={async () => {
            await refreshProfiles();
            setPicker(false);
          }}
        />
      )}

      {removing && (
        <RemoveSessionDialog
          session={session}
          linked={profiles.filter((p) => p.ssoSession === session.name)}
          busy={busy}
          onCancel={() => setRemoving(false)}
          onConfirm={(withProfiles) => void remove(withProfiles)}
        />
      )}
    </div>
  );
}

function RemoveSessionDialog({
  session,
  linked,
  busy,
  onCancel,
  onConfirm,
}: {
  session: SsoSessionConfig;
  linked: Profile[];
  busy: boolean;
  onCancel: () => void;
  onConfirm: (removeProfiles: boolean) => void;
}): JSX.Element {
  const n = linked.length;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60" onClick={busy ? undefined : onCancel}>
      <div
        className="bg-bg-2 border border-border rounded-lg shadow-xl w-[520px] max-w-full max-h-full flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center px-4 py-3 border-b border-border-muted">
          <h2 className="text-sm font-semibold flex-1">
            Remove SSO session <span className="font-mono">{session.name}</span>?
          </h2>
          <button className="text-fg-muted hover:text-fg" disabled={busy} onClick={onCancel}>
            <X size={16} />
          </button>
        </div>
        <div className="px-4 py-3 text-sm text-fg-muted space-y-3 overflow-y-auto">
          {n === 0 ? (
            <p>No profiles reference this session.</p>
          ) : (
            <>
              <p>
                {n} profile{n === 1 ? '' : 's'} sign{n === 1 ? 's' : ''} in through this session. If you keep{' '}
                {n === 1 ? 'it' : 'them'}, {n === 1 ? 'it' : 'they'} will no longer be able to sign in.
              </p>
              <ul className="max-h-48 overflow-y-auto rounded border border-border-muted bg-bg-1 px-3 py-2 text-xs font-mono selectable">
                {linked.map((p) => (
                  <li key={p.name} className="py-0.5">
                    {p.name}
                    {p.ssoAccountId && (
                      <span className="text-fg-subtle"> · {p.ssoAccountId}/{p.ssoRoleName}</span>
                    )}
                  </li>
                ))}
              </ul>
              <p className="text-xs text-fg-subtle">
                Removing the profiles also clears their cached credentials and aliases and stops their tunnels.{' '}
                <span className="font-mono">~/.aws/config</span> is backed up to{' '}
                <span className="font-mono">~/.aws/config.awssist-bak</span> first.
              </p>
            </>
          )}
        </div>
        <div className="px-4 py-3 border-t border-border-muted flex justify-end gap-2">
          <button className="btn-secondary" disabled={busy} onClick={onCancel}>
            Cancel
          </button>
          {n > 0 && (
            <button className="btn-secondary" disabled={busy} onClick={() => onConfirm(false)}>
              Remove session only
            </button>
          )}
          <button
            className="btn-primary bg-err hover:bg-err/90 text-white"
            disabled={busy}
            onClick={() => onConfirm(true)}
          >
            {busy && <Loader2 size={14} className="animate-spin" />}
            {n > 0 ? `Remove session and ${n} profile${n === 1 ? '' : 's'}` : 'Remove session'}
          </button>
        </div>
      </div>
    </div>
  );
}

type RowStatus = 'new' | 'imported';

type PickerRow = SsoAccountRole & {
  key: string;
  status: RowStatus;
  profileName: string;
  region: string;
  selected: boolean;
};

function ImportPicker({
  session,
  accounts,
  profiles,
  defaultRegion,
  onClose,
  onImported,
  onProfilesChanged,
}: {
  session: SsoSessionConfig;
  accounts: SsoAccountRole[];
  profiles: Profile[];
  defaultRegion: string;
  onClose: () => void;
  onImported: () => Promise<void>;
  onProfilesChanged: () => Promise<void>;
}): JSX.Element {
  // Rows are computed once, from the profiles that existed when the picker
  // opened: an account/role pair counts as imported when a profile of this
  // session already points at it, whatever that profile is called.
  const init = (): PickerRow[] => {
    const imported = profilesByAccountRole(profiles, session);
    const fresh = accounts.filter((a) => !imported.has(accountRoleKey(a)));
    const suggested = suggestProfileNames(fresh, profiles.map((p) => p.name));
    return accounts.map((a) => {
      const key = accountRoleKey(a);
      const existing = imported.get(key);
      return existing
        ? { ...a, key, status: 'imported', profileName: existing.name, region: existing.region ?? defaultRegion, selected: false }
        : { ...a, key, status: 'new', profileName: suggested.get(key) ?? a.accountId, region: defaultRegion, selected: true };
    });
  };

  const [rows, setRows] = useState<PickerRow[]>(init);
  const [bulkRegion, setBulkRegion] = useState<string>(defaultRegion);
  const [onlyNew, setOnlyNew] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [staleSelected, setStaleSelected] = useState<Set<string>>(new Set());

  const existingNames = useMemo(() => new Set(profiles.map((p) => p.name)), [profiles]);

  // Local profiles of this session whose account/role SSO no longer returns
  // (revoked permission set, closed account…). Derived from live props so the
  // list shrinks after removal.
  const stale = useMemo(() => {
    const available = new Set(accounts.map(accountRoleKey));
    return profiles
      .filter((p) => profileBelongsToSession(p, session))
      .filter((p) => !available.has(accountRoleKey({ accountId: p.ssoAccountId!, roleName: p.ssoRoleName! })))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [profiles, accounts, session]);

  const newRows = rows.filter((r) => r.status === 'new');
  const importedCount = rows.length - newRows.length;
  const selected = newRows.filter((r) => r.selected);

  // Per-row validation, so problems show where they are instead of only after Import.
  const nameCounts = new Map<string, number>();
  for (const r of selected) nameCounts.set(r.profileName, (nameCounts.get(r.profileName) ?? 0) + 1);
  function rowProblem(r: PickerRow): string | null {
    if (r.status !== 'new' || !r.selected) return null;
    if (!r.profileName.trim()) return 'enter a profile name';
    if (/\s/.test(r.profileName)) return 'profile names cannot contain spaces';
    if (existingNames.has(r.profileName)) return 'already exists in ~/.aws/config';
    if ((nameCounts.get(r.profileName) ?? 0) > 1) return 'same name as another selected row';
    return null;
  }
  const invalidCount = selected.filter((r) => rowProblem(r) !== null).length;

  function applyBulkRegion(region: string): void {
    setBulkRegion(region);
    setRows((rs) => rs.map((r) => (r.status === 'new' ? { ...r, region } : r)));
  }

  function update(key: string, patch: Partial<PickerRow>): void {
    setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  }

  async function submit(): Promise<void> {
    setError(null);
    if (invalidCount > 0) {
      setError(`${invalidCount} selected row${invalidCount === 1 ? ' needs' : 's need'} a different profile name.`);
      return;
    }
    setBusy(true);
    try {
      const payload: ImportSelection[] = selected.map((r) => ({
        accountId: r.accountId,
        accountName: r.accountName,
        roleName: r.roleName,
        profileName: r.profileName,
        region: r.region,
      }));
      await window.awssist.importSsoProfiles(session.name, payload);
      await onImported();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function removeStale(): Promise<void> {
    const names = [...staleSelected];
    if (names.length === 0) return;
    if (
      !confirm(
        `Remove ${names.length} profile${names.length === 1 ? '' : 's'} from ~/.aws/config?\n\n${names.join('\n')}\n\n` +
          'A backup is written to ~/.aws/config.awssist-bak first.',
      )
    ) {
      return;
    }
    setError(null);
    setBusy(true);
    try {
      await window.awssist.removeProfiles(names);
      setStaleSelected(new Set());
      await onProfilesChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  const visible = onlyNew ? newRows : rows;

  return (
    <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-6" onClick={onClose}>
      <div
        className="bg-bg-2 border border-border rounded-lg w-[860px] max-w-full max-h-full flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 py-3 border-b border-border-muted flex items-center gap-3">
          <div className="flex-1 min-w-0">
            <h2 className="text-sm font-semibold">
              Import accounts from <span className="font-mono">{session.name}</span>
            </h2>
            <div className="text-[11px] text-fg-subtle mt-0.5">
              {newRows.length} new · {importedCount} imported
              {stale.length > 0 && <span className="text-warn"> · {stale.length} no longer available</span>}
            </div>
          </div>
          {importedCount > 0 && (
            <label className="text-xs text-fg-muted flex items-center gap-1.5 shrink-0">
              <input type="checkbox" checked={onlyNew} onChange={(e) => setOnlyNew(e.target.checked)} />
              Show only new
            </label>
          )}
          <label className="text-xs text-fg-muted flex items-center gap-2 shrink-0">
            Region for new
            <select
              className="input w-[160px]"
              value={bulkRegion}
              onChange={(e) => applyBulkRegion(e.target.value)}
            >
              {COMMON_REGIONS.map((r) => (
                <option key={r} value={r}>{r}</option>
              ))}
            </select>
          </label>
          <div className="text-xs text-fg-subtle shrink-0">{selected.length}/{newRows.length} selected</div>
        </div>

        <div className="flex-1 overflow-y-auto">
          <table className="w-full text-sm">
            <thead className="sticky top-0 bg-bg-2 border-b border-border-muted">
              <tr className="text-left text-[10px] uppercase tracking-wide text-fg-subtle">
                <th className="px-3 py-2 w-8">
                  <input
                    type="checkbox"
                    disabled={newRows.length === 0}
                    checked={newRows.length > 0 && newRows.every((r) => r.selected)}
                    onChange={(e) =>
                      setRows((rs) => rs.map((r) => (r.status === 'new' ? { ...r, selected: e.target.checked } : r)))
                    }
                  />
                </th>
                <th className="px-3 py-2">Account</th>
                <th className="px-3 py-2">Role</th>
                <th className="px-3 py-2">Profile name</th>
                <th className="px-3 py-2 w-44">Region</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((r) => {
                const problem = rowProblem(r);
                const imported = r.status === 'imported';
                return (
                  <tr key={r.key} className={`border-b border-border-muted/40 align-top ${imported ? 'opacity-60' : ''}`}>
                    <td className="px-3 py-3">
                      <input
                        type="checkbox"
                        disabled={imported}
                        checked={r.selected}
                        onChange={(e) => update(r.key, { selected: e.target.checked })}
                      />
                    </td>
                    <td className="px-3 py-1.5">
                      <div className="text-fg">{r.accountName ?? '(unnamed)'}</div>
                      <div className="text-[11px] text-fg-subtle font-mono selectable">{r.accountId}</div>
                    </td>
                    <td className="px-3 py-1.5 font-mono text-xs text-fg-muted">{r.roleName}</td>
                    <td className="px-3 py-1.5">
                      {imported ? (
                        <div className="flex items-center gap-2 py-1.5">
                          <span className="font-mono text-xs text-fg selectable">{r.profileName}</span>
                          <span className="text-[10px] uppercase tracking-wide px-1.5 py-0.5 rounded bg-ok/15 text-ok border border-ok/30">
                            imported
                          </span>
                        </div>
                      ) : (
                        <>
                          <input
                            className={`input ${problem ? 'border-warn/60' : ''}`}
                            value={r.profileName}
                            onChange={(e) => update(r.key, { profileName: e.target.value })}
                          />
                          {problem && <div className="text-[10px] text-warn mt-0.5">{problem}</div>}
                        </>
                      )}
                    </td>
                    <td className="px-3 py-1.5">
                      {imported ? (
                        <div className="text-xs text-fg-muted py-1.5">{r.region}</div>
                      ) : (
                        <select
                          className="input w-full min-w-[150px]"
                          value={r.region}
                          onChange={(e) => update(r.key, { region: e.target.value })}
                        >
                          {COMMON_REGIONS.map((reg) => (
                            <option key={reg} value={reg}>{reg}</option>
                          ))}
                        </select>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {rows.length === 0 && (
            <div className="text-center text-fg-subtle py-12">No accounts available under this SSO session.</div>
          )}
          {rows.length > 0 && visible.length === 0 && (
            <div className="text-center text-fg-subtle py-12">Everything in this session is already imported.</div>
          )}

          {stale.length > 0 && (
            <div className="m-4 rounded border border-warn/40 bg-warn/5">
              <div className="px-3 py-2 flex items-center gap-3 border-b border-warn/20">
                <div className="flex-1">
                  <div className="text-xs font-semibold text-warn">No longer available</div>
                  <div className="text-[11px] text-fg-subtle">
                    These profiles use this session, but SSO no longer returns their account/role. They can&apos;t sign in.
                  </div>
                </div>
                <button
                  className="btn-secondary text-err"
                  disabled={busy || staleSelected.size === 0}
                  onClick={() => void removeStale()}
                >
                  <Trash2 size={12} /> Remove {staleSelected.size || ''}
                </button>
              </div>
              <ul className="px-3 py-1.5 text-xs">
                {stale.map((p) => (
                  <li key={p.name} className="flex items-center gap-2 py-1">
                    <input
                      type="checkbox"
                      checked={staleSelected.has(p.name)}
                      onChange={(e) =>
                        setStaleSelected((cur) => {
                          const next = new Set(cur);
                          if (e.target.checked) next.add(p.name);
                          else next.delete(p.name);
                          return next;
                        })
                      }
                    />
                    <span className="font-mono text-fg selectable">{p.name}</span>
                    <span className="font-mono text-fg-subtle">
                      {p.ssoAccountId}/{p.ssoRoleName}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>

        {error && (
          <div className="mx-4 my-2 text-xs px-2 py-1.5 bg-err/10 border border-err/40 rounded text-err selectable">
            {error}
          </div>
        )}

        <div className="px-4 py-3 border-t border-border-muted flex justify-end gap-2">
          <button className="btn-secondary" disabled={busy} onClick={onClose}>
            {selected.length === 0 ? 'Close' : 'Cancel'}
          </button>
          <button
            className="btn-primary"
            disabled={busy || selected.length === 0 || invalidCount > 0}
            onClick={() => void submit()}
          >
            {busy ? 'Working…' : `Import ${selected.length}`}
          </button>
        </div>
      </div>
    </div>
  );
}
