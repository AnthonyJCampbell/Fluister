'use strict';
// Hidden recorder window: AudioContext at 16 kHz, worklet from app://, frames to main every ~100 ms.
/* global spike */
let ctx = null;
let workletReady = false;
let stream = null;
let source = null;
let node = null;
let sink = null;
let starts = 0;

async function ensureContext() {
  if (ctx) return;
  const t = performance.now();
  try {
    ctx = new AudioContext({ sampleRate: 16000 });
    spike.event('rec.context', { requested: 16000, actual: ctx.sampleRate, ms: Math.round(performance.now() - t) });
  } catch (e) {
    spike.event('rec.context_error', { name: e.name });
    ctx = new AudioContext();
    spike.event('rec.context', { requested: 'default', actual: ctx.sampleRate });
  }
  const tw = performance.now();
  try {
    await ctx.audioWorklet.addModule('worklet.js'); // resolves against app://spike/
    workletReady = true;
    spike.event('rec.worklet', { ok: true, url: new URL('worklet.js', location.href).protocol, ms: Math.round(performance.now() - tw) });
  } catch (e) {
    spike.event('rec.worklet', { ok: false, name: e.name });
  }
}

async function start() {
  starts += 1;
  const kind = starts === 1 ? 'cold' : 'warm';
  const t = performance.now();
  try {
    await ensureContext();
    const tCtx = performance.now();
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    });
    const tGum = performance.now();
    const track = stream.getAudioTracks()[0];
    const settings = track.getSettings();
    if (ctx.state === 'suspended') await ctx.resume();
    source = ctx.createMediaStreamSource(stream);
    node = new AudioWorkletNode(ctx, 'pcm16', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1] });
    node.port.onmessage = (m) => {
      if (m.data.firstSample) spike.event('rec.first_sample', { kind, msSinceStartCmd: Math.round(performance.now() - t) });
      else spike.frame(m.data.pcm, m.data.peak, ctx.sampleRate);
    };
    sink = ctx.createGain();
    sink.gain.value = 0;
    source.connect(node).connect(sink).connect(ctx.destination);
    spike.event('rec.started', {
      kind,
      contextMs: Math.round(tCtx - t),
      getUserMediaMs: Math.round(tGum - tCtx),
      totalMs: Math.round(performance.now() - t),
      trackSampleRate: settings.sampleRate ?? null,
      channelCount: settings.channelCount ?? null,
      contextRate: ctx.sampleRate,
    });
  } catch (e) {
    spike.event('rec.start_error', { kind, name: e.name });
  }
}

async function stop() {
  const t = performance.now();
  if (node) node.port.postMessage('flush');
  if (source) source.disconnect();
  if (node) node.disconnect();
  if (sink) sink.disconnect();
  let tracks = 0;
  if (stream) for (const tr of stream.getTracks()) { tr.stop(); tracks += 1; }
  const allEnded = stream ? stream.getTracks().every((tr) => tr.readyState === 'ended') : true;
  stream = null; source = null; node = null; sink = null;
  if (ctx) await ctx.suspend();
  spike.event('rec.stopped', { tracks, allEnded, ms: Math.round(performance.now() - t) });
}

spike.onCommand((cmd) => {
  if (cmd === 'start') start();
  else if (cmd === 'stop') stop();
  else if (cmd === 'prepare') ensureContext();
});
spike.event('rec.window_ready', { workletReady, secureContext: window.isSecureContext, protocol: location.protocol });
