import { transcriptSnapshot } from '../../src/transcripts.js';
import { bounded } from '../../src/errors.js';
import { ServiceError } from './errors.js';

// RTM partials usually replace the final line only. A client with an exact
// revision can reuse a prefix. Older readers still receive complete snapshots.
function sameLine(a, b) {
  return (
    a?.id === b.id &&
    a.text === b.text &&
    a.status === b.status &&
    a.interrupted === b.interrupted &&
    a.role === b.role
  );
}

export function createLiveCaptions(browser, connection, reportStatus, onPhotoLuminance) {
  let revision = 0;
  let status = 'connecting';
  let messages = [];
  let closed = false;
  let closePromise;
  let subscription;
  let generation = 0;
  let retry;
  let retries = 0;
  let opening;
  const waiters = new Set();
  const observers = new Set();
  const recent = new Map([[0, messages]]);

  function snapshot(after, compact) {
    const before = compact && recent.get(after);
    if (!before) return { revision, status, messages };
    let keep = 0;
    while (keep < messages.length && sameLine(before[keep], messages[keep])) keep++;
    return { revision, status, keep, messages: messages.slice(keep) };
  }
  function publish() {
    revision++;
    recent.set(revision, messages);
    if (recent.size > 6) recent.delete(recent.keys().next().value);
    for (const finish of waiters) finish();
  }
  function changeStatus(next) {
    if (next === status) return;
    status = next;
    reportStatus(next);
    publish();
  }

  function connect() {
    const version = ++generation;
    const current = () => !closed && version === generation;
    const prior = messages;
    const onUpdate = (entries) => {
      if (!current()) return;
      const previous = messages.at(-1);
      // A recovered browser starts with an empty RTM reducer. Retain the
      // bounded pre-recovery turns until newer turns naturally replace them.
      messages = transcriptSnapshot(prior.length ? [...prior, ...entries] : entries);
      publish();
      const latest = messages.at(-1);
      if (!latest || sameLine(previous, latest)) return;
      for (const listener of observers) {
        try {
          listener(latest);
        } catch {
          /* A viewer cannot disrupt the glasses subscription. */
        }
      }
    };
    const onState = (state) => {
      if (!current()) return;
      let next = state?.status ?? state;
      if (next === 'closed') next = status === 'failed' ? 'failed' : 'disconnected';
      if (!['connecting', 'connected', 'disconnected', 'failed'].includes(next)) return;
      changeStatus(next);
      if (next === 'connecting') return;
      clearTimeout(opening);
      if (state?.retryable === false) {
        clearTimeout(retry);
        generation++;
        return;
      }
      if (next === 'connected') {
        clearTimeout(retry);
        retry = null;
        retries = 0;
        return;
      }
      // Let the SDK reconnect a transient link first. A crashed subscriber
      // needs a fresh browser context, never a second simultaneous RTM login.
      if (retry || retries >= 3) return;
      const delay = next === 'failed' ? 800 * 2 ** retries : 10000;
      retry = setTimeout(async () => {
        if (!current()) return;
        retry = null;
        retries++;
        generation++;
        const previous = subscription;
        const result = await bounded(() => previous?.close(), 3000);
        if (closed) return;
        if (result !== 'complete') return changeStatus('failed');
        subscription = undefined;
        connect();
      }, delay);
      retry.unref?.();
    };
    changeStatus('connecting');
    opening = setTimeout(() => onState('failed'), 20000);
    opening.unref?.();
    try {
      subscription = browser.subscribe(connection, { onUpdate, onState, onPhotoLuminance });
      Promise.resolve(subscription.ready).catch(() => onState('failed'));
    } catch {
      onState('failed');
    }
  }
  connect();

  return {
    observe(listener) {
      if (!closed) observers.add(listener);
      return () => observers.delete(listener);
    },
    waitForGreeting(timeout = 1500) {
      return bounded(() => subscription?.ready, timeout);
    },
    async sendPhoto(image, mimeType, trial) {
      if (closed || status !== 'connected' || !subscription?.sendPhoto)
        throw new ServiceError(503, 'PHOTO_UNAVAILABLE');
      const sender = subscription;
      let result;
      // The in-page receipt has its own 12 s timeout. Bound the browser call
      // as well so a hung renderer cannot leave photoPending set forever.
      const outcome = await bounded(async () => {
        result = await sender.sendPhoto(image, mimeType, trial);
      }, 18000);
      if (outcome === 'timeout') throw new ServiceError(504, 'PHOTO_RECEIPT_TIMEOUT');
      if (result === 'dark') throw new ServiceError(422, 'PHOTO_DARK');
      if (result === 'invalid') throw new ServiceError(400, 'INVALID_PHOTO');
      if (result === 'busy') throw new ServiceError(409, 'PHOTO_BUSY');
      if (result === 'timeout') throw new ServiceError(504, 'PHOTO_RECEIPT_TIMEOUT');
      if (result !== 'received') throw new ServiceError(502, 'PHOTO_NOT_CONFIRMED');
    },
    read(after, signal, timeout, compact = false) {
      if (closed) throw new ServiceError(410, 'SESSION_ENDED');
      if (after !== revision || signal?.aborted) return snapshot(after, compact);
      if (waiters.size >= 4) throw new ServiceError(429, 'CAPTION_LISTENER_LIMIT');
      return new Promise((resolve) => {
        function finish() {
          clearTimeout(timer);
          signal?.removeEventListener('abort', finish);
          waiters.delete(finish);
          resolve(snapshot(after, compact));
        }
        const timer = setTimeout(finish, timeout);
        waiters.add(finish);
        signal?.addEventListener('abort', finish, { once: true });
      });
    },
    close() {
      if (!closed) {
        closed = true;
        clearTimeout(retry);
        clearTimeout(opening);
        observers.clear();
        recent.clear();
        messages = [];
        for (const finish of waiters) finish();
        closePromise = Promise.resolve().then(() => subscription?.close());
      }
      return closePromise;
    },
  };
}
