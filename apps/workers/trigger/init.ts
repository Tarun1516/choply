// Loaded by Trigger.dev before any task runs: one hook reports every job that
// fails for good (after its retries), so no job has to do it itself.
import { tasks } from '@trigger.dev/sdk';
import { initWorkerSentry, captureWorkerError, flushWorkerSentry } from '../src/lib/sentry';

tasks.onFailure(async ({ error, ctx }) => {
  await initWorkerSentry();
  captureWorkerError(error, { task: ctx.task.id, runId: ctx.run.id });
  await flushWorkerSentry();
});
