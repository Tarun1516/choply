// Inbox kind vocabulary (P0-10).
//
// FR-7.3 promises an invited user an inbox row with Accept/Decline. The API
// emits `type: 'ws_invite'`, but the screen matched only on `workspace_invite |
// ws_invite_received` — so the button never rendered and the invite was
// permanently un-acceptable. This module is the single source of truth that
// closes that gap; these tests pin the mapping to what the API actually emits.
import { describe, it, expect } from 'vitest';
import { INBOX_KINDS, inboxAction, isActionable, inboxLabelKey, actionTargetId } from '../lib/inboxKinds';

/** Every `type: '…'` the API writes for inbox rows (from apps/api/src). */
const API_EMITTED = [
  'ws_invite',
  'ws_invite_accepted',
  'ws_invite_created',
  'ws_invite_declined',
  'ws_join_request',
  'ws_join_resolved',
  'ws_member_added',
  'ws_member_removed',
  'ws_role_changed',
  'ws_ownership_transferred',
  'channel_join_request',
  'channel_join_resolved',
  'co_edit_proposal',
  'co_edit_resolved',
];

describe('P0-10 — every API-emitted inbox kind is mapped', () => {
  for (const kind of API_EMITTED) {
    it(`${kind} has a spec`, () => {
      expect(INBOX_KINDS[kind]).toBeDefined();
      expect(inboxLabelKey(kind)).toBeTruthy();
    });
  }
});

describe('the exact regression: an invite must be acceptable', () => {
  it('`ws_invite` (what the API writes) is actionable', () => {
    expect(isActionable('ws_invite')).toBe(true);
    expect(inboxAction('ws_invite')).toBe('invite');
  });

  it('legacy invite aliases stay actionable for historical rows', () => {
    for (const kind of ['workspace_invite', 'ws_invite_received']) {
      expect(isActionable(kind)).toBe(true);
      expect(inboxAction(kind)).toBe('invite');
    }
  });

  it('`ws_join_request` routes to the join-request endpoint', () => {
    expect(inboxAction('ws_join_request')).toBe('join_request');
  });

  it('resolution notifications are NOT actionable (no re-accept)', () => {
    for (const kind of ['ws_invite_accepted', 'ws_invite_declined', 'ws_join_resolved', 'ws_member_added']) {
      expect(isActionable(kind)).toBe(false);
      expect(inboxAction(kind)).toBeNull();
    }
  });

  it('informational kinds are not actionable', () => {
    for (const kind of ['pantry_expiring', 'meal_reminder', 'import_done', 'cart_ready', 'agent_confirmation']) {
      expect(isActionable(kind)).toBe(false);
    }
  });

  it('an unknown kind degrades to non-actionable rather than throwing', () => {
    expect(isActionable('something_new_from_a_future_worker')).toBe(false);
    expect(inboxAction('something_new_from_a_future_worker')).toBeNull();
    expect(inboxLabelKey('something_new_from_a_future_worker')).toBeNull();
  });
});

describe('actionTargetId — resolving the entity to act on', () => {
  it('prefers payload.inviteId for invites', () => {
    expect(actionTargetId('ws_invite', { inviteId: 'inv-1' }, 'row-9')).toBe('inv-1');
  });

  it('falls back to the inbox row id for legacy invite rows', () => {
    expect(actionTargetId('workspace_invite', {}, 'row-9')).toBe('row-9');
    expect(actionTargetId('ws_invite_received', {}, 'row-9')).toBe('row-9');
  });

  it('does NOT fall back to the row id for modern invite rows (wrong entity risk)', () => {
    // `ws_invite` is always payload-carried; falling back to the inbox row id
    // would post an accept against a non-existent invite.
    expect(actionTargetId('ws_invite', {}, 'row-9')).toBeUndefined();
  });

  it('uses payload.requestId for join requests', () => {
    expect(actionTargetId('ws_join_request', { requestId: 'req-7' }, 'row-1')).toBe('req-7');
  });

  it('falls back to the row id for legacy join-request rows', () => {
    expect(actionTargetId('workspace_join_request', {}, 'row-3')).toBe('row-3');
  });

  it('returns undefined for non-actionable kinds', () => {
    expect(actionTargetId('ws_invite_accepted', { inviteId: 'x' }, 'row-1')).toBeUndefined();
  });

  it('tolerates a null/undefined payload', () => {
    expect(actionTargetId('ws_join_request', undefined, 'row-5')).toBe('row-5');
    expect(actionTargetId('ws_join_request', null, 'row-5')).toBe('row-5');
  });
});