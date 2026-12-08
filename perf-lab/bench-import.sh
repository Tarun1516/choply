#!/bin/bash
# Median wall time and peak RSS for importing a big trace, for a given binary.
BIN="$1"; TRACE="$2"; ROUNDS="${3:-5}"
cd /home/tarun/choply/perf-lab/app || exit 1
times=(); rss=()
for i in $(seq 1 "$ROUNDS"); do
  out=$(/usr/bin/time -f "%e %M" "$BIN" import perfetto --input "$TRACE" \
    --package com.example.app --device emulator-5554 --android-version 14 --api 34 \
    --abi arm64-v8a --build-variant release 2>&1 >/dev/null | tail -1)
  times+=("$(echo "$out" | cut -d' ' -f1)"); rss+=("$(echo "$out" | cut -d' ' -f2)")
done
printf '%s\n' "${times[@]}" | sort -n | awk -v b="$BIN" '{a[NR]=$1} END{printf "%-28s median %6.2fs  min %6.2fs  max %6.2fs\n", b, a[int((NR+1)/2)], a[1], a[NR]}'
printf '%s\n' "${rss[@]}" | sort -n | awk -v b="$BIN" '{a[NR]=$1} END{printf "%-28s peak RSS median %6.1f MB\n", b, a[int((NR+1)/2)]/1024}'
