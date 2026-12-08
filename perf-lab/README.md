# perf-lab

Before/after evidence for the fast-anything speed-ups (SHA-NI hashing, streamed trace import,
parallel doctor probes). Nothing here is part of the repo.

- `fast-anything-baseline` — the binary as originally built, kept for comparison.
- `bench2.sh <binary>` — 7 pinned runs of `import perfetto` on a 256 MB trace (wall/user/sys/RSS).
- `bench-import.sh <binary> <trace> [rounds]` — median wall time and peak RSS.
- `sha/` — small C programs that pinned down the SHA-NI instruction semantics while fixing `src/sha256.rs`
  (`iso.c`: rounds against scalar words; `sched2.c`: message schedule per group).
- `app/` — a scratch project folder holding the `.fast` state for the imports.

Regenerate the trace (deleted to save space):

    mkdir -p trace && head -c 268435456 /dev/urandom > trace/big.perfetto-trace
