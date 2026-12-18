// Trust-level rules (Discourse TL0-TL4 adapted) for community members.
//
// Pure functions so the thresholds are testable without Trigger.dev or a DB.
// The nightly sweep (moderation.job.ts) feeds them real activity counts and
// writes the resulting level to community_members.trust_level, which the API
// then enforces (TL0 posting cap, invite permissions, …).
//
// What each level means in Choply:
//   TL0  new          capped posts, no invites
//   TL1  basic        normal posting            (read a little)
//   TL2  member       can create invite links   (read + replied a while)
//   TL3  regular      higher limits, can pin    (sustained activity)
//   TL4  leader       staff promotion only      (never automatic)

export interface TrustActivity {
  /** Distinct days this member was active in the community. */
  daysActive: number;
  /** Posts + replies read. */
  postsRead: number;
  /** Messages written in the community. */
  postsWritten: number;
  /** Replies written in different channels/topics. */
  topicsReplied: number;
  /** Likes/reactions received. */
  likesReceived: number;
  /** Likes/reactions given. */
  likesGiven: number;
  /** Confirmed spam/abuse flags against this member. */
  flagsAgainst: number;
}

export interface TrustThreshold {
  daysActive: number;
  postsRead: number;
  postsWritten: number;
  topicsReplied: number;
  likesReceived: number;
  likesGiven: number;
}

export const TRUST_THRESHOLDS: Record<'tl1' | 'tl2' | 'tl3', TrustThreshold> = {
  tl1: { daysActive: 1, postsRead: 30, postsWritten: 0, topicsReplied: 0, likesReceived: 0, likesGiven: 0 },
  tl2: { daysActive: 15, postsRead: 100, postsWritten: 3, topicsReplied: 3, likesReceived: 1, likesGiven: 1 },
  tl3: { daysActive: 50, postsRead: 500, postsWritten: 10, topicsReplied: 10, likesReceived: 20, likesGiven: 30 },
};

/** The level the activity earns. TL4 is never returned: it is staff-only. */
export function levelForActivity(a: TrustActivity): number {
  // A member with confirmed abuse flags cannot rise above TL1.
  if (a.flagsAgainst > 5) return Math.min(1, a.daysActive >= 1 && a.postsRead >= 30 ? 1 : 0);
  const meets = (threshold: TrustThreshold) =>
    a.daysActive >= threshold.daysActive &&
    a.postsRead >= threshold.postsRead &&
    a.postsWritten >= threshold.postsWritten &&
    a.topicsReplied >= threshold.topicsReplied &&
    a.likesReceived >= threshold.likesReceived &&
    a.likesGiven >= threshold.likesGiven;
  if (meets(TRUST_THRESHOLDS.tl3)) return 3;
  if (meets(TRUST_THRESHOLDS.tl2)) return 2;
  if (meets(TRUST_THRESHOLDS.tl1)) return 1;
  return 0;
}

/**
 * The next level for an existing member.
 *
 * Promotion only: a level already granted by staff (TL4) or by an earlier
 * sweep is never LOWERED automatically (Discourse demotes on inactivity; we
 * do not, because losing invite rights without warning reads as a bug).
 */
export function nextLevel(current: number, activity: TrustActivity): number {
  if (current >= 4) return current;
  return Math.max(current, levelForActivity(activity));
}
