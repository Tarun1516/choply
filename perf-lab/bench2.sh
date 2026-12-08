#!/bin/bash
# 7 rounds, pinned to one core, all times listed; then median.
BIN="$1"; TRACE=/home/tarun/choply/perf-lab/trace/big.perfetto-trace
cd /home/tarun/choply/perf-lab/app || exit 1
echo "== $(basename "$BIN") =="
for i in $(seq 1 7); do
  /usr/bin/time -f "%e %M" taskset -c 0 "$BIN" import perfetto --input "$TRACE" \
    --package com.example.app --device emulator-5554 --android-version 14 --api 34 \
    --abi arm64-v8a --build-variant release 2>&1 >/dev/null | tail -1
done
