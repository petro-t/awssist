import { ipcMain } from 'electron';
import { DescribeInstancesCommand } from '@aws-sdk/client-ec2';
import {
  DescribeDBClustersCommand,
  DescribeDBInstancesCommand,
  DescribeDBProxiesCommand,
  DescribeDBProxyEndpointsCommand,
  type DBProxy,
  type DBProxyEndpoint,
} from '@aws-sdk/client-rds';
import { DescribeCacheClustersCommand } from '@aws-sdk/client-elasticache';
import { DescribeClustersCommand as DescribeRedshiftClustersCommand } from '@aws-sdk/client-redshift';
import { ListWorkgroupsCommand } from '@aws-sdk/client-redshift-serverless';
import { DescribeBrokerCommand, ListBrokersCommand, type BrokerSummary } from '@aws-sdk/client-mq';
import { ec2, elasticache, mq, rds, redshift, redshiftServerless } from '../aws/client';
import { readResourceLabels, setResourceLabel } from '../aws/aliases';
import type {
  Ec2InstanceRef,
  ElastiCacheNodeRef,
  MqBrokerRef,
  MqEndpointRef,
  RdsClusterRef,
  RdsInstanceRef,
  RdsProxyEndpointRef,
  RdsProxyRef,
  RedshiftRef,
} from '@shared/types';

/** Label key when AWS gives us no ARN: scoped by profile + region. */
function fallbackKey(kind: string, profile: string, region: string, id: string): string {
  return `${kind}:${profile}:${region}:${id}`;
}

/** Drain a Marker/NextToken-paginated API. */
async function paginate<T>(
  fetchPage: (token: string | undefined) => Promise<{ items: T[] | undefined; next: string | undefined }>,
): Promise<T[]> {
  const all: T[] = [];
  let token: string | undefined;
  do {
    const page = await fetchPage(token);
    all.push(...(page.items ?? []));
    token = page.next;
  } while (token);
  return all;
}

async function listRdsClusters(profile: string, region: string): Promise<RdsClusterRef[]> {
  const client = rds(profile, region);
  const clusters = await paginate(async (Marker) => {
    const out = await client.send(new DescribeDBClustersCommand({ Marker }));
    return { items: out.DBClusters, next: out.Marker };
  });
  return clusters.map((c) => ({
    identifier: c.DBClusterIdentifier ?? '',
    engine: c.Engine ?? '',
    status: c.Status ?? '',
    endpoint: c.Endpoint,
    readerEndpoint: c.ReaderEndpoint,
    port: c.Port ?? 5432,
    labelKey: c.DBClusterArn ?? fallbackKey('rds-cluster', profile, region, c.DBClusterIdentifier ?? ''),
  }));
}

/** DB instances that aren't cluster members — those are reached via the cluster endpoints. */
async function listRdsInstances(profile: string, region: string): Promise<RdsInstanceRef[]> {
  const client = rds(profile, region);
  const instances = await paginate(async (Marker) => {
    const out = await client.send(new DescribeDBInstancesCommand({ Marker }));
    return { items: out.DBInstances, next: out.Marker };
  });
  return instances
    .filter((i) => !i.DBClusterIdentifier)
    .map((i) => ({
      identifier: i.DBInstanceIdentifier ?? '',
      engine: i.Engine ?? '',
      status: i.DBInstanceStatus ?? '',
      instanceClass: i.DBInstanceClass,
      endpoint: i.Endpoint?.Address,
      port: i.Endpoint?.Port ?? i.DbInstancePort ?? 5432,
      labelKey: i.DBInstanceArn ?? fallbackKey('rds-instance', profile, region, i.DBInstanceIdentifier ?? ''),
    }));
}

/** RDS Proxy has no port field; it listens on the engine family's default. */
function proxyPort(engineFamily: string | undefined): number {
  switch (engineFamily) {
    case 'MYSQL':
      return 3306;
    case 'SQLSERVER':
      return 1433;
    default:
      return 5432;
  }
}

/** Every RDS Proxy with all of its endpoints (default read/write + custom ones). */
async function listRdsProxies(profile: string, region: string): Promise<RdsProxyRef[]> {
  const client = rds(profile, region);
  const [proxies, endpoints] = await Promise.all([
    paginate<DBProxy>(async (Marker) => {
      const out = await client.send(new DescribeDBProxiesCommand({ Marker }));
      return { items: out.DBProxies, next: out.Marker };
    }),
    paginate<DBProxyEndpoint>(async (Marker) => {
      const out = await client.send(new DescribeDBProxyEndpointsCommand({ Marker }));
      return { items: out.DBProxyEndpoints, next: out.Marker };
    }),
  ]);
  return proxies.map((p) => {
    const name = p.DBProxyName ?? '';
    const eps: RdsProxyEndpointRef[] = endpoints
      .filter((e) => e.DBProxyName === name && e.Endpoint)
      .map((e) => ({
        name: e.DBProxyEndpointName ?? (e.IsDefault ? 'default' : ''),
        host: e.Endpoint!,
        role: e.TargetRole ?? 'READ_WRITE',
        status: e.Status ?? '',
        isDefault: e.IsDefault ?? false,
        labelKey:
          e.DBProxyEndpointArn ??
          (e.IsDefault ? p.DBProxyArn : undefined) ??
          fallbackKey('rds-proxy-endpoint', profile, region, `${name}/${e.DBProxyEndpointName ?? ''}`),
      }));
    // The default endpoint is normally listed too, but don't rely on it.
    if (p.Endpoint && !eps.some((e) => e.host === p.Endpoint)) {
      eps.unshift({
        name: 'default',
        host: p.Endpoint,
        role: 'READ_WRITE',
        status: p.Status ?? '',
        isDefault: true,
        labelKey: p.DBProxyArn ?? fallbackKey('rds-proxy', profile, region, name),
      });
    }
    eps.sort((a, b) => Number(b.isDefault) - Number(a.isDefault) || a.name.localeCompare(b.name));
    return {
      name,
      engineFamily: p.EngineFamily ?? '',
      status: p.Status ?? '',
      port: proxyPort(p.EngineFamily),
      endpoints: eps,
    };
  });
}

async function listElastiCacheNodes(profile: string, region: string): Promise<ElastiCacheNodeRef[]> {
  const client = elasticache(profile, region);
  const clusters = await paginate(async (Marker) => {
    const out = await client.send(new DescribeCacheClustersCommand({ ShowCacheNodeInfo: true, Marker }));
    return { items: out.CacheClusters, next: out.Marker };
  });
  const result: ElastiCacheNodeRef[] = [];
  for (const cluster of clusters) {
    const clusterId = cluster.CacheClusterId ?? '';
    for (const node of cluster.CacheNodes ?? []) {
      const base = cluster.ARN ?? fallbackKey('elasticache', profile, region, clusterId);
      result.push({
        cacheClusterId: clusterId,
        cacheNodeId: node.CacheNodeId,
        engine: cluster.Engine ?? '',
        status: cluster.CacheClusterStatus ?? '',
        endpoint: node.Endpoint?.Address,
        port: node.Endpoint?.Port ?? 6379,
        subnetGroup: cluster.CacheSubnetGroupName,
        labelKey: `${base}#${node.CacheNodeId ?? node.Endpoint?.Address ?? ''}`,
      });
    }
  }
  return result;
}

/** Provisioned Redshift clusters plus Redshift Serverless workgroups. */
async function listRedshift(profile: string, region: string): Promise<RedshiftRef[]> {
  const provisioned = (async (): Promise<RedshiftRef[]> => {
    const client = redshift(profile, region);
    const clusters = await paginate(async (Marker) => {
      const out = await client.send(new DescribeRedshiftClustersCommand({ Marker }));
      return { items: out.Clusters, next: out.Marker };
    });
    return clusters.map((c) => ({
      identifier: c.ClusterIdentifier ?? '',
      kind: 'provisioned' as const,
      status: c.ClusterStatus ?? '',
      endpoint: c.Endpoint?.Address,
      port: c.Endpoint?.Port ?? 5439,
      nodeType: c.NodeType,
      numberOfNodes: c.NumberOfNodes,
      labelKey: c.ClusterNamespaceArn
        ? `${c.ClusterNamespaceArn}#${c.ClusterIdentifier ?? ''}`
        : fallbackKey('redshift', profile, region, c.ClusterIdentifier ?? ''),
    }));
  })();
  const serverless = (async (): Promise<RedshiftRef[]> => {
    const client = redshiftServerless(profile, region);
    const groups = await paginate(async (nextToken) => {
      const out = await client.send(new ListWorkgroupsCommand({ nextToken }));
      return { items: out.workgroups, next: out.nextToken };
    });
    return groups.map((w) => ({
      identifier: w.workgroupName ?? '',
      kind: 'serverless' as const,
      status: w.status ?? '',
      endpoint: w.endpoint?.address,
      port: w.endpoint?.port ?? w.port ?? 5439,
      labelKey: w.workgroupArn ?? fallbackKey('redshift-serverless', profile, region, w.workgroupName ?? ''),
    }));
  })();
  // Serverless isn't offered in every region; don't let it hide provisioned clusters.
  const [p, s] = await Promise.allSettled([provisioned, serverless]);
  if (p.status === 'rejected' && s.status === 'rejected') throw p.reason;
  return [...(p.status === 'fulfilled' ? p.value : []), ...(s.status === 'fulfilled' ? s.value : [])];
}

const MQ_DEFAULT_PORTS: Record<string, number> = {
  https: 443,
  wss: 443,
  amqps: 5671,
  'amqp+ssl': 5671,
  ssl: 61617,
  'stomp+ssl': 61614,
  'mqtt+ssl': 8883,
};

function parseMqEndpoint(url: string, isConsole = false): MqEndpointRef | null {
  try {
    const u = new URL(url);
    const protocol = u.protocol.replace(/:$/, '');
    const port = u.port ? Number(u.port) : MQ_DEFAULT_PORTS[protocol];
    if (!u.hostname || !port) return null;
    return { protocol, host: u.hostname, port, url, console: isConsole || undefined };
  } catch {
    return null;
  }
}

/** Amazon MQ brokers (ActiveMQ + RabbitMQ) with every instance's endpoints. */
async function listMqBrokers(profile: string, region: string): Promise<MqBrokerRef[]> {
  const client = mq(profile, region);
  const summaries = await paginate<BrokerSummary>(async (NextToken) => {
    const out = await client.send(new ListBrokersCommand({ NextToken, MaxResults: 100 }));
    return { items: out.BrokerSummaries, next: out.NextToken };
  });
  return Promise.all(
    summaries.map(async (b): Promise<MqBrokerRef> => {
      const d = await client.send(new DescribeBrokerCommand({ BrokerId: b.BrokerId }));
      const instances = (d.BrokerInstances ?? []).map((i) => {
        const seen = new Set<string>();
        const endpoints: MqEndpointRef[] = [];
        const add = (ep: MqEndpointRef | null): void => {
          if (ep && !seen.has(ep.url)) {
            seen.add(ep.url);
            endpoints.push(ep);
          }
        };
        for (const url of i.Endpoints ?? []) add(parseMqEndpoint(url));
        if (i.ConsoleURL) add(parseMqEndpoint(i.ConsoleURL, true));
        return { ipAddress: i.IpAddress, endpoints };
      });
      return {
        brokerId: b.BrokerId ?? '',
        name: d.BrokerName ?? b.BrokerName ?? b.BrokerId ?? '',
        engineType: d.EngineType ?? b.EngineType ?? '',
        engineVersion: d.EngineVersion,
        state: d.BrokerState ?? b.BrokerState ?? '',
        deploymentMode: d.DeploymentMode ?? b.DeploymentMode,
        publiclyAccessible: d.PubliclyAccessible,
        instances,
        labelKey: b.BrokerArn ?? fallbackKey('mq', profile, region, b.BrokerId ?? ''),
      };
    }),
  );
}

function toRef(inst: {
  InstanceId?: string;
  State?: { Name?: string };
  Tags?: Array<{ Key?: string; Value?: string }>;
  PrivateIpAddress?: string;
  PublicIpAddress?: string;
  InstanceType?: string;
  PlatformDetails?: string;
  Placement?: { AvailabilityZone?: string };
  LaunchTime?: Date;
  ImageId?: string;
}): Ec2InstanceRef {
  const tags: Record<string, string> = {};
  for (const t of inst.Tags ?? []) if (t.Key && t.Value) tags[t.Key] = t.Value;
  return {
    instanceId: inst.InstanceId ?? '',
    name: tags.Name,
    state: inst.State?.Name ?? '',
    tags,
    privateIp: inst.PrivateIpAddress,
    publicIp: inst.PublicIpAddress,
    instanceType: inst.InstanceType,
    platform: inst.PlatformDetails,
    availabilityZone: inst.Placement?.AvailabilityZone,
    launchTime: inst.LaunchTime ? new Date(inst.LaunchTime).toISOString() : undefined,
    imageId: inst.ImageId,
  };
}

async function listBastions(profile: string, region: string): Promise<Ec2InstanceRef[]> {
  const client = ec2(profile, region);
  // Heuristic: instances whose Name tag contains "bastion" and which are running.
  const out = await client.send(
    new DescribeInstancesCommand({
      Filters: [
        { Name: 'tag:Name', Values: ['*bastion*'] },
        { Name: 'instance-state-name', Values: ['running'] },
      ],
    }),
  );
  const result: Ec2InstanceRef[] = [];
  for (const res of out.Reservations ?? []) {
    for (const inst of res.Instances ?? []) result.push(toRef(inst));
  }
  return result;
}

async function listEc2Instances(profile: string, region: string): Promise<Ec2InstanceRef[]> {
  const client = ec2(profile, region);
  const out = await client.send(
    new DescribeInstancesCommand({
      Filters: [
        // Exclude terminated/shutting-down; keep running + stopped + stopping + pending.
        { Name: 'instance-state-name', Values: ['pending', 'running', 'stopping', 'stopped'] },
      ],
    }),
  );
  const result: Ec2InstanceRef[] = [];
  for (const res of out.Reservations ?? []) {
    for (const inst of res.Instances ?? []) result.push(toRef(inst));
  }
  // Running first, then by Name tag (or instance id)
  const stateOrder = (s: string): number => (s === 'running' ? 0 : s === 'pending' ? 1 : s === 'stopping' ? 2 : 3);
  return result.sort((a, b) => {
    const sd = stateOrder(a.state) - stateOrder(b.state);
    if (sd !== 0) return sd;
    return (a.name ?? a.instanceId).localeCompare(b.name ?? b.instanceId);
  });
}

export function registerResourceHandlers(): void {
  ipcMain.handle('rds:listClusters', (_e, p, r) => listRdsClusters(p, r));
  ipcMain.handle('rds:listInstances', (_e, p, r) => listRdsInstances(p, r));
  ipcMain.handle('rds:listProxies', (_e, p, r) => listRdsProxies(p, r));
  ipcMain.handle('elasticache:listNodes', (_e, p, r) => listElastiCacheNodes(p, r));
  ipcMain.handle('redshift:list', (_e, p, r) => listRedshift(p, r));
  ipcMain.handle('mq:listBrokers', (_e, p, r) => listMqBrokers(p, r));
  ipcMain.handle('labels:list', () => readResourceLabels());
  ipcMain.handle('labels:set', (_e, key: string, label: string | undefined) => setResourceLabel(key, label));
  ipcMain.handle('ec2:listBastions', (_e, p, r) => listBastions(p, r));
  ipcMain.handle('ec2:listInstances', (_e, p, r) => listEc2Instances(p, r));
}
