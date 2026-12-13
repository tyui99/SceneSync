import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { getCallCopy } from '../examples/agent/pages/call/copy.js';
import * as presentation from '../examples/agent/pages/call/presentation.js';

// Use the same Ink script loader as example-page.test.js. No microphone,
// network, permission prompts, or device providers are involved.
const source = (
  await readFile(new URL('../examples/agent/pages/call/index.ink', import.meta.url), 'utf8')
)
  .match(/<script setup>([\s\S]*?)<\/script>/)[1]
  .replace(/^\s*import[\s\S]*?;\n/gm, '')
  .replace('export default', 'return');

const sent = { id: 'cup', revision: 2, status: 'sent', title: '杯子移到右侧', requiresPhoto: true };
const signed = { ...sent, revision: 3, status: 'acknowledged', photoReceived: false };
const settle = () => new Promise(setImmediate);

function hud(tasks = [sent]) {
  let now = 1000;
  const frames = [];
  const captures = [];
  const receipt = Promise.withResolvers();
  const dependencies = {
    ...presentation,
    configuration: { provider: 'shengwang', backendURL: 'https://localhost' },
    getCallCopy,
    SCENESYNC_FRAME_BYTES: 8 * 1024 * 1024, // No generated AIX libraries needed for mock capture.
    Date: { now: () => now },
    ImageCapture: class {},
    async capturePhoto(signal, options, track) {
      captures.push(track);
      return 'data:image/jpeg;base64,/9j/';
    },
    createVideoPublisher({ onStatus }) {
      return {
        track: { id: 'live' },
        async start() {
          onStatus('received', true);
        },
        stop(reason) {
          onStatus(reason, false);
        },
      };
    },
  };
  const page = new Function(...Object.keys(dependencies), source)(...Object.values(dependencies));
  page.setData = (patch, callback) => {
    Object.assign(page.data, patch);
    callback?.();
  };
  page.press = page.refreshScene = () => {};
  page.nextControlAt = 0;
  page.sceneClient = {
    acknowledgeTask: () => receipt.promise,
    async pushFrame({ task, sceneRevision }) {
      frames.push({ task, sceneRevision });
      return { id: 'frame', taskId: task?.id, taskRevision: task?.revision };
    },
  };
  Object.assign(page.data, {
    active: true,
    canControl: true,
    sceneOpen: true,
    sceneAvailable: true,
  });
  const run = (page.sceneRun = {
    id: 'room',
    controller: new AbortController(),
    displayed: new Set(),
    page: 0,
    snapshot: { tasks, commands: [], sceneRevision: 7, visualSharing: true },
  });
  function sync(change) {
    Object.assign(run.snapshot, change);
    page.renderScene(run);
  }
  function press(code = 'Enter', delay = 1000) {
    now += delay;
    page.onKeyUp({ code, preventDefault() {} });
  }
  function video() {
    now += 1000;
    page.selectSceneVideo();
    press('ArrowDown');
    press();
    assert.equal(page.data.videoActive, true);
  }
  sync({});
  return { page, run, frames, captures, receipt, sync, press, video };
}

test('a proof task blocks unlinked photos before and during acceptance without blocking video', async () => {
  const { page, captures, frames, press, receipt } = hud();
  assert.equal(page.sceneControls().includes('video'), true);
  press('ArrowUp');
  page.selectSceneFrame();
  await settle();
  assert.equal(captures.length, 0, 'unsigned task opened a camera');
  press('ArrowDown');
  assert.equal(page.data.sceneFocus, 'ack');
  press();
  assert.equal(page.data.sceneAcknowledging, true);
  press('ArrowDown');
  page.selectSceneFrame();
  await settle();
  assert.equal(captures.length, 0, 'still waiting for a receipt');
  assert.equal(frames.length, 0);
  receipt.resolve(signed);
  await settle();
});

test('live video keeps the accepted task focused when HUD sync beats the receipt and a tap repeats', async () => {
  const { page, run, press, sync, receipt, video, frames, captures } = hud();
  video();
  for (let i = 0; page.data.sceneFocus !== 'ack' && i < 5; i++) press('ArrowUp');
  assert.equal(page.data.sceneFocus, 'ack');
  press();
  sync({ tasks: [signed, { ...sent, id: 'label', title: '贴价签' }] });
  assert.equal(run.task.id, 'cup', 'another task replaced the pending acceptance');
  receipt.resolve(signed);
  await settle();
  assert.equal(page.data.sceneFocus, 'frame');
  press('Enter', 10);
  assert.equal(captures.length, 0, 'the original tap must not take a picture');
  press();
  await settle();
  assert.deepEqual(captures, [{ id: 'live' }]);
  assert.deepEqual(frames, [{ task: { id: 'cup', revision: 3 }, sceneRevision: 7 }]);
});

test('stopping video selects the missing proof photo but a second immediate tap cannot open the camera', async () => {
  const { page, press, video, captures, frames } = hud([signed]);
  video();
  press();
  assert.equal(page.data.videoActive, false);
  assert.equal(page.data.sceneFocus, 'frame');
  press('Enter', 10);
  assert.equal(captures.length, 0);
  press();
  await settle();
  assert.equal(frames[0]?.task?.id, 'cup');
});

test('a targeted photo request for another task is visible without hijacking the current selection', () => {
  const other = { ...signed, id: 'label', title: '贴价签' };
  const { page, run, sync, press } = hud([sent, other]);
  press('ArrowUp');
  const focus = page.data.sceneFocus;
  sync({
    commands: [
      {
        id: 'request',
        status: 'queued',
        text: '回传价签照片',
        requestFrame: true,
        taskId: 'label',
        taskRevision: 3,
      },
    ],
  });
  assert.equal(run.task.id, 'cup');
  assert.equal(page.data.sceneFocus, focus);
  assert.equal(run.displayed.has('request'), false);
  assert.match(
    [
      page.data.sceneHint,
      page.data.sceneLabel,
      page.data.sceneNotice,
      page.data.sceneReminder,
    ].join(' '),
    /回图|拍照|催图/,
  );
  page.selectSceneNext();
  assert.equal(run.task.id, 'label');
  assert.equal(page.data.sceneRequested, true);
});

test('a closed sharing gate tells the wearer what to do and server proof status overrides local memory', () => {
  const { page, run, sync } = hud([signed]);
  run.proofKey = 'cup/3';
  sync({ visualSharing: false });
  assert.equal(page.sceneControls().includes('frame'), false);
  assert.match(
    [page.data.sceneLabel, page.data.sceneNotice, page.data.sceneHint].join(' '),
    /共享|负责人/,
  );
  sync({ visualSharing: true });
  assert.equal(page.data.sceneLabel, page.data.copy.sceneProofDue);
  sync({ tasks: [{ ...signed, photoReceived: true }] });
  assert.equal(page.data.sceneLabel, page.data.copy.sceneAwaitingReview);
});
