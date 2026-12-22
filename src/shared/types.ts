// IPC contract shared between main and renderer.

export type ProfileKind = 'sso' | 'static' | 'role' | 'process' | 'unknown';

export interface SsoSessionConfig {
  name: string;
  ssoStartUrl: string;
  ssoRegion: string;
  ssoRegistrationScopes?: string;
}

export interface Profile {
  name: string;
  kind: ProfileKind;
  region?: string;
  output?: string;
  // Display label stored in ~/.aws/awssist.json (not in ~/.aws/config).
  alias?: string;
  // SSO
  ssoSession?: string;
  ssoAccountId?: string;
  ssoRoleName?: string;
  ssoStartUrl?: string;
  ssoRegion?: string;
  // Role chaining
  sourceProfile?: string;
  roleArn?: string;
  mfaSerial?: string;
  externalId?: string;
  // Process credentials
  credentialProcess?: string;
  // Static IAM-user credentials. Only carried on create; the values land in
  // ~/.aws/credentials and are never read back into Profile.
  accessKeyId?: string;
  secretAccessKey?: string;
}

export interface SessionState {
  profile: string;
  accessKeyId: string;
  /**
   * ISO expiry. Optional because sessions rehydrated from ~/.aws/credentials
   * at startup have no expiry recorded on disk — only the access/secret/token
   * tuple. The Sessions tab renders an em-dash when this is absent.
   */
  expiresAt?: string;
  accountId?: string;
  arn?: string;
  region?: string;
}

export interface SsoLoginStatus {
  profile: string;
  loggedIn: boolean;
  expiresAt?: string;
}

export interface SsoSessionStatus {
  session: string;
  loggedIn: boolean;
  expiresAt?: string;
}

export interface SsoAccountRole {
  accountId: string;
  accountName?: string;
  accountEmail?: string;
  roleName: string;
}

export interface SsoDeviceAuth {
  verificationUriComplete: string;
  userCode: string;
  expiresAt: string;
  pollKey: string;
}

export interface RemoveSsoSessionResult {
  /** Profiles that referenced the session and were removed with it. */
  removedProfiles: string[];
  /** Profiles that referenced the session and were left in ~/.aws/config. */
  keptProfiles: string[];
}

export interface ImportSelection {
  accountId: string;
  accountName?: string;
  roleName: string;
  profileName: string;
  region: string;
}

export interface EcsClusterRef {
  arn: string;
  name: string;
}

export interface EcsServiceRef {
  arn: string;
  name: string;
  cluster: string;
  desiredCount: number;
  runningCount: number;
  status: string;
}

export interface EcsTaskRef {
  arn: string;
  taskId: string;
  cluster: string;
  serviceName?: string;
  lastStatus: string;
  desiredStatus: string;
  startedAt?: string;
  containers: EcsContainerRef[];
}

export interface EcsContainerRef {
  name: string;
  image?: string;
  lastStatus?: string;
}

// Every resource on the Resources tab carries a `labelKey` — a stable id
// (the ARN where AWS provides one) under which the user's custom label is
// stored in ~/.aws/awssist.json.

export interface RdsClusterRef {
  identifier: string;
  engine: string;
  status: string;
  endpoint?: string;
  readerEndpoint?: string;
  port: number;
  labelKey: string;
}

/** Standalone RDS DB instance (not part of an Aurora/Multi-AZ cluster). */
export interface RdsInstanceRef {
  identifier: string;
  engine: string;
  status: string;
  instanceClass?: string;
  endpoint?: string;
  port: number;
  labelKey: string;
}

export interface RdsProxyEndpointRef {
  name: string;
  host: string;
  /** READ_WRITE or READ_ONLY. */
  role: string;
  status: string;
  isDefault: boolean;
  labelKey: string;
}

export interface RdsProxyRef {
  name: string;
  engineFamily: string;
  status: string;
  port: number;
  endpoints: RdsProxyEndpointRef[];
}

export interface ElastiCacheNodeRef {
  cacheClusterId: string;
  cacheNodeId?: string;
  engine: string;
  status: string;
  endpoint?: string;
  port: number;
  subnetGroup?: string;
  labelKey: string;
}

export interface RedshiftRef {
  identifier: string;
  kind: 'provisioned' | 'serverless';
  status: string;
  endpoint?: string;
  port: number;
  nodeType?: string;
  numberOfNodes?: number;
  labelKey: string;
}

export interface MqEndpointRef {
  /** URL scheme as AWS reports it (amqps, ssl, mqtt+ssl, wss, https …). */
  protocol: string;
  host: string;
  port: number;
  url: string;
  /** True for the web console endpoint. */
  console?: boolean;
}

export interface MqBrokerRef {
  brokerId: string;
  name: string;
  engineType: string;
  engineVersion?: string;
  state: string;
  deploymentMode?: string;
  publiclyAccessible?: boolean;
  /** One entry per broker instance (active/standby or cluster nodes). */
  instances: { ipAddress?: string; endpoints: MqEndpointRef[] }[];
  labelKey: string;
}

export interface EcrRepositoryRef {
  name: string;
  arn: string;
  registryId: string;
  uri: string;
  createdAt?: string;
  tagMutability?: string;
  scanOnPush?: boolean;
  encryptionType?: string;
}

export interface EcrImageRef {
  digest: string;
  tags: string[];
  pushedAt?: string;
  sizeBytes?: number;
  manifestMediaType?: string;
}

export interface Ec2InstanceRef {
  instanceId: string;
  name?: string;
  state: string;
  tags: Record<string, string>;
  privateIp?: string;
  publicIp?: string;
  instanceType?: string;
  platform?: string;
  availabilityZone?: string;
  launchTime?: string;
  imageId?: string;
}

export interface TunnelRequest {
  profile: string;
  region: string;
  bastionInstanceId: string;
  targetHost: string;
  remotePort: number;
  localPort: number;
  label: string; // Human-readable name shown in UI
}

export interface TunnelStatus {
  id: string;
  label: string;
  profile: string;
  region: string;
  bastionInstanceId: string;
  targetHost: string;
  remotePort: number;
  localPort: number;
  pid?: number;
  state: 'starting' | 'running' | 'stopped' | 'error';
  startedAt?: string;
  error?: string;
}

export interface ExecRequest {
  profile: string;
  region: string;
  cluster: string;
  task: string;
  container: string;
  command?: string;
}

// API surface exposed to renderer via contextBridge.
export interface AwssistApi {
  // Profiles & config
  listProfiles(): Promise<{ profiles: Profile[]; ssoSessions: SsoSessionConfig[] }>;
  addSsoSession(session: SsoSessionConfig): Promise<void>;
  addProfile(profile: Profile): Promise<void>;
  removeProfile(name: string): Promise<void>;
  /** Remove several profiles at once; backs up ~/.aws/config first. */
  removeProfiles(names: string[]): Promise<void>;
  removeSsoSession(name: string, opts?: { removeProfiles?: boolean }): Promise<RemoveSsoSessionResult>;

  // Auth
  ssoLogin(profile: string): Promise<{ ok: boolean; message?: string }>;
  ssoStatus(profile: string): Promise<SsoLoginStatus>;
  ssoSessionStatus(session: string): Promise<SsoSessionStatus>;
  ssoSessionDeviceLogin(session: string): Promise<SsoDeviceAuth>;
  ssoSessionPoll(pollKey: string): Promise<{ done: boolean; expiresAt?: string; error?: string }>;
  ssoSessionSignOut(session: string): Promise<void>;
  ssoListAccountsAndRoles(session: string): Promise<SsoAccountRole[]>;
  importSsoProfiles(session: string, selections: ImportSelection[]): Promise<void>;
  startSession(profile: string, writeAsDefault: boolean): Promise<SessionState>;
  endSession(profile: string): Promise<void>;
  activeSessions(): Promise<SessionState[]>;
  openConsole(profile: string): Promise<void>;

  // ECS
  listEcsClusters(profile: string, region: string): Promise<EcsClusterRef[]>;
  listEcsServices(profile: string, region: string, cluster: string): Promise<EcsServiceRef[]>;
  listEcsTasks(profile: string, region: string, cluster: string, service?: string): Promise<EcsTaskRef[]>;

  // ECS Exec — opens shell in the OS-native terminal.
  execInTerminal(req: ExecRequest): Promise<void>;

  // RDS / Redis
  listRdsClusters(profile: string, region: string): Promise<RdsClusterRef[]>;
  listElastiCacheNodes(profile: string, region: string): Promise<ElastiCacheNodeRef[]>;
  listRdsInstances(profile: string, region: string): Promise<RdsInstanceRef[]>;
  listRdsProxies(profile: string, region: string): Promise<RdsProxyRef[]>;
  listRedshift(profile: string, region: string): Promise<RedshiftRef[]>;
  listMqBrokers(profile: string, region: string): Promise<MqBrokerRef[]>;
  listBastions(profile: string, region: string): Promise<Ec2InstanceRef[]>;
  // Custom labels for resources, keyed by RdsClusterRef.labelKey etc.
  listResourceLabels(): Promise<Record<string, string>>;
  setResourceLabel(key: string, label: string | undefined): Promise<void>;
  listEc2Instances(profile: string, region: string): Promise<Ec2InstanceRef[]>;
  ssmStartSession(profile: string, region: string, instanceId: string, name?: string): Promise<void>;

  // ECR
  listEcrRepositories(profile: string, region: string): Promise<EcrRepositoryRef[]>;
  listEcrImages(profile: string, region: string, repositoryName: string): Promise<EcrImageRef[]>;

  // Clipboard
  copyToClipboard(text: string): Promise<void>;

  // Tunnels
  startTunnel(req: TunnelRequest): Promise<TunnelStatus>;
  stopTunnel(id: string): Promise<void>;
  listTunnels(): Promise<TunnelStatus[]>;
  /** Re-run a failed tunnel with the same parameters; returns the new tunnel. */
  retryTunnel(id: string): Promise<TunnelStatus>;
  /** Remove a failed/stopped tunnel from the list. */
  dismissTunnel(id: string): Promise<void>;

  // Events (subscribe)
  onTunnelUpdate(cb: (status: TunnelStatus) => void): () => void;
  onTunnelRemove(cb: (id: string) => void): () => void;
  onSessionUpdate(cb: (sessions: SessionState[]) => void): () => void;
  onMainLog(cb: (entry: { level: 'log' | 'warn' | 'error'; message: string; time: number }) => void): () => void;

  // Misc
  platform(): string;
  checkDeps(): Promise<{ aws: boolean; sessionManagerPlugin: boolean }>;
  whoami(profile: string, region: string): Promise<
    | { ok: true; account?: string; arn?: string; userId?: string }
    | { ok: false; name: string; message: string }
  >;
}
