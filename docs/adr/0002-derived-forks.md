# Derived forks are point-in-time snapshots that stand alone; the host's end-right governs only the canonical record

A derived fork captures the working copy + substitution log at the save-instant, plus `parent_recipe_id` and `session_id`. It is a library recipe, not a session pointer — it must remain complete even if the session record later diverges or aborts, and its substitution log may differ from the session's final log.

- Any participant in a cook-together session may fork the shared working copy; each fork counts against the forker's own plan caps, never the host's.
- Ending/completing the session is the host's alone and governs only the canonical record — end-state, full substitution log, memory write, pantry decrement. It is not a veto on participants' forks; forks are independent from the moment of save.
- No host promotion in v1: if the host drops, the session survives until auto-end, participants may leave, and their forks are already safe. Host promotion is deliberately not decided.
