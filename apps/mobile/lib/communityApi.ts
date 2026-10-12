// Typed creator-directory endpoints for the community API (FR-12.5). Routes
// live on the /channels mount (apps/api/src/routes/community.ts):
//   GET    /channels/creators?limit=N        → page envelope { data: CreatorSummary[] }
//   GET    /channels/creators/:id            → CreatorProfile (flat)
//   POST   /channels/creators/:id/follow     → { following: true, followers }  (201)
//   DELETE /channels/creators/:id/follow     → { following: false, followers }
// The follow POST takes body { userId } which MUST equal the path creator id
// (the server validates this and reads the caller's id from the JWT); a
// self-follow is refused with 400. api.* paths never carry /v1 (baseUrl does).
import { api } from './client';
import { t } from './i18n';

/** Badge ids the API emits; labels ride along but the client localizes via
 *  community.badge_* i18n keys (see creatorBadgeLabel). */
export type CreatorBadgeId = 'master_chef' | 'prolific' | 'home_chef';

export interface CreatorBadge {
  id: CreatorBadgeId;
  label: string;
}

/** Row shape from GET /channels/creators (directory card). */
export interface CreatorSummary {
  id: string;
  displayName: string;
  avatarUrl: string | null;
  cookedCount: number;
  badges: CreatorBadge[];
  isFollowing: boolean;
}

/** Body of GET /channels/creators/:id (profile screen). */
export interface CreatorProfile {
  id: string;
  displayName: string;
  avatarUrl: string | null;
  bio: string | null;
  /** Aggregate cooked-count the badges are derived from (note: the profile
   *  route calls this cookedCountBadge, unlike the list's cookedCount). */
  cookedCountBadge: number;
  badges: CreatorBadge[];
  channelsOwned: Array<{ id: string; name: string }>;
  followers: number;
  /** Count of users this creator follows (not the caller's follow state). */
  following: number;
  isFollowing: boolean;
  isSelf: boolean;
}

export interface FollowResult {
  following: boolean;
  followers: number;
}

/** Directory lists ride the shared page envelope: { data, page }. */
interface PageEnvelope<T> {
  data: T[];
  page?: { nextCursor: string | null; hasMore: boolean };
}

/** Top creators ranked by aggregate cooked-count (server caps limit at 48). */
export function listCreators(limit = 24) {
  return api.get<PageEnvelope<CreatorSummary>>(`/channels/creators?limit=${encodeURIComponent(String(limit))}`);
}

export function fetchCreator(id: string) {
  return api.get<CreatorProfile>(`/channels/creators/${encodeURIComponent(id)}`);
}

/** Follow a creator. The server requires userId === the path id (the follower
 *  identity comes from the caller's JWT), so we echo the creator id back. */
export function followCreator(id: string) {
  return api.post<FollowResult>(`/channels/creators/${encodeURIComponent(id)}/follow`, { userId: id }, `follow-${id}-${Date.now()}`);
}

export function unfollowCreator(id: string) {
  return api.del<FollowResult>(`/channels/creators/${encodeURIComponent(id)}/follow`);
}

/** Localized chip label for a badge id, falling back to the server label for
 *  any badge id this client build doesn't know about yet. */
export function creatorBadgeLabel(badge: CreatorBadge): string {
  switch (badge.id) {
    case 'master_chef':
      return t('community.badge_master_chef');
    case 'prolific':
      return t('community.badge_prolific');
    case 'home_chef':
      return t('community.badge_home_chef');
    default:
      return badge.label;
  }
}

/** True when an unknown error is a 402 ENTITLEMENT_LIMIT from ApiClient
 *  (the caller then opens PaywallSheet, same pattern as recipe/voice.tsx). */
export function isEntitlementError(e: unknown): boolean {
  return Boolean((e as Error & { isEntitlement?: boolean } | null)?.isEntitlement);
}
