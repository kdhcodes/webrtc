// Video across renegotiations: it keeps reaching sinks through direction
// changes. (Up to libwebrtc M150 a race could null a receiver's sink here;
// PLAN.md "Gotchas".)
import assert from 'node:assert/strict';
import { type TestContext, test } from 'node:test';
import {
  type MediaStreamTrack,
  nonstandard,
  type RTCPeerConnection,
  type RTCTrackEvent,
} from '../../lib/index.ts';
import { connect, media, negotiate, next, pair } from './harness.ts';

/** A sink on `track` that is stopped after the test. */
function sinkOn(t: TestContext, track: MediaStreamTrack): nonstandard.RTCVideoSink {
  const sink = new nonstandard.RTCVideoSink(track);
  t.after(() => sink.stop());
  return sink;
}

test('video keeps reaching sinks attached before and after, across direction changes and renegotiations', async (t) => {
  const p = pair(t);
  const ma = media(t);
  const mb = media(t);
  const sender = p.a.addTrack(ma.video);
  p.b.addTrack(mb.video);
  const remoteOf = (pc: RTCPeerConnection) => next<RTCTrackEvent>(pc, 'track').then((e) => e.track);
  const [atA, atB] = [remoteOf(p.a), remoteOf(p.b)];
  await connect(p);
  const [fromB, fromA] = [await atA, await atB];
  // Attached before any renegotiation, as an app does in ontrack.
  const early = { a: sinkOn(t, fromB), b: sinkOn(t, fromA) };
  await Promise.all([next(early.a, 'frame'), next(early.b, 'frame')]);
  const transceiver = p.a.getTransceivers()[0] ?? assert.fail();

  for (let round = 1; round <= 6; round++) {
    // a stops and resumes sending: sendrecv -> recvonly -> sendrecv. The
    // first is the change that recreates a's video receive stream (the
    // removeTrack race). Offers alternate between the sides.
    const sending = round % 2 === 0;
    if (sending) {
      await sender.replaceTrack(ma.video);
      transceiver.direction = 'sendrecv';
    } else {
      p.a.removeTrack(sender);
    }
    if (round % 4 < 2) await negotiate(p.a, p.b);
    else await negotiate(p.b, p.a);
    assert.equal(transceiver.currentDirection, sending ? 'sendrecv' : 'recvonly', `round ${round}`);
    // b's video still reaches a, through the early sink and a new one.
    await Promise.all([next(early.a, 'frame'), next(sinkOn(t, fromB), 'frame')]);
    if (sending) await next(early.b, 'frame');
  }
});
