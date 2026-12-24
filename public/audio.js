'use strict';

(function (root) {
  const preferenceKey = 'poker_sound_enabled';
  const cooldownMs = 180;
  const outputLevel = 2;
  let enabled = true;
  let context = null;
  let output = null;
  let unlocked = false;
  const lastPlayed = new Map();
  const voices = new Set();
  try { enabled = root.localStorage.getItem(preferenceKey) !== 'false'; } catch (_) {}

  // Each note is [pitch, end pitch, duration, delay]. Small envelopes avoid
  // clicks. The louder common output uses a compressor for overlapping peaks.
  const sounds = {
    deal: [[900, 500, 0.08, 0], [1100, 650, 0.08, 0.05]],
    chips: [[1400, 900, 0.045, 0], [1600, 1100, 0.045, 0.055], [1200, 850, 0.05, 0.11]],
    check: [[330, 220, 0.08, 0]],
    fold: [[360, 160, 0.12, 0]],
    turn: [[660, 660, 0.12, 0], [880, 880, 0.12, 0.11]],
    allin: [[140, 220, 0.22, 0], [440, 440, 0.13, 0.08], [660, 880, 0.2, 0.18]],
    win: [[523, 523, 0.18, 0], [659, 659, 0.18, 0.09], [784, 784, 0.18, 0.18]],
    rebuy: [[440, 440, 0.14, 0], [660, 660, 0.14, 0.09], [880, 880, 0.14, 0.18]]
  };

  function release(voice) {
    voices.delete(voice);
    try { voice.oscillator.disconnect(); } catch (_) {}
    try { voice.gain.disconnect(); } catch (_) {}
  }

  // Call directly from a user gesture. A rejected browser resume simply keeps
  // the table silent; earlier events are deliberately never queued or replayed.
  async function unlock() {
    if (!enabled) return false;
    try {
      if (!context || context.state === 'closed') {
        const AudioContext = root.AudioContext || root.webkitAudioContext;
        if (!AudioContext) return false;
        context = new AudioContext();
        output = null;
        unlocked = false;
        lastPlayed.clear();
      }
      if (context.state !== 'running') await context.resume();
      if (!enabled || context.state !== 'running') return false;
      if (!output) {
        const master = context.createGain();
        const limiter = context.createDynamicsCompressor();
        limiter.threshold.setValueAtTime(-3, context.currentTime);
        limiter.knee.setValueAtTime(0, context.currentTime);
        limiter.ratio.setValueAtTime(20, context.currentTime);
        limiter.attack.setValueAtTime(0.003, context.currentTime);
        limiter.release.setValueAtTime(0.12, context.currentTime);
        master.connect(limiter); limiter.connect(context.destination);
        output = master;
      }
      output.gain.setValueAtTime(outputLevel, context.currentTime);
      unlocked = true;
      return true;
    } catch (_) {
      unlocked = false;
      return false;
    }
  }

  function toggle() {
    enabled = !enabled;
    try { root.localStorage.setItem(preferenceKey, String(enabled)); } catch (_) {}
    if (output && context && context.state !== 'closed') {
      try { output.gain.setValueAtTime(enabled ? outputLevel : 0, context.currentTime); } catch (_) {}
    }
    if (!enabled) {
      for (const voice of [...voices]) {
        try { voice.oscillator.stop(context.currentTime); } catch (_) {}
        release(voice);
      }
    }
    return enabled;
  }

  function play(kind) {
    if (!Object.prototype.hasOwnProperty.call(sounds, kind) || !enabled || !unlocked || !context || context.state !== 'running') return false;
    const now = root.performance ? root.performance.now() : Date.now();
    if (lastPlayed.has(kind) && now - lastPlayed.get(kind) < cooldownMs) return false;
    const scheduled = [];
    try {
      for (const [pitch, endPitch, duration, delay] of sounds[kind]) {
        const voice = { oscillator: context.createOscillator(), gain: context.createGain() };
        scheduled.push(voice);
        voices.add(voice);
        const start = context.currentTime + delay;
        const end = start + duration;
        voice.oscillator.type = 'sine';
        voice.oscillator.frequency.setValueAtTime(pitch, start);
        voice.oscillator.frequency.exponentialRampToValueAtTime(endPitch, end);
        voice.gain.gain.setValueAtTime(0.0001, start);
        voice.gain.gain.linearRampToValueAtTime(0.26, start + 0.006);
        voice.gain.gain.exponentialRampToValueAtTime(0.0001, end);
        voice.oscillator.connect(voice.gain);
        voice.gain.connect(output);
        voice.oscillator.onended = () => release(voice);
        voice.oscillator.start(start);
        voice.oscillator.stop(end);
      }
      lastPlayed.set(kind, now);
      return true;
    } catch (_) {
      for (const voice of scheduled) {
        try { voice.oscillator.stop(); } catch (_) {}
        release(voice);
      }
      return false;
    }
  }

  root.PokerAudio = Object.freeze({ unlock, toggle, play, get enabled() { return enabled; } });
})(window);
