import { randomBytes } from 'node:crypto';
import { WebSocketServer, WebSocket } from 'ws';
import { ServiceError } from './errors.js';

// One continuous camera-only recorder per glasses session. No persisted media or
// shared room passwords. Browser WebSockets cannot set an Authorization header,
// so grant a short-lived, single-use ticket via the authenticated HTTP API.
const formats = new Set([
  'image/jpeg',
  'video/webm;codecs=vp8,opus',
  'video/webm;codecs=vp8',
  'video/webm',
  'video/mp4',
]);
const limit = 2 * 1024 * 1024;
const send = (socket, data) => {
  if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(data));
};
const close = (socket) => {
  if (socket?.readyState === WebSocket.OPEN) socket.close(1000);
};

export function createVideoRelay({ now, allowed }) {
  const rooms = new Map();
  const tickets = new Map();
  const sockets = new WebSocketServer({
    noServer: true,
    maxPayload: limit,
    perMessageDeflate: false,
  });

  function ticket(id, role) {
    for (const [key, grant] of tickets) if (grant.until <= now()) tickets.delete(key);
    if (!allowed(id)) throw new ServiceError(409, 'VISUAL_SHARING_DISABLED');
    if (tickets.size >= 160) throw new ServiceError(429, 'VIDEO_LIMIT');
    const key = randomBytes(32).toString('base64url');
    tickets.set(key, { id, role, until: now() + 60_000 });
    return key;
  }

  function drop(id) {
    for (const [key, grant] of tickets) if (grant.id === id) tickets.delete(key);
    const room = rooms.get(id);
    rooms.delete(id);
    if (!room) return;
    close(room.camera);
    for (const viewer of room.viewers) close(viewer);
  }

  function startStream(room) {
    room.resetting = false;
    room.started = false;
    room.lastPacket = now();
    for (const viewer of room.viewers) {
      viewer.preview = false;
      viewer.deferred = false;
      send(viewer, { type: 'stream', mime: room.mime });
    }
    room.deferred = false;
  }

  // A late subscriber needs a container header and a keyframe. Starting a fresh
  // recorder keeps memory bounded, even if the previous stream ran for minutes.
  function restart(room) {
    if (!room.camera || room.resetting) return;
    room.resetting = true;
    send(room.camera, { type: 'restart' });
  }

  function releaseBridge(room, socket) {
    if (room.forwarder !== socket) return;
    room.forwarder = null;
    if (room.deferred && room.camera) restart(room);
    room.deferred = false;
  }

  function connect(socket) {
    socket.on('error', () => socket.terminate());
    if (sockets.clients.size > 80) return socket.terminate();
    let grant;
    let room;
    let alive = true;
    const deadline = setTimeout(() => socket.terminate(), 5000);
    socket.on('pong', () => {
      alive = true;
    });
    socket.alive = () => {
      if (!alive) return socket.terminate();
      alive = false;
      if (socket.readyState === WebSocket.OPEN) socket.ping();
    };
    socket.on('close', () => {
      clearTimeout(deadline);
      if (!room || rooms.get(grant.id) !== room) return;
      room.viewers.delete(socket);
      releaseBridge(room, socket);
      if (room.camera === socket) {
        room.camera = null;
        for (const viewer of room.viewers) send(viewer, { type: 'ended' });
      }
      if (!room.camera && !room.viewers.size) rooms.delete(grant.id);
    });
    socket.on('message', (bytes, binary) => {
      if (!grant) {
        if (binary || bytes.length > 1024) return socket.terminate();
        let hello;
        try {
          hello = JSON.parse(bytes.toString());
        } catch {
          return socket.terminate();
        }
        grant = tickets.get(hello?.ticket);
        if (!grant || grant.until <= now() || !allowed(grant.id)) return socket.terminate();
        tickets.delete(hello.ticket);
        clearTimeout(deadline);
        const id = grant.id;
        room = rooms.get(id) ?? { camera: null, viewers: new Set() };
        rooms.set(id, room);
        if (grant.role === 'camera') {
          if (!formats.has(hello.mime)) return socket.terminate();
          close(room.camera);
          room.camera = socket;
          room.lastRetry = 0;
          room.mime = hello.mime;
          startStream(room);
          send(socket, { type: 'ready' });
        } else {
          if (room.viewers.size >= 6) return socket.terminate();
          room.viewers.add(socket);
          socket.viewerId = randomBytes(24).toString('base64url');
          send(socket, { type: 'ready', viewerId: socket.viewerId });
          // Do not reset the live recorder underneath an RTC publisher. Late
          // viewers use RTC until the bridge leaves the channel.
          if (room.forwarder) {
            socket.deferred = room.deferred = true;
            return;
          }
          if (room.camera) {
            if (room.started) restart(room);
            else send(socket, { type: 'stream', mime: room.mime });
          }
        }
        return;
      }
      if (rooms.get(grant.id) !== room || !allowed(grant.id)) return socket.terminate();
      if (room.camera !== socket) {
        if (!room.viewers.has(socket) || binary || bytes.length > 100) return socket.terminate();
        if (bytes.toString() === 'restart' && !room.camera) {
          socket.preview = false;
          return;
        }
        if (bytes.toString() === 'release') return releaseBridge(room, socket);
        // One incompatible viewer must not interrupt a working second
        // monitor or a live RTC forward. The camera limits retries per consent.
        if (
          bytes.toString() === 'codec' &&
          room.viewers.size === 1 &&
          room.camera &&
          room.started &&
          !room.resetting &&
          !room.forwarder
        ) {
          room.resetting = true;
          send(room.camera, { type: 'codec' });
          return;
        }
        if (bytes.toString() === 'restart' && (!room.lastRetry || now() - room.lastRetry >= 3500)) {
          if (room.forwarder && room.forwarder !== socket) {
            socket.deferred = room.deferred = true;
            return;
          }
          room.lastRetry = now();
          restart(room);
        }
        return;
      }
      if (!binary) {
        let message;
        try {
          message = JSON.parse(bytes.toString());
        } catch {
          return socket.terminate();
        }
        if (message?.type !== 'reset') return socket.terminate();
        startStream(room);
        return;
      }
      if (room.resetting || !bytes.length) return;
      room.lastPacket = now();
      room.started = true;
      for (const viewer of room.viewers) {
        if (viewer.deferred || viewer.readyState !== WebSocket.OPEN) continue;
        // Never skip arbitrary inter-frame bytes or accumulate seconds of stale video.
        if (viewer.bufferedAmount > limit) viewer.terminate();
        else viewer.send(bytes, { binary: true });
      }
    });
  }

  const timer = setInterval(() => {
    for (const socket of sockets.clients) socket.alive?.();
    for (const [id, room] of rooms) {
      if (!allowed(id)) drop(id);
      else if (room.camera && now() - room.lastPacket > 15000) room.camera.terminate();
    }
  }, 7000);
  timer.unref();

  return {
    ticket,
    drop,
    // HTTP ingress reuses authenticated live viewers. No frame history or photo records.
    preview(id, bytes) {
      const room = rooms.get(id);
      if (!room || room.camera || !allowed(id)) return false;
      room.lastPacket = now();
      room.started = true;
      room.mime = 'image/jpeg';
      let delivered = false;
      for (const viewer of room.viewers) {
        if (viewer.readyState !== WebSocket.OPEN || viewer.bufferedAmount > 131072) continue;
        if (!viewer.preview) send(viewer, { type: 'stream', mime: room.mime });
        viewer.preview = true;
        viewer.send(bytes, { binary: true });
        delivered = true;
      }
      return delivered;
    },
    claim(id, viewerId) {
      const room = rooms.get(id);
      if (
        !room ||
        (!room.camera && room.mime !== 'image/jpeg') ||
        !room.started ||
        now() - room.lastPacket > 5000
      )
        throw new ServiceError(409, 'NO_ACTIVE_VIDEO');
      const viewer = [...room.viewers].find(
        (v) => v.viewerId === viewerId && v.readyState === WebSocket.OPEN,
      );
      if (!viewer || (room.forwarder && room.forwarder !== viewer))
        throw new ServiceError(409, 'BRIDGE_BUSY');
      room.forwarder = viewer;
    },
    upgrade(request, socket, head) {
      if (request.url !== '/api/scenesync/video') return socket.destroy();
      sockets.handleUpgrade(request, socket, head, connect);
    },
    close() {
      clearInterval(timer);
      for (const socket of sockets.clients) socket.terminate();
      sockets.close();
      rooms.clear();
      tickets.clear();
    },
  };
}
