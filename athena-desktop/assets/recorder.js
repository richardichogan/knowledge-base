// Hidden recorder window: captures the camera (with microphone) and screens and
// streams each MediaRecorder's chunks to Athena Desktop, which writes the files.
'use strict';

const bridge = window.athenaRecorder;
const VIDEO_TYPES = ['video/mp4;codecs=avc1.640028', 'video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm'];
const AV_TYPES = ['video/mp4;codecs=avc1.640028,mp4a.40.2', 'video/mp4;codecs=avc1,mp4a.40.2', 'video/mp4;codecs=avc1,opus', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm'];
const CAMERA_BITS = 8_000_000;
const SCREEN_BITS = 6_000_000;
const AUDIO_BITS = 192_000;
const TIMESLICE_MS = 1000;

/** id -> { stream, kind, mimeType, recorder, chain, stopped, endedEarly } */
let tracks = new Map();

// Wall-clock time, the same clock Athena Desktop uses for the manifest.
const now = () => Date.now();

function pickType(withAudio) {
  const type = (withAudio ? AV_TYPES : VIDEO_TYPES).find(t => MediaRecorder.isTypeSupported(t));
  if (!type) throw new Error('This PC cannot encode video recordings.');
  return type;
}

async function listDevices() {
  let devices = await navigator.mediaDevices.enumerateDevices();
  if (devices.some(d => (d.kind === 'videoinput' || d.kind === 'audioinput') && !d.label)) {
    // Labels appear only after access has been granted once.
    for (const constraints of [{ video: true, audio: true }, { video: true }, { audio: true }]) {
      try { (await navigator.mediaDevices.getUserMedia(constraints)).getTracks().forEach(t => t.stop()); break; } catch { /* try the next */ }
    }
    devices = await navigator.mediaDevices.enumerateDevices();
  }
  const pick = (kind, fallback) => devices
    .filter(d => d.kind === kind && d.deviceId && d.deviceId !== 'default' && d.deviceId !== 'communications')
    .map((d, i) => ({ deviceId: d.deviceId, label: d.label || `${fallback} ${i + 1}` }));
  return { cameras: pick('videoinput', 'Camera'), microphones: pick('audioinput', 'Microphone') };
}

async function acquire(spec) {
  if (spec.kind === 'camera') {
    return navigator.mediaDevices.getUserMedia({
      video: { deviceId: { exact: spec.deviceId }, width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 30 } },
      audio: spec.audioDeviceId
        ? { deviceId: { exact: spec.audioDeviceId }, echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: { ideal: 2 } }
        : false,
    });
  }
  return navigator.mediaDevices.getUserMedia({
    audio: false,
    video: { mandatory: { chromeMediaSource: 'desktop', chromeMediaSourceId: spec.sourceId, maxWidth: 1920, maxHeight: 1080, maxFrameRate: 30 } },
  });
}

function release() {
  for (const track of tracks.values()) track.stream.getTracks().forEach(t => t.stop());
  tracks = new Map();
}

async function prepare(specs) {
  release();
  const ready = new Map();
  try {
    for (const spec of specs) {
      let stream;
      try { stream = await acquire(spec); }
      catch (error) {
        const what = spec.kind === 'camera' ? (spec.audioDeviceId ? 'the camera or microphone' : 'the camera') : `the ${spec.label} capture`;
        throw new Error(`Could not start ${what}: ${error && error.message ? error.message : error}. Check it is connected and that Windows allows access.`);
      }
      const withAudio = stream.getAudioTracks().length > 0;
      ready.set(spec.id, { stream, kind: spec.kind, mimeType: pickType(withAudio), recorder: null, chain: Promise.resolve(), stopped: null, endedEarly: null });
    }
  } catch (error) {
    for (const track of ready.values()) track.stream.getTracks().forEach(t => t.stop());
    throw error;
  }
  tracks = ready;
  return [...ready].map(([id, t]) => ({ id, mimeType: t.mimeType }));
}

function begin() {
  if (!tracks.size) throw new Error('Nothing is prepared to record.');
  for (const [id, track] of tracks) {
    const audio = track.stream.getAudioTracks().length > 0;
    const recorder = new MediaRecorder(track.stream, {
      mimeType: track.mimeType,
      videoBitsPerSecond: track.kind === 'camera' ? CAMERA_BITS : SCREEN_BITS,
      ...(audio ? { audioBitsPerSecond: AUDIO_BITS } : {}),
    });
    track.recorder = recorder;
    track.stopped = new Promise(done => {
      recorder.onstop = () => {
        track.chain = track.chain.then(() => {
          bridge.event({ type: 'stopped', id, at: now(), ...(track.endedEarly ? { reason: track.endedEarly } : {}) });
          done();
        });
      };
    });
    recorder.onerror = event => {
      track.endedEarly = `Recording failed: ${event.error && event.error.message ? event.error.message : 'unknown error'}`;
    };
    recorder.ondataavailable = event => {
      if (!event.data || !event.data.size) return;
      const blob = event.data;
      track.chain = track.chain.then(() => blob.arrayBuffer()).then(buffer => { bridge.chunk(id, buffer); }, () => undefined);
    };
    for (const media of track.stream.getVideoTracks()) {
      media.addEventListener('ended', () => {
        if (recorder.state === 'inactive') return;
        track.endedEarly = track.kind === 'screen' ? 'The screen or window was disconnected or closed.' : 'The camera stopped or was disconnected.';
        recorder.stop();
      });
    }
  }
  // The file's timeline begins when start() is called; the start event only fires once the encoder is ready.
  for (const [id, track] of tracks) {
    const at = now();
    track.recorder.start(TIMESLICE_MS);
    bridge.event({ type: 'started', id, at });
  }
}

async function stop() {
  const waits = [];
  for (const track of tracks.values()) {
    if (!track.recorder) continue;
    if (track.recorder.state !== 'inactive') track.recorder.stop();
    waits.push(track.stopped);
  }
  await Promise.all(waits);
  await Promise.all([...tracks.values()].map(t => t.chain));
  release();
}

bridge.onCommand(async command => {
  switch (command.type) {
    case 'devices': return listDevices();
    case 'prepare': return prepare(Array.isArray(command.tracks) ? command.tracks : []);
    case 'begin': begin(); return true;
    case 'stop': await stop(); return true;
    case 'cancel':
      for (const track of tracks.values()) if (track.recorder && track.recorder.state !== 'inactive') track.recorder.stop();
      release();
      return true;
    default: throw new Error(`Unknown recorder command ${command.type}`);
  }
});
