'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// Web Audio needs a real user gesture in the browser. This harness controls only
// that platform boundary while exercising the shipped script and scheduling.
function audioBrowser(options = {}) {
  let clock = 0;
  let rejectsRemaining = options.resumeRejections || 0;
  const contexts = [];
  const storage = new Map(options.muted ? [['poker_sound_enabled', 'false']] : []);
  class Param {
    constructor() { this.value = 0; this.events = []; }
    setValueAtTime(value, time) { this.value = value; this.events.push({ value, time }); }
    linearRampToValueAtTime(value, time) { this.value = value; this.events.push({ value, time }); }
    exponentialRampToValueAtTime(value, time) { this.value = value; this.events.push({ value, time }); }
    cancelScheduledValues() {}
  }
  class Node {
    constructor() { this.connections = []; this.disconnected = false; }
    connect(node) { this.connections.push(node); }
    disconnect() { this.disconnected = true; }
  }
  class AudioContext {
    constructor() {
      if (options.constructorThrows) throw new Error('Audio device unavailable');
      this.state = options.initialState || 'suspended';
      this.destination = new Node(); this.gains = []; this.compressors = []; this.oscillators = []; this.resumeCalls = 0;
      contexts.push(this);
    }
    get currentTime() { return clock / 1000; }
    async resume() {
      this.resumeCalls++;
      if (rejectsRemaining-- > 0) throw new Error('User gesture not accepted');
      this.state = 'running';
    }
    createGain() { const node = new Node(); node.gain = new Param(); this.gains.push(node); return node; }
    createDynamicsCompressor() {
      const node = new Node();
      for (const name of ['threshold', 'knee', 'ratio', 'attack', 'release']) node[name] = new Param();
      this.compressors.push(node); return node;
    }
    createOscillator() {
      const node = new Node(); node.frequency = new Param(); node.type = 'sine';
      node.start = time => { node.startAt = time; };
      node.stop = time => { node.stopAt = time; };
      this.oscillators.push(node); return node;
    }
  }
  const window = {
    performance: { now: () => clock },
    localStorage: {
      getItem: key => { if (options.storageThrows) throw new Error('Storage disabled'); return storage.get(key) || null; },
      setItem: (key, value) => { if (options.storageThrows) throw new Error('Storage disabled'); storage.set(key, String(value)); }
    }
  };
  if (!options.unsupported) window.AudioContext = AudioContext;
  const context = vm.createContext({ window, Date, console });
  const source = path.join(__dirname, '../public/audio.js');
  vm.runInContext(fs.existsSync(source) ? fs.readFileSync(source, 'utf8') : '', context);
  assert.ok(window.PokerAudio, 'audio module exposes window.PokerAudio');
  return { audio: window.PokerAudio, contexts, storage, advance: ms => { clock += ms; } };
}

test('sound defaults on but does not create audio or replay events before a gesture', async () => {
  const b = audioBrowser();
  assert.equal(b.audio.enabled, true);
  assert.equal(b.audio.play('deal'), false);
  assert.equal(b.contexts.length, 0);
  assert.equal(await b.audio.unlock(), true);
  assert.equal(b.contexts.length, 1);
  assert.equal(b.contexts[0].oscillators.length, 0);
  assert.equal(b.audio.play('deal'), true);
});

test('a remembered muted preference suppresses context creation and all sound', async () => {
  const b = audioBrowser({ muted: true });
  assert.equal(b.audio.enabled, false);
  assert.equal(await b.audio.unlock(), false);
  assert.equal(b.audio.play('chips'), false);
  assert.equal(b.contexts.length, 0);
});

test('toggle persists the preference and enabling still requires a gesture', async () => {
  const b = audioBrowser();
  assert.equal(b.audio.toggle(), false);
  assert.equal(b.storage.get('poker_sound_enabled'), 'false');
  assert.equal(b.audio.toggle(), true);
  assert.equal(b.storage.get('poker_sound_enabled'), 'true');
  assert.equal(b.contexts.length, 0);
  assert.equal(b.audio.play('check'), false);
  assert.equal(await b.audio.unlock(), true);
  assert.equal(b.audio.play('check'), true);
});

test('muting immediately silences scheduled voices and blocks new voices', async () => {
  const b = audioBrowser(); await b.audio.unlock(); b.audio.play('win');
  const context = b.contexts[0];
  const voices = context.oscillators.length;
  const master = context.gains[0];
  assert.ok(master, 'all voices pass through one controllable output');
  assert.equal(b.audio.toggle(), false);
  assert.equal(master.gain.value, 0);
  assert.ok(context.oscillators.every(node => node.disconnected), 'muting also cancels pending notes');
  assert.equal(b.audio.play('rebuy'), false);
  assert.equal(context.oscillators.length, voices);
});

test('a denied resume resolves quietly, skips the event and can retry a later gesture', async () => {
  const b = audioBrowser({ resumeRejections: 1 });
  assert.equal(await b.audio.unlock(), false);
  assert.equal(b.audio.play('turn'), false);
  assert.equal(b.contexts[0].oscillators.length, 0);
  assert.equal(await b.audio.unlock(), true);
  assert.equal(b.contexts[0].oscillators.length, 0, 'the skipped turn notification is not replayed');
  assert.equal(b.audio.play('turn'), true);
});

test('all seven interactions schedule short sounds at five times the previous output gain', async () => {
  const b = audioBrowser(); await b.audio.unlock();
  for (const kind of ['deal', 'chips', 'check', 'fold', 'turn', 'win', 'rebuy']) {
    const before = b.contexts[0].oscillators.length;
    assert.equal(b.audio.play(kind), true, kind);
    const notes = b.contexts[0].oscillators.slice(before);
    assert.ok(notes.length > 0, `${kind} has a sound`);
    for (const note of notes) {
      assert.ok(note.startAt >= b.contexts[0].currentTime);
      assert.ok(note.stopAt > note.startAt);
      assert.ok(note.stopAt - b.contexts[0].currentTime <= 0.45, `${kind} finishes within 450 ms`);
      assert.equal(note.connections.length, 1);
    }
    b.advance(500);
  }
  const master = b.contexts[0].gains[0];
  assert.equal(master.gain.value, 0.4 * 5, 'master output is five times the previous version');
  assert.ok(b.contexts[0].gains.filter(node => node !== master).every(node => node.gain.events.every(event => event.value >= 0 && event.value <= 0.3)), 'individual notes retain their gentle envelope');
});

test('all louder voices pass through a peak compressor and unmuting restores full gain', async () => {
  const b = audioBrowser(); await b.audio.unlock();
  const context = b.contexts[0];
  const master = context.gains[0];
  const limiter = context.compressors[0];
  assert.ok(limiter, 'simultaneous loud notes have peak protection');
  assert.deepEqual(master.connections, [limiter]);
  assert.deepEqual(limiter.connections, [context.destination]);
  assert.ok(limiter.threshold.value < 0 && limiter.ratio.value >= 12 && limiter.attack.value <= 0.01);
  for (const kind of ['deal', 'chips', 'turn', 'win']) assert.equal(b.audio.play(kind), true);
  assert.ok(context.gains.slice(1).every(note => note.connections.length === 1 && note.connections[0] === master));
  b.audio.toggle(); assert.equal(master.gain.value, 0);
  b.audio.toggle(); assert.equal(master.gain.value, 2);
  assert.equal(context.compressors.length, 1);
});

test('same kind is limited for 180 ms while another interaction can play immediately', async () => {
  const b = audioBrowser(); await b.audio.unlock();
  assert.equal(b.audio.play('chips'), true);
  const firstCount = b.contexts[0].oscillators.length;
  assert.equal(b.audio.play('chips'), false);
  assert.equal(b.contexts[0].oscillators.length, firstCount);
  assert.equal(b.audio.play('check'), true);
  b.advance(179); assert.equal(b.audio.play('chips'), false);
  b.advance(1); assert.equal(b.audio.play('chips'), true);
});

test('unknown interactions are silent without creating or scheduling voices', async () => {
  const b = audioBrowser();
  assert.equal(b.audio.play('unknown'), false);
  assert.equal(b.contexts.length, 0);
  await b.audio.unlock();
  assert.equal(b.audio.play('unknown'), false);
  assert.equal(b.contexts[0].oscillators.length, 0);
});

test('unsupported browsers and unavailable audio devices remain usable silently', async () => {
  for (const options of [{ unsupported: true }, { constructorThrows: true }]) {
    const b = audioBrowser(options);
    assert.equal(await b.audio.unlock(), false);
    assert.equal(b.audio.play('deal'), false);
    assert.equal(b.audio.toggle(), false);
  }
});

test('blocked local storage neither prevents startup nor throws when toggling', async () => {
  const b = audioBrowser({ storageThrows: true });
  assert.equal(b.audio.enabled, true);
  assert.equal(b.audio.toggle(), false);
  assert.equal(b.audio.toggle(), true);
  assert.equal(await b.audio.unlock(), true);
  assert.equal(b.audio.play('fold'), true);
});

test('a closed audio device is recreated only by a new gesture', async () => {
  const b = audioBrowser(); await b.audio.unlock();
  b.contexts[0].state = 'closed';
  assert.equal(b.audio.play('deal'), false);
  assert.equal(b.contexts.length, 1);
  assert.equal(await b.audio.unlock(), true);
  assert.equal(b.contexts.length, 2);
  assert.equal(b.audio.play('deal'), true);
});

test('all-in emphasis sound observes the same unlock and mute rules',async()=>{
 const b=audioBrowser();assert.equal(b.audio.play('allin'),false);await b.audio.unlock();
 assert.equal(b.audio.play('allin'),true);b.audio.toggle();assert.equal(b.audio.play('allin'),false);
});
