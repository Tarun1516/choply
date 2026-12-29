// Runs hourly so a routine fires in the hour its cook chose. No model call.
import { schedules } from '@trigger.dev/sdk/v3';
import { db } from './_db';
import { enqueueNotification } from '../bullmq/queues';
import { runDueRoutines } from '../src/lib/automations';

export const automations = schedules.task({
  id: 'automations',
  machine: 'small-1x',
  cron: '5 * * * *',
  run: async () => {
    const result = await runDueRoutines(db());
    if (result.inboxIds.length > 0) {
      await enqueueNotification({ event: 'automation_ready', inboxIds: result.inboxIds });
    }
    return { due: result.due, cards: result.cards, notified: result.inboxIds.length };
  },
});
