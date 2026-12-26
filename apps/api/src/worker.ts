// The Cloudflare entry point (wrangler.toml `main`): the app, wrapped so
// errors reach Sentry. Tests and the local stack import ./index directly.
import { withSentry } from '@sentry/cloudflare';
import app from './index';
import { sentryOptions } from './lib/sentry';
import type { Env } from './env';

export default withSentry((env: Env) => sentryOptions(env), app);
