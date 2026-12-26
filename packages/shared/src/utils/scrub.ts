// What a crash report may not carry off the device or server. Choply has
// capability links (recipe shares, channel and community invites, signed audio
// URLs): anyone holding the token gets in, so it must never reach Sentry.

const PATH_TOKEN = /(\/(?:join|join-channel|preview|share-links|r)\/)[^/?#\s"'\\]+/g;
const QUERY_TOKEN = /([?&](?:token|code|invite|key|secret)=)[^&#\s"'\\]+/gi;

// Database errors append every value bound to the failed query (recipe text,
// emails) to their message.
const QUERY_PARAMS = /(\nparams: )[\s\S]*/;

export function redactTokens(text: string): string {
  return text
    .replace(QUERY_PARAMS, '$1[redacted]')
    .replace(PATH_TOKEN, '$1[redacted]')
    .replace(QUERY_TOKEN, '$1[redacted]');
}

/** Request fields that carry recipe content, session tokens or vault material. */
const REQUEST_SECRETS = ['data', 'cookies', 'headers', 'query_string'];

function clean(value: unknown, seen: Map<object, unknown>): unknown {
  if (typeof value === 'string') return redactTokens(value);
  if (!value || typeof value !== 'object') return value;
  const known = seen.get(value);
  if (known) return known;
  if (Array.isArray(value)) {
    const list: unknown[] = [];
    seen.set(value, list);
    for (const item of value) list.push(clean(item, seen));
    return list;
  }
  // Class instances (the SDK's own scopes and spans) are passed through whole.
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) return value;
  const copy: Record<string, unknown> = {};
  seen.set(value, copy);
  for (const [key, item] of Object.entries(value)) {
    copy[key] = key === 'sdkProcessingMetadata' ? item : clean(item, seen);
  }
  return copy;
}

/** For Sentry's beforeSend, beforeSendTransaction and beforeBreadcrumb. Returns
 *  a copy, so app objects referenced by a breadcrumb are never altered. */
export function scrubEvent<T>(event: T): T {
  const copy = clean(event, new Map()) as T & { request?: Record<string, unknown> };
  if (copy?.request) for (const key of REQUEST_SECRETS) delete copy.request[key];
  return copy;
}
