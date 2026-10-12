# Cook-along sessions: participation tiers within the single link-scoped session type (builds on ADR-0001)

Builds on 0001's single-session-type invariant and defines participation tiers *within* it — interactive room plus view tier. This ADR creates no second session type. A cook-along event post publishes a link-scoped cook-together session; the host is the poster, the post *is* link publication, and the schedule lives on the post, not the session.

- **Publicity is inherited from the post, and the mechanism is recorded:** the Q17 leak knob is scoped to non-public content only — a cook-along's recipe and working copy are public by inheritance (including live substitutions). The mechanism that keeps this honest: viewer-facing state uses the URL-fragment-key envelope (the `preview_blob` pattern already in the model), and per-participant envelopes exist only within the interactive room. Never encrypt the working copy to every viewer — that would break the viewer tier for a recipe that is already published.
- **Interactive room cap is a parameter with its cost model, not a magic number:** the 8–12 figure is the product face of "the host's client re-encrypts per participant" — the cost is per-participant envelope generation. The cap applies to *concurrent* interactive participants (who can talk and substitute); a leaving participant frees a slot; everyone else follows via the link's view tier (the existing view ≠ join distinction at scale). The cap may move as the envelope cost changes.
- **Workspace gate transfers unchanged:** a cook-along can only be posted from a recipe the poster may publish publicly (the existing community-publishing gate); the session inherits the gate of its post.

## Deliberately not decided

- Whether the interactive-room cap varies by plan tier (a pricing hook; the pricing doc does not mention cook-alongs at all).
- The schedule's home is confirmed as the post, not the session — no session-schema change hides in this ADR.
