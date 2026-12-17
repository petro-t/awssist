import { EC2Client } from '@aws-sdk/client-ec2';
import { ECSClient } from '@aws-sdk/client-ecs';
import { ECRClient } from '@aws-sdk/client-ecr';
import { ElastiCacheClient } from '@aws-sdk/client-elasticache';
import { MqClient } from '@aws-sdk/client-mq';
import { RDSClient } from '@aws-sdk/client-rds';
import { RedshiftClient } from '@aws-sdk/client-redshift';
import { RedshiftServerlessClient } from '@aws-sdk/client-redshift-serverless';
import { STSClient } from '@aws-sdk/client-sts';
import { SSOClient } from '@aws-sdk/client-sso';
import { makeCredentialsProvider } from './credentials';

function creds(profile: string) {
  return makeCredentialsProvider(profile);
}

export function ec2(profile: string, region: string): EC2Client {
  return new EC2Client({ region, credentials: creds(profile) });
}

export function ecs(profile: string, region: string): ECSClient {
  return new ECSClient({ region, credentials: creds(profile) });
}

export function ecr(profile: string, region: string): ECRClient {
  return new ECRClient({ region, credentials: creds(profile) });
}

export function elasticache(profile: string, region: string): ElastiCacheClient {
  return new ElastiCacheClient({ region, credentials: creds(profile) });
}

export function rds(profile: string, region: string): RDSClient {
  return new RDSClient({ region, credentials: creds(profile) });
}

export function redshift(profile: string, region: string): RedshiftClient {
  return new RedshiftClient({ region, credentials: creds(profile) });
}

export function redshiftServerless(profile: string, region: string): RedshiftServerlessClient {
  return new RedshiftServerlessClient({ region, credentials: creds(profile) });
}

export function mq(profile: string, region: string): MqClient {
  return new MqClient({ region, credentials: creds(profile) });
}

export function sts(profile: string, region: string): STSClient {
  return new STSClient({ region, credentials: creds(profile) });
}

export function sso(profile: string, region: string): SSOClient {
  return new SSOClient({ region, credentials: creds(profile) });
}
