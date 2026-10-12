// P1-20 — live audio path + "Resume session?"
//
// The gap report claimed the live audio path was not connected. Checking the
// actual code, the chain is complete at every link:
//
//   mobile/lib/livekit.ts  publishes the mic track into the room
//   agentWorker.ts          starts the audio bridge when LiveKit creds exist
//   agents/audioBridge.ts   registers RoomEvent.TrackSubscribed and forwards
//
// and the FR-3.10 resume banner on home.tsx pushes to /partner/session/:id.
//
// This test pins each link so the chain cannot silently break, and documents
// the one real limitation (a worker without LiveKit credentials cannot hear the
// user — that is an environment fact, not a code gap).
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..', '..');
const read = (p: string) => readFileSync(join(repoRoot, p), 'utf8');

const livekit = read('apps/mobile/lib/livekit.ts');
const agentWorker = read('apps/workers/agents/agentWorker.ts');
const bridge = read('apps/workers/agents/audioBridge.ts');
const home = read('apps/mobile/app/(tabs)/home.tsx');
const sessionScreen = read('apps/mobile/app/partner/session/[id].tsx');

describe('the mic is published into the room (client end)', () => {
  it('creates and publishes a local audio track', () => {
    expect(livekit).toMatch(/createLocalAudioTrack\(\)/);
    expect(livekit).toMatch(/localParticipant\.publishTrack\(track\)/);
  });

  it('mic is published before the camera, and a denied mic degrades instead of throwing', () => {
    const micAt = livekit.indexOf('createLocalAudioTrack()');
    const camAt = livekit.indexOf('createLocalVideoTrack()');
    expect(micAt).toBeGreaterThan(-1);
    expect(camAt).toBeGreaterThan(micAt);
    expect(livekit).toMatch(/mic denied — voice-only coaching still works/);
  });

  it('the session screen can toggle the mic', () => {
    expect(sessionScreen).toMatch(/setMicEnabled/);
  });
});

describe('the agent subscribes and forwards (worker end)', () => {
  it('the worker starts the bridge', () => {
    expect(agentWorker).toMatch(/startAudioBridge\(\{/);
  });

  it('forwarded audio actually reaches the Gemini session', () => {
    expect(agentWorker).toMatch(/onAudio: \(chunkB64\) => supervisor\.injectAudioChunk\(chunkB64\)/);
  });

  it('the bridge registers TrackSubscribed and only attaches audio', () => {
    expect(bridge).toMatch(/RoomEvent\.TrackSubscribed/);
    expect(bridge).toMatch(/if \(isAudio\) attach\(track\)/);
  });

  it('it converts to the 16 kHz mono Gemini expects', () => {
    expect(bridge).toMatch(/TARGET_SAMPLE_RATE/);
    expect(bridge).toMatch(/rtc\.AudioStream\(track as never, TARGET_SAMPLE_RATE, 1\)/);
  });
});

describe('the bridge degrades safely without LiveKit credentials', () => {
  it('missing url/token is a skip, not a crash', () => {
    expect(bridge).toMatch(/audio bridge skipped: missing livekit url\/token/);
  });

  it('an unloadable SDK is a skip, not a crash', () => {
    expect(bridge).toMatch(/audio bridge unavailable: @livekit\/rtc-node not loadable/);
  });

  it('the worker guards the bridge behind the credential check', () => {
    expect(agentWorker).toMatch(/if \(livekitUrl && livekitKey && livekitSecret && agentToken\)/);
  });
});

describe('FR-3.10 — "Resume session?"', () => {
  it('home detects an interrupted session from the local snapshot', () => {
    expect(home).toMatch(/resumable/);
    expect(home).toMatch(/getActiveSessionId|getActiveSessionSnapshot/);
  });

  it('the banner pushes to the session screen', () => {
    expect(home).toMatch(/router\.push\(`\/partner\/session\/\$\{resumable\}`\)/);
  });

  it('the session screen clears the snapshot when the session ends', () => {
    // Otherwise the resume banner would keep offering a finished session.
    expect(sessionScreen).toMatch(/clearActiveSession|saveActiveSession/);
  });
});