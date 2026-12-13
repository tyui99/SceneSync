import { randomBytes, timingSafeEqual } from 'node:crypto';
import { ServiceError } from './errors.js';
import { scenarios } from './scenesync-prompt.js';

// Only the launcher knows which fixed HTTPS host was verified against this boot.
// Neither Host nor any content supplied by the client can choose the callback URL.
export function entryDiagnostics() {
  try {
    const d = JSON.parse(process.env.SCENESYNC_ENTRY_DIAGNOSTICS || 'null');
    if (!d || !Number.isFinite(d.checkedAt)) return null;
    const { state, reason, checkedAt, roundTripMs, failures } = d;
    return { state, reason, checkedAt, roundTripMs, failures };
  } catch {
    return null;
  }
}

export function callbackOrigin() {
  const d = entryDiagnostics();
  const origin = process.env.SCENESYNC_PUBLIC_ORIGIN;
  if (
    process.env.SCENESYNC_ENTRY !== 'public' ||
    !origin ||
    d?.state !== 'verified' ||
    Date.now() - d.checkedAt > 18_000
  )
    return null;
  try {
    const url = new URL(origin);
    return url.protocol === 'https:' && url.origin === origin ? origin : null;
  } catch {
    return null;
  }
}

const readers = {
  acknowledgeSceneTask:
    '仅当佩戴者明确要求签收时调用。先查 getSceneTasks，传入目标待签收项的签收码。对象不清先问，不能验收或完成任务。',
  getSceneTasks:
    '查本次现场已下发的待办、签收状态和是否需要回传照片。询问下一项、待签收数、还差什么、哪项缺图或任务清单时调用。默认第1页。',
  getSceneStatus:
    '查本次现场的工作阶段、点位、任务计数、共享状态与最近照片回传情况。照片不等于核验通过。',
};

export function createSceneReaders(id) {
  const origin = callbackOrigin();
  if (!origin) return null;
  const key = randomBytes(32).toString('hex');
  const expected = Buffer.from(key);
  return {
    authorize(value) {
      const actual = Buffer.from(value ?? '');
      if (actual.length !== expected.length || !timingSafeEqual(expected, actual))
        throw new ServiceError(401, 'UNAUTHORIZED');
    },
    cloudTools: Object.entries(readers).map(([name, description]) => {
      const paged = name === 'getSceneTasks';
      const writing = name === 'acknowledgeSceneTask';
      const properties = writing
        ? { receipt: { type: 'string', description: '本轮查询返回的签收码' } }
        : paged
          ? { page: { type: 'integer', description: '从 1 开始，每页 6 项。未指定传 1。' } }
          : {};
      return {
        type: 'function',
        function: {
          name,
          description,
          parameters: {
            type: 'object',
            properties,
            required: Object.keys(properties),
            additionalProperties: false,
          },
        },
        execution: { mode: 'sync' },
        server: {
          method: 'POST',
          url: origin + '/api/scenesync/assistant/' + id,
          headers: {
            'X-SceneSync-Key': key,
            'Content-Type': 'application/json',
            'ngrok-skip-browser-warning': '1',
          },
          body: {
            name,
            ...(writing ? { receipt: '{{args.receipt}}' } : {}),
            ...(paged && { page: '{{args.page}}' }),
          },
          timeout_ms: 3000,
        },
      };
    }),
  };
}

export function pendingTasks(state) {
  // Match the glasses' default selection, including ties in updatedAt.
  const items = state.tasks
    .filter((t) => t.sceneRevision === state.sceneRevision)
    .sort((a, b) => a.updatedAt - b.updatedAt);
  return [
    ...items.filter((t) => t.status === 'sent'),
    ...items.filter((t) => t.status === 'acknowledged').reverse(),
  ];
}

// An image belongs to exactly one acknowledged revision. Time is not proof
// of association: a different task can return a photo at the same instant.
export function matchesTaskPhoto(state, task, frame) {
  return Boolean(
    frame &&
    task?.status === 'acknowledged' &&
    task.sceneRevision === state.sceneRevision &&
    frame.sceneRevision === state.sceneRevision &&
    frame.taskId === task.id &&
    frame.taskRevision === task.revision,
  );
}

export function hasPhoto(state, task) {
  return (
    state.visualSharing &&
    [...state.images.values()].some(({ frame }) => matchesTaskPhoto(state, task, frame))
  );
}

export function confirmedCount(state) {
  return state.tasks.filter(
    (t) => t.sceneRevision === state.sceneRevision && t.status === 'confirmed',
  ).length;
}

export function readScene(state, { name, page = 1 }) {
  if (
    typeof name !== 'string' ||
    !Object.hasOwn(readers, name) ||
    !Number.isInteger(page) ||
    page < 1 ||
    page > 17
  )
    throw new ServiceError(400, 'INVALID_QUERY');
  if (state.aiMode === 'paused') throw new ServiceError(409, 'AGENT_QUIET');
  const pending = pendingTasks(state);
  const sent = pending.filter((t) => t.status === 'sent').length;
  const summary = {
    待签收: sent,
    已签收待核验: pending.length - sent,
    已确认: confirmedCount(state),
    // A recent picture can belong to a different task or predate sign-off.
    // Count only acknowledged revisions that still need their own evidence.
    已签收缺回图: state.visualSharing
      ? pending.filter((t) => t.status === 'acknowledged' && t.requiresPhoto && !hasPhoto(state, t))
          .length
      : null,
  };
  if (name === 'getSceneStatus') {
    const p = state.production;
    const scene = scenarios[p.scenario] ?? scenarios.film;
    const latest =
      state.visualSharing &&
      [...state.images.values()].findLast(
        ({ frame }) => frame.sceneRevision === state.sceneRevision,
      );
    return {
      ...summary,
      阶段: scene.stages[p.phase],
      区域: p.scene,
      点位: p.shot,
      轮次: p.take,
      画面共享: state.visualSharing,
      最近照片回传时间: latest ? new Date(latest.frame.createdAt).toISOString() : null,
    };
  }
  return {
    ...summary,
    页码: page,
    总页数: Math.ceil(pending.length / 6),
    待办: pending.slice(6 * (page - 1), 6 * page).map((t) => ({
      ...(t.status === 'sent' && { 签收码: t.id + '.' + t.revision }),
      内容: t.title,
      点位: t.sceneShot?.slice(0, 80),
      状态: t.status === 'sent' ? '待签收' : '已签收待核验',
      回传要求: !t.requiresPhoto
        ? '无'
        : t.status === 'sent'
          ? '签收后回传照片'
          : hasPhoto(state, t)
            ? '本任务已回图，待人工核验'
            : state.visualSharing
              ? '待拍照回传'
              : '请负责人先开启共享',
    })),
  };
}

// A reminder refers to a particular revision. Signing, editing or withdrawing
// the task immediately invalidates it. New photos also clear a photo reminder.
export function reminderKind(state, task) {
  if (
    !task ||
    !['collab', 'active'].includes(state.aiMode) ||
    ['rolling', 'review'].includes(state.production.phase)
  )
    return null;
  if (task.status === 'sent') return 'receipt';
  if (
    task.status === 'acknowledged' &&
    task.requiresPhoto &&
    state.visualSharing &&
    !hasPhoto(state, task)
  )
    return 'photo';
  return null;
}

// Eligibility is independent of the clock. A phase change or an explicit
// nudge can surface an omission immediately, without changing everyday timers.
export function reminderDue(state, task, now) {
  const kind = reminderKind(state, task);
  return !!kind && now - task.updatedAt >= (kind === 'receipt' ? 15000 : 40000);
}
