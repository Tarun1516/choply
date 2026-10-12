// Trigger.dev project config (v4). `trigger dev` deploys the ./trigger dir.
import type { TriggerConfig } from '@trigger.dev/sdk/v3';

export const config: TriggerConfig = {
  project: process.env.TRIGGER_PROJECT_ID ?? 'choply-local',
  dirs: ['./trigger'],
  maxDuration: 300,
  retries: {
    enabledInDev: true,
    default: { maxAttempts: 3, minTimeoutInMs: 5_000, maxTimeoutInMs: 60_000, factor: 2 },
  },
};
