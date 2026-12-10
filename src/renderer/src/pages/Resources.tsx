import { useEffect, useRef, useState } from 'react';
import { Check, Database, MessageSquare, Network, Pencil, RefreshCw, Shuffle, Warehouse, X } from 'lucide-react';
import { PageHeader, ProfilePicker, RegionInput } from '../components/PageHeader';
import { WhoamiBanner } from '../components/WhoamiBanner';
import { TunnelDialog, type TunnelTarget } from '../components/TunnelDialog';
import { useApp } from '../store';
import type {
  Ec2InstanceRef,
  ElastiCacheNodeRef,
  MqBrokerRef,
  RdsClusterRef,
  RdsInstanceRef,
  RdsProxyRef,
  RedshiftRef,
} from '@shared/types';

type SectionKey = 'rds' | 'rdsInstances' | 'proxies' | 'redis' | 'redshift' | 'mq';

/** Default local port for targets without a historical default: avoid privileged ports. */
function localDefault(remotePort: number): number {
  return remotePort < 1024 ? 10000 + remotePort : remotePort;
}

function errorText(reason: unknown): string {
  const msg = reason instanceof Error ? reason.message : String(reason);
  // Strip Electron's "Error invoking remote method 'x': " prefix.
  return msg.replace(/^Error invoking remote method '[^']+': /, '');
}

export function Resources(): JSX.Element {
  const profiles = useApp((s) => s.profiles);
  const [profile, setProfile] = useState('');
  const [region, setRegion] = useState('us-east-1');

  useEffect(() => {
    const p = profiles.find((x) => x.name === profile);
    if (p?.region) setRegion(p.region);
  }, [profile, profiles]);
  const [rds, setRds] = useState<RdsClusterRef[]>([]);
  const [rdsInstances, setRdsInstances] = useState<RdsInstanceRef[]>([]);
  const [proxies, setProxies] = useState<RdsProxyRef[]>([]);
  const [redis, setRedis] = useState<ElastiCacheNodeRef[]>([]);
  const [redshift, setRedshift] = useState<RedshiftRef[]>([]);
  const [brokers, setBrokers] = useState<MqBrokerRef[]>([]);
  const [bastions, setBastions] = useState<Ec2InstanceRef[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sectionErrors, setSectionErrors] = useState<Partial<Record<SectionKey, string>>>({});
  const [tunnelTarget, setTunnelTarget] = useState<TunnelTarget | null>(null);
  const [labels, setLabels] = useState<Record<string, string>>({});

  useEffect(() => {
    window.awssist.listResourceLabels().then(setLabels).catch(() => setLabels({}));
  }, []);

  async function saveLabel(key: string, value: string): Promise<void> {
    const trimmed = value.trim();
    setLabels((prev) => {
      const next = { ...prev };
      if (trimmed) next[key] = trimmed;
      else delete next[key];
      return next;
    });
    try {
      await window.awssist.setResourceLabel(key, trimmed || undefined);
    } catch (err) {
      setError(`Could not save label: ${errorText(err)}`);
    }
  }

  /** User label if set, otherwise the AWS identifier. */
  const nameFor = (labelKey: string, fallback: string): string => labels[labelKey] ?? fallback;

  async function refresh(): Promise<void> {
    if (!profile) return;
    setLoading(true);
    setError(null);
    // Each service loads independently: a missing permission or a service not
    // offered in this region shows up in its own section instead of blanking the page.
    const [r, ri, px, e, rs, mq, b] = await Promise.allSettled([
      window.awssist.listRdsClusters(profile, region),
      window.awssist.listRdsInstances(profile, region),
      window.awssist.listRdsProxies(profile, region),
      window.awssist.listElastiCacheNodes(profile, region),
      window.awssist.listRedshift(profile, region),
      window.awssist.listMqBrokers(profile, region),
      window.awssist.listBastions(profile, region),
    ]);
    const errs: Partial<Record<SectionKey, string>> = {};
    const take = <T,>(res: PromiseSettledResult<T[]>, key: SectionKey | null, set: (v: T[]) => void): void => {
      if (res.status === 'fulfilled') set(res.value);
      else {
        set([]);
        if (key) errs[key] = errorText(res.reason);
        else setError(errorText(res.reason));
      }
    };
    take(r, 'rds', setRds);
    take(ri, 'rdsInstances', setRdsInstances);
    take(px, 'proxies', setProxies);
    take(e, 'redis', setRedis);
    take(rs, 'redshift', setRedshift);
    take(mq, 'mq', setBrokers);
    take(b, null, setBastions);
    setSectionErrors(errs);
    setLoading(false);
  }

  useEffect(() => {
    if (profile) void refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile, region]);

  function openTunnel(label: string, host: string, remotePort: number, defaultLocal: number): void {
    if (!profile) return;
    setTunnelTarget({
      label,
      host,
      remotePort,
      defaultLocalPort: defaultLocal,
      profile,
      region,
    });
  }

  const showEmpty = (key: SectionKey, count: number): boolean => count === 0 && !loading && !sectionErrors[key];

  return (
    <>
      <PageHeader title="Databases & MQ" subtitle={profile ? `${profile} · ${region}` : 'Pick a profile'}>
        <ProfilePicker value={profile} onChange={setProfile} />
        <RegionInput value={region} onChange={setRegion} />
        <button className="btn-secondary" disabled={!profile || loading} onClick={() => void refresh()}>
          <RefreshCw size={14} className={loading ? 'animate-spin' : ''} /> Refresh
        </button>
      </PageHeader>
      <WhoamiBanner profile={profile} region={region} />

      <div className="flex-1 overflow-y-auto px-6 py-4 space-y-6">
        <Section title="RDS clusters" Icon={Database} count={rds.length} error={sectionErrors.rds}>
          {rds.map((c) => {
            const name = nameFor(c.labelKey, c.identifier);
            return (
              <div key={c.labelKey} className="card p-3 flex items-center gap-3">
                <div className="flex-1 min-w-0">
                  <LabelTitle labelKey={c.labelKey} identifier={c.identifier} labels={labels} onSave={saveLabel} />
                  <div className="text-xs text-fg-subtle selectable truncate">
                    {c.engine} · {c.status} · :{c.port}
                  </div>
                  <div className="text-[11px] text-fg-subtle font-mono selectable">{c.endpoint}</div>
                  {c.readerEndpoint && c.readerEndpoint !== c.endpoint && (
                    <div className="text-[11px] text-fg-subtle font-mono selectable">reader: {c.readerEndpoint}</div>
                  )}
                </div>
                <div className="flex gap-1">
                  {c.endpoint && (
                    <button
                      className="btn-secondary"
                      onClick={() => openTunnel(`${name} (writer)`, c.endpoint!, c.port, 5432)}
                    >
                      <Network size={12} /> Writer
                    </button>
                  )}
                  {c.readerEndpoint && (
                    <button
                      className="btn-secondary"
                      onClick={() => openTunnel(`${name} (reader)`, c.readerEndpoint!, c.port, 5432)}
                    >
                      <Network size={12} /> Reader
                    </button>
                  )}
                </div>
              </div>
            );
          })}
          {showEmpty('rds', rds.length) && <Empty />}
        </Section>

        <Section
          title="RDS instances"
          Icon={Database}
          count={rdsInstances.length}
          error={sectionErrors.rdsInstances}
        >
          {rdsInstances.map((i) => (
            <div key={i.labelKey} className="card p-3 flex items-center gap-3">
              <div className="flex-1 min-w-0">
                <LabelTitle labelKey={i.labelKey} identifier={i.identifier} labels={labels} onSave={saveLabel} />
                <div className="text-xs text-fg-subtle selectable truncate">
                  {i.engine} · {i.status}
                  {i.instanceClass ? ` · ${i.instanceClass}` : ''} · :{i.port}
                </div>
                <div className="text-[11px] text-fg-subtle font-mono selectable">{i.endpoint}</div>
              </div>
              {i.endpoint && (
                <button
                  className="btn-secondary"
                  onClick={() =>
                    openTunnel(nameFor(i.labelKey, i.identifier), i.endpoint!, i.port, localDefault(i.port))
                  }
                >
                  <Network size={12} /> Tunnel
                </button>
              )}
            </div>
          ))}
          {showEmpty('rdsInstances', rdsInstances.length) && <Empty hint="No standalone instances (cluster members are reached via the cluster endpoints above)." />}
        </Section>

        <Section title="RDS Proxy" Icon={Shuffle} count={proxies.length} error={sectionErrors.proxies}>
          {proxies.map((p) => (
            <div key={p.name} className="card p-3">
              <div className="font-medium text-sm">{p.name}</div>
              <div className="text-xs text-fg-subtle selectable">
                {p.engineFamily} · {p.status} · :{p.port}
              </div>
              <div className="mt-2 space-y-1.5">
                {p.endpoints.map((ep) => (
                  <div key={ep.labelKey} className="flex items-center gap-3 border-t border-border-muted pt-1.5">
                    <div className="flex-1 min-w-0">
                      <LabelTitle
                        labelKey={ep.labelKey}
                        identifier={ep.isDefault ? `${ep.name} (default)` : ep.name}
                        labels={labels}
                        onSave={saveLabel}
                        small
                      />
                      <div className="text-[11px] text-fg-subtle">
                        {ep.role === 'READ_ONLY' ? 'read-only' : 'read/write'}
                        {ep.status ? ` · ${ep.status}` : ''}
                      </div>
                      <div className="text-[11px] text-fg-subtle font-mono selectable truncate">{ep.host}</div>
                    </div>
                    <button
                      className="btn-secondary"
                      onClick={() =>
                        openTunnel(
                          labels[ep.labelKey] ?? `${p.name} (${ep.isDefault ? 'proxy' : ep.name})`,
                          ep.host,
                          p.port,
                          localDefault(p.port),
                        )
                      }
                    >
                      <Network size={12} /> Tunnel
                    </button>
                  </div>
                ))}
              </div>
            </div>
          ))}
          {showEmpty('proxies', proxies.length) && <Empty />}
        </Section>

        <Section title="ElastiCache (Redis)" Icon={Database} count={redis.length} error={sectionErrors.redis}>
          {redis.map((n) => {
            const id = n.cacheNodeId ? `${n.cacheClusterId} / ${n.cacheNodeId}` : n.cacheClusterId;
            return (
              <div key={n.labelKey} className="card p-3 flex items-center gap-3">
                <div className="flex-1 min-w-0">
                  <LabelTitle labelKey={n.labelKey} identifier={id} labels={labels} onSave={saveLabel} />
                  <div className="text-xs text-fg-subtle">{n.engine} · {n.status} · :{n.port}</div>
                  <div className="text-[11px] text-fg-subtle font-mono selectable">{n.endpoint}</div>
                </div>
                {n.endpoint && (
                  <button
                    className="btn-secondary"
                    onClick={() => openTunnel(nameFor(n.labelKey, n.cacheClusterId), n.endpoint!, n.port, 6380)}
                  >
                    <Network size={12} /> Tunnel
                  </button>
                )}
              </div>
            );
          })}
          {showEmpty('redis', redis.length) && <Empty />}
        </Section>

        <Section title="Redshift" Icon={Warehouse} count={redshift.length} error={sectionErrors.redshift}>
          {redshift.map((c) => (
            <div key={c.labelKey} className="card p-3 flex items-center gap-3">
              <div className="flex-1 min-w-0">
                <LabelTitle labelKey={c.labelKey} identifier={c.identifier} labels={labels} onSave={saveLabel} />
                <div className="text-xs text-fg-subtle selectable truncate">
                  {c.kind === 'serverless' ? 'serverless' : `${c.nodeType ?? 'provisioned'} × ${c.numberOfNodes ?? 1}`} · {c.status} · :{c.port}
                </div>
                <div className="text-[11px] text-fg-subtle font-mono selectable">{c.endpoint}</div>
              </div>
              {c.endpoint && (
                <button
                  className="btn-secondary"
                  onClick={() =>
                    openTunnel(nameFor(c.labelKey, c.identifier), c.endpoint!, c.port, localDefault(c.port))
                  }
                >
                  <Network size={12} /> Tunnel
                </button>
              )}
            </div>
          ))}
          {showEmpty('redshift', redshift.length) && <Empty />}
        </Section>

        <Section title="Amazon MQ" Icon={MessageSquare} count={brokers.length} error={sectionErrors.mq}>
          {brokers.map((b) => {
            const name = nameFor(b.labelKey, b.name);
            return (
              <div key={b.labelKey} className="card p-3">
                <LabelTitle labelKey={b.labelKey} identifier={b.name} labels={labels} onSave={saveLabel} />
                <div className="text-xs text-fg-subtle selectable">
                  {b.engineType}
                  {b.engineVersion ? ` ${b.engineVersion}` : ''} · {b.state}
                  {b.deploymentMode ? ` · ${b.deploymentMode.toLowerCase().replace(/_/g, ' ')}` : ''}
                  {b.publiclyAccessible ? ' · public' : ''}
                </div>
                {b.instances.map((inst, idx) => (
                  <div key={idx} className="mt-2 border-t border-border-muted pt-1.5">
                    {b.instances.length > 1 && (
                      <div className="text-[11px] text-fg-subtle mb-1">
                        Instance {idx + 1}
                        {inst.ipAddress ? ` · ${inst.ipAddress}` : ''}
                      </div>
                    )}
                    <div className="text-[11px] text-fg-subtle font-mono selectable truncate mb-1">
                      {inst.endpoints[0]?.host}
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {inst.endpoints.map((ep) => (
                        <button
                          key={ep.url}
                          className="btn-secondary"
                          title={ep.url}
                          onClick={() =>
                            openTunnel(
                              `${name} ${ep.console ? 'console' : ep.protocol}${b.instances.length > 1 ? ` #${idx + 1}` : ''}`,
                              ep.host,
                              ep.port,
                              localDefault(ep.port),
                            )
                          }
                        >
                          <Network size={12} /> {ep.console ? 'console' : ep.protocol} :{ep.port}
                        </button>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            );
          })}
          {showEmpty('mq', brokers.length) && <Empty />}
        </Section>
      </div>

      {error && (
        <div className="border-t border-err/30 bg-err/10 text-err text-xs px-4 py-3 selectable whitespace-pre-wrap break-words font-mono">
          {error}
        </div>
      )}

      {tunnelTarget && (
        <TunnelDialog
          target={tunnelTarget}
          bastions={bastions}
          onClose={() => setTunnelTarget(null)}
        />
      )}
    </>
  );
}

/**
 * Resource title with an inline-editable custom label. With a label set, the
 * label is the title and the AWS identifier moves to a muted second line.
 */
function LabelTitle({
  labelKey,
  identifier,
  labels,
  onSave,
  small,
}: {
  labelKey: string;
  identifier: string;
  labels: Record<string, string>;
  onSave: (key: string, value: string) => Promise<void>;
  small?: boolean;
}): JSX.Element {
  const label = labels[labelKey];
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (editing) inputRef.current?.focus();
  }, [editing]);

  function begin(): void {
    setDraft(label ?? '');
    setEditing(true);
  }
  function commit(): void {
    setEditing(false);
    if ((draft.trim() || undefined) !== label) void onSave(labelKey, draft);
  }

  if (editing) {
    return (
      <div className="flex items-center gap-1 mb-0.5">
        <input
          ref={inputRef}
          className="input !py-0.5 !text-xs max-w-xs"
          value={draft}
          placeholder={`Label for ${identifier} (empty to clear)`}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commit();
            if (e.key === 'Escape') setEditing(false);
          }}
        />
        <button className="btn-icon !w-6 !h-6" title="Save label" onClick={commit}>
          <Check size={12} />
        </button>
        <button className="btn-icon !w-6 !h-6" title="Cancel" onClick={() => setEditing(false)}>
          <X size={12} />
        </button>
      </div>
    );
  }

  return (
    <div className="group">
      <div className="flex items-center gap-1 min-w-0">
        <span className={`font-medium truncate ${small ? 'text-xs' : 'text-sm'}`}>{label ?? identifier}</span>
        <button
          className="text-fg-subtle hover:text-fg opacity-0 group-hover:opacity-100 focus:opacity-100 transition-opacity shrink-0"
          title={label ? 'Edit label' : 'Add label'}
          onClick={begin}
        >
          <Pencil size={11} />
        </button>
      </div>
      {label && <div className="text-[11px] text-fg-subtle font-mono selectable truncate">{identifier}</div>}
    </div>
  );
}

function Section({
  title,
  Icon,
  count,
  error,
  children,
}: {
  title: string;
  Icon: typeof Database;
  count: number;
  error?: string;
  children: React.ReactNode;
}): JSX.Element {
  return (
    <section>
      <div className="flex items-center gap-2 mb-2 text-fg-muted">
        <Icon size={14} className="text-fg-subtle" />
        <h3 className="text-sm font-semibold">{title}</h3>
        <span className="text-xs text-fg-subtle">({count})</span>
      </div>
      <div className="grid gap-2">
        {children}
        {error && (
          <div className="text-xs px-3 py-2 bg-err/10 border border-err/30 rounded text-err selectable whitespace-pre-wrap break-words">
            {error}
          </div>
        )}
      </div>
    </section>
  );
}

function Empty({ hint }: { hint?: string }): JSX.Element {
  return <div className="text-xs text-fg-subtle px-3 py-3">{hint ?? 'None found in this region.'}</div>;
}
