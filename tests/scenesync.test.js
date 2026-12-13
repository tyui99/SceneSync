import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import test from 'node:test';
import { createSceneSyncHandler } from '../examples/server/scenesync.js';
import { createSessionService } from '../examples/server/sessions.js';

const png =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aHmQAAAAASUVORK5CYII=';

async function fixture(t, { getTranscripts, createAgent, ...options } = {}) {
  const service = createSessionService({
    appId: 'a'.repeat(32),
    certificate: 'b'.repeat(32),
    baseURL: 'https://example.test',
    createAgent:
      createAgent ??
      (() => ({
        start() {},
        stop() {},
        getTranscripts,
        updateSystemMessages: async () => {},
        speak: async () => {},
      })),
  });
  const handler = createSceneSyncHandler({
    service,
    authorize: (req) => {
      const match = /^Bearer (alice|bob)$/.exec(req.headers.authorization ?? '');
      return match?.[1] ?? null;
    },
    ...options,
  });
  const server = createServer(handler.handle).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    handler.close();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await service.close();
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  const api = (path, { body, user = 'alice', signal } = {}) =>
    fetch(`${base}/api/scenesync${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        ...(user ? { Authorization: `Bearer ${user}` } : {}),
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal,
    });
  const { id } = service.createSession('alice');
  return { id, path: `/sessions/${id}`, service, api, base };
}

function sse(reader) {
  const decoder = new TextDecoder();
  let buffered = '';
  return async (name) => {
    while (true) {
      const end = buffered.indexOf('\n\n');
      if (end >= 0) {
        const message = buffered.slice(0, end);
        buffered = buffered.slice(end + 2);
        if (!message.startsWith(`event: ${name}\n`)) continue;
        return JSON.parse(message.split('\ndata: ')[1]);
      }
      const chunk = await reader.read();
      assert.equal(chunk.done, false, `SSE stream closed before ${name}`);
      buffered += decoder.decode(chunk.value, { stream: true });
    }
  };
}

test(
  'SceneSync lists authorized sessions and reports confirmed voice lifecycle',
  { timeout: 8_000 },
  async (t) => {
    const transcript = { id: 'user:1', role: 'user', text: 'Camera ready', interrupted: false };
    let historyRequests = 0;
    const { id, path, service, api } = await fixture(t, {
      getTranscripts: () => {
        historyRequests += 1;
        return [transcript];
      },
    });
    assert.equal((await api('/sessions', { user: null })).status, 401);
    assert.deepEqual(await (await api('/sessions', { user: 'bob' })).json(), { sessions: [] });
    assert.equal((await api(path, { user: 'bob' })).status, 404);
    assert.equal((await api(`/events?sessionId=${id}`, { user: 'bob' })).status, 404);
    const list = await (await api('/sessions')).json();
    assert.deepEqual(list, {
      sessions: [
        {
          sessionId: id,
          channel: `aiui-${id}`,
          convoiRunning: false,
          glassesOnline: false,
          rtcConnected: null,
        },
      ],
    });
    const first = await (await api(path)).json();
    assert.deepEqual(first, {
      ...list.sessions[0],
      aiMode: 'collab',
      aiModeApplied: null,
      aiModeOverride: false,
      production: { scene: '', shot: '', take: 1, phase: 'preparation' },
      visualSharing: false,
      commands: [],
      tasks: [],
      frames: [],
      insights: [],
      transcript: [],
    });
    const response = await api(`/events?sessionId=${id}`);
    assert.match(response.headers.get('content-type'), /text\/event-stream/);
    const reader = response.body.getReader();
    const next = sse(reader);
    assert.deepEqual(await next('session.state'), { sessionId: id, snapshot: first });
    await service.startAgent(id, 'alice');
    assert.equal((await next('session.status')).convoiRunning, true);
    assert.deepEqual(await next('transcript.delta'), { sessionId: id, transcript });
    const updated = await (await api(path)).json();
    assert.deepEqual(updated.transcript, [transcript]);
    assert.equal(historyRequests, 1);
    assert.equal((await api(`${path}/director-token`, { body: {}, user: 'bob' })).status, 404);
    const director = await (await api(`${path}/director-token`, { body: {} })).json();
    assert.equal(director.appId, 'a'.repeat(32));
    assert.equal(director.channel, first.channel);
    assert.match(director.uid, /^director-/);
    assert.match(director.token, /^007/);
    await service.stopSession(id, 'alice');
    assert.deepEqual(await next('session.ended'), { sessionId: id });
    assert.equal((await reader.read()).done, true);
    assert.equal((await api(path)).status, 410);
  },
);

test(
  'SceneSync publishes business updates and records delivery after HUD acknowledgement',
  { timeout: 8_000 },
  async (t) => {
    const { id, path, api } = await fixture(t);
    const response = await api(`/events?sessionId=${id}`);
    const reader = response.body.getReader();
    const next = sse(reader);
    await next('session.state');
    const mode = await (await api(`${path}/mode`, { body: { mode: 'collab' } })).json();
    assert.equal(mode.snapshot.aiModeApplied, null);
    assert.deepEqual(await next('mode.updated'), {
      sessionId: id,
      aiMode: 'collab',
      aiModeApplied: null,
    });
    const { command } = await (
      await api(`${path}/commands`, { body: { text: 'Hold', requestFrame: true } })
    ).json();
    assert.equal(command.status, 'queued');
    assert.deepEqual(await next('command.updated'), { sessionId: id, command });
    const taskAction = async (action, task) => api(`${path}/tasks`, { body: { action, task } });
    const { task } = await (
      await taskAction('create', { title: 'Setup', sceneShot: 'Wide' })
    ).json();
    assert.equal(task.status, 'draft');
    const initialHud = await (await api(`${path}/hud-sync`)).json();
    assert.deepEqual(initialHud.commands, [command]);
    assert.deepEqual(initialHud.tasks, []);
    assert.equal((await next('session.status')).glassesOnline, true);
    const ack = await api(`${path}/hud-sync`, { body: { commandIds: [command.id] } });
    assert.deepEqual((await ack.json()).commands, []);
    assert.equal((await next('command.updated')).command.status, 'delivered');
    const { task: sent } = await (
      await taskAction('send', { id: task.id, revision: task.revision })
    ).json();
    assert.equal(sent.status, 'sent');
    assert.equal(
      (await taskAction('acknowledge', { id: task.id, revision: task.revision })).status,
      409,
    );
    const { task: acknowledged } = await (
      await taskAction('acknowledge', { id: sent.id, revision: sent.revision })
    ).json();
    assert.equal(acknowledged.status, 'acknowledged');
    assert.equal(acknowledged.revision, 3);
    const { task: confirmed } = await (
      await taskAction('confirm', { id: task.id, revision: acknowledged.revision })
    ).json();
    assert.equal(confirmed.status, 'confirmed');
    await reader.cancel();
  },
);

test(
  'SceneSync gates frame intake on visual sharing and keeps image bytes private',
  { timeout: 8_000 },
  async (t) => {
    const analyzed = [];
    const { id, path, api, base } = await fixture(t, {
      analyzeFrame: (context) => {
        analyzed.push(context);
        return { title: 'Test insight' };
      },
    });
    const root = await fetch(`${base}/scenesync`, { redirect: 'manual' });
    assert.equal(root.status, 308);
    assert.equal(root.headers.get('location'), '/scenesync/');
    assert.equal((await fetch(`${base}/scenesync/demo-seoul.jpg`)).status, 200);
    const response = await api(`/events?sessionId=${id}`);
    const reader = response.body.getReader();
    const next = sse(reader);
    await next('session.state');
    const upload = (imageDataUrl) =>
      api(`${path}/frames`, { body: { imageDataUrl, trigger: 'glasses_manual' } });
    assert.equal((await upload(png)).status, 409);
    await api(`${path}/visual-sharing`, { body: { enabled: true } });
    assert.equal((await upload(png.replace('image/png', 'image/jpeg'))).status, 400);
    const uploadResponse = await upload(png);
    assert.equal(uploadResponse.status, 201);
    const { frame } = await uploadResponse.json();
    assert.deepEqual(await next('frame.created'), { sessionId: id, frame });
    assert.equal((await next('insight.created')).insight.frameId, frame.id);
    assert.equal(analyzed[0].imageDataUrl, png);
    assert.equal(analyzed[0].aiMode, 'collab');
    const imagePath = frame.imageUrl.replace('/api/scenesync', '');
    assert.equal((await api(imagePath, { user: null })).status, 401);
    assert.equal((await api(imagePath, { user: 'bob' })).status, 404);
    const served = await api(imagePath);
    assert.equal(served.headers.get('content-type'), 'image/png');
    assert.equal(served.headers.get('cache-control'), 'no-store');
    assert.deepEqual(
      Buffer.from(await served.arrayBuffer()),
      Buffer.from(png.split(',')[1], 'base64'),
    );
    await api(`${path}/mode`, { body: { mode: 'paused' } });
    assert.equal((await upload(png)).status, 201);
    assert.equal(analyzed.length, 1);
    await reader.cancel();
  },
);

test(
  'SceneSync applies director modes and spoken commands to the running agent',
  { timeout: 8_000 },
  async (t) => {
    const updates = [];
    const { id, path, service, api } = await fixture(t, {
      createAgent: () => ({
        start() {},
        stop() {},
        getTranscripts: () => [],
        updateSystemMessages: async (messages) => {
          updates.push(messages[0].content);
        },
        speak: async () => {},
      }),
    });
    const response = await api(`/events?sessionId=${id}`);
    const reader = response.body.getReader();
    const next = sse(reader);
    await next('session.state');
    // Without a running agent the choice still steers analysis and voice stays unapplied.
    const early = await (await api(`${path}/mode`, { body: { mode: 'active' } })).json();
    assert.equal(early.snapshot.aiMode, 'active');
    assert.equal(early.snapshot.aiModeApplied, null);
    assert.deepEqual(await next('mode.updated'), {
      sessionId: id,
      aiMode: 'active',
      aiModeApplied: null,
    });
    assert.equal(updates.length, 0);
    await service.startAgent(id, 'alice');
    await next('session.status');
    const applied = await (await api(`${path}/mode`, { body: { mode: 'paused' } })).json();
    assert.equal(applied.snapshot.aiModeApplied, 'paused');
    // Task changes also refresh the agent's context, so later updates are expected.
    assert.ok(updates.length >= 1);
    assert.match(updates.at(-1), /暂停/);
    // Context refreshes can emit extra mode events; wait for the one we asserted.
    let modeEvent;
    do {
      modeEvent = await next('mode.updated');
    } while (modeEvent.aiModeApplied !== 'paused');
    assert.equal(modeEvent.aiMode, 'paused');
    const { command } = await (
      await api(`${path}/commands`, { body: { text: '把杯子移到桌面左侧', speakToGlasses: true } })
    ).json();
    // Announcements are published by the director browser over RTC.
    assert.equal(command.speech, 'rtc');
    assert.equal(command.status, 'queued');
    await reader.cancel();
  },
);

test(
  'SceneSync tracks scene, shot, take, shooting phase and readiness',
  { timeout: 8_000 },
  async (t) => {
    const updates = [];
    const { id, path, service, api } = await fixture(t, {
      createAgent: () => ({
        start() {},
        stop() {},
        getTranscripts: () => [],
        updateSystemMessages: async (messages) => {
          updates.push(messages[0].content);
        },
        speak: async () => {},
      }),
    });
    const response = await api(`/events?sessionId=${id}`);
    const reader = response.body.getReader();
    const next = sse(reader);
    await next('session.state');

    const initial = await (await api(path)).json();
    assert.deepEqual(initial.production, { scene: '', shot: '', take: 1, phase: 'preparation' });
    assert.equal(initial.aiModeOverride, false);

    const shot = await (
      await api(`${path}/production`, {
        body: { action: 'shot', scene: 'S03', shot: 'A', take: 2 },
      })
    ).json();
    assert.deepEqual(shot.snapshot.production, { scene: 'S03', shot: 'A', take: 2, phase: 'preparation' });
    assert.deepEqual(await next('production.updated'), {
      sessionId: id,
      production: { scene: 'S03', shot: 'A', take: 2, phase: 'preparation' },
    });

    // Readiness reflects unconfirmed tasks.
    const { task } = await (
      await api(`${path}/tasks`, { body: { action: 'create', task: { title: '移动主道具' } } })
    ).json();
    const check = await (await api(`${path}/production`, { body: { action: 'check' } })).json();
    assert.equal(check.readiness.ready, false);
    assert.equal(check.readiness.unconfirmed.length, 1);
    await api(`${path}/tasks`, { body: { action: 'send', task: { id: task.id, revision: task.revision } } });
    const sent = (await (await api(path)).json()).tasks[0];
    await api(`${path}/tasks`, {
      body: { action: 'acknowledge', task: { id: sent.id, revision: sent.revision } },
    });
    const acknowledged = (await (await api(path)).json()).tasks[0];
    await api(`${path}/tasks`, {
      body: { action: 'confirm', task: { id: acknowledged.id, revision: acknowledged.revision } },
    });
    const ready = await (await api(`${path}/production`, { body: { action: 'check' } })).json();
    assert.equal(ready.readiness.ready, true);

    // Rolling defaults to silent assistance and reaches the running agent.
    await service.startAgent(id, 'alice');
    await next('session.status');
    const rolling = await (await api(`${path}/production`, { body: { action: 'phase', phase: 'rolling' } })).json();
    assert.equal(rolling.snapshot.production.phase, 'rolling');
    assert.equal(rolling.snapshot.aiMode, 'silent');
    assert.equal(rolling.snapshot.aiModeApplied, 'silent');
    assert.match(updates.at(-1), /静默/);

    // A director override survives later phase changes.
    await api(`${path}/mode`, { body: { mode: 'active' } });
    const review = await (await api(`${path}/production`, { body: { action: 'phase', phase: 'review' } })).json();
    assert.equal(review.snapshot.aiMode, 'active');
    assert.equal(review.snapshot.aiModeOverride, true);
    await reader.cancel();
  },
);
