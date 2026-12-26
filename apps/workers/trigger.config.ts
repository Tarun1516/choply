// Trigger.dev project config (v4). `trigger dev` deploys the ./trigger dir.
import { defineConfig, type TriggerConfig } from '@trigger.dev/sdk/v3';

export const config: TriggerConfig = {
  project: process.env.TRIGGER_PROJECT_ID ?? 'choply-local',
  dirs: ['./trigger'],
  maxDuration: 300,
  retries: {
    enabledInDev: true,
    default: { maxAttempts: 3, minTimeoutInMs: 5_000, maxTimeoutInMs: 60_000, factor: 2 },
  },
  build: {
    extensions: [
      {
        // The import pipeline shells out to yt-dlp to fetch a shared video.
        name: 'yt-dlp',
        onBuildComplete: async (context) => {
          if (context.target !== 'deploy') return;
          context.addLayer({
            id: 'yt-dlp',
            image: {
              pkgs: ['ffmpeg', 'curl', 'python3'],
              instructions: [
                'RUN curl -fL https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp -o /usr/local/bin/yt-dlp && chmod +x /usr/local/bin/yt-dlp',
              ],
            },
          });
        },
      },
    ],
  },
};

export default defineConfig(config);
