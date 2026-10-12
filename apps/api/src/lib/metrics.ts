// Server-side analytics for the API. The single implementation now lives in
// @choply/shared (packages/shared/src/utils/analytics.ts) so the API and the
// Trigger.dev workers emit through one catalog-validated path. This module
// re-exports it so existing `../lib/metrics` imports stay valid.
export { trackEvent, type AnalyticsEvent } from '@choply/shared';
