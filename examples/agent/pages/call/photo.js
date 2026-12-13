const MAX_PHOTO_BYTES = 8 * 1024 * 1024;

function photoBytes(data) {
  return ArrayBuffer.isView(data)
    ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
    : new Uint8Array(data);
}

// Chunk on Base64 triplet boundaries. Avoid spreading a full camera photo onto Ink's stack.
function encodePhoto(bytes) {
  const parts = [];
  for (let i = 0; i < bytes.length; i += 3072) {
    parts.push(btoa(String.fromCharCode(...bytes.subarray(i, i + 3072))));
  }
  return parts.join('');
}

export function validatePhoto(bytes, { maxBytes = MAX_PHOTO_BYTES, dataUrl = false } = {}) {
  if (!bytes.length) throw new Error('Camera returned an empty photo.');
  if (bytes.length > maxBytes) throw new Error('Photo too large. Try again.');
  const jpeg = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every(
    (value, i) => bytes[i] === value,
  );
  const tag = (start) => String.fromCharCode(...bytes.subarray(start, start + 4));
  const webp =
    bytes.length >= 20 &&
    tag(0) === 'RIFF' &&
    tag(8) === 'WEBP' &&
    ['VP8 ', 'VP8L', 'VP8X'].includes(tag(12)) &&
    new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(4, true) ===
      bytes.length - 8;
  if (!jpeg && !png && !webp) throw new Error('Unsupported photo format.');
  const encoded = encodePhoto(bytes);
  return dataUrl ? `data:image/${jpeg ? 'jpeg' : png ? 'png' : 'webp'};base64,${encoded}` : encoded;
}

// Serialize reads on one native track. Keep no image between requests.
const pendingReads = new WeakMap();
const previews = new WeakMap();
export function registerPreview(track) {
  const feed = {};
  previews.set(track, feed);
  return {
    frame(blob) {
      feed.resolve?.(blob);
    },
    close() {
      if (previews.get(track) === feed) previews.delete(track);
      feed.resolve?.(null);
    },
  };
}

function nextPreview(feed, signal) {
  return new Promise((resolve, reject) => {
    const cancel = () => finish(null);
    const timer = setTimeout(cancel, 4500);
    function finish(blob) {
      clearTimeout(timer);
      signal.removeEventListener('abort', cancel);
      delete feed.resolve;
      if (blob && !signal.aborted) resolve(blob);
      else reject(new Error('Frame unavailable.'));
    }
    feed.resolve = finish;
    signal.addEventListener('abort', cancel, { once: true });
    if (signal.aborted) cancel();
  });
}
export async function readCameraFrame(track, capture, current, longSide, quality) {
  const previous = pendingReads.get(track);
  const read = Promise.resolve(previous)
    .catch(() => {})
    .then(async () => {
      if (!current() || track.readyState === 'ended') throw new Error('Photo cancelled.');
      const bitmap = await capture.grabFrame();
      try {
        if (!current()) throw new Error('Photo cancelled.');
        if (typeof Canvas === 'function' && typeof Canvas.prototype?.convertToBlob === 'function') {
          const scale = Math.min(1, longSide / Math.max(bitmap.width, bitmap.height));
          const w = Math.max(1, Math.round(bitmap.width * scale));
          const h = Math.max(1, Math.round(bitmap.height * scale));
          const canvas = new Canvas(w, h);
          canvas.getContext('2d').drawImage(bitmap, 0, 0, w, h);
          return await canvas.convertToBlob({ type: 'image/jpeg', quality });
        }
        return await createImageBlob(bitmap, { type: 'image/jpeg', quality });
      } finally {
        bitmap.close?.();
      }
    });
  pendingReads.set(track, read);
  try {
    return await read;
  } finally {
    if (pendingReads.get(track) === read) pendingReads.delete(track);
  }
}

// The page mounts the native camera preview before the wearer confirms the shutter.
export async function captureInkPhoto(wx, signal, options) {
  if (signal.aborted) throw new Error('Photo cancelled.');
  const camera = wx.media?.createCameraContext?.();
  if (!camera?.takePhoto) throw new Error('Rokid camera unavailable.');
  const photo = await camera.takePhoto({
    quality: 'high',
    mode: 'default',
    enableSystemPreview: true,
  });
  if (signal.aborted) throw new Error('Photo cancelled.');
  return validatePhoto(photoBytes(photo?.data), options);
}

export async function capturePhoto(signal, options, borrowedTrack) {
  if (!navigator.mediaDevices?.getUserMedia || typeof ImageCapture !== 'function') {
    throw new Error('Camera unavailable on this device.');
  }
  let camera;
  function release() {
    for (const track of camera?.getTracks() || []) track.stop();
    camera = null;
  }
  signal.addEventListener('abort', release, { once: true });
  try {
    // A live publisher owns the camera until the wearer stops sharing. Never
    // acquire a second stream or stop a borrowed track after a still capture.
    if (!borrowedTrack)
      camera = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
    if (signal.aborted) throw new Error('Photo cancelled.');
    const track = borrowedTrack ?? camera.getVideoTracks()[0];
    if (!track) throw new Error('Camera unavailable on this device.');
    const feed = borrowedTrack && previews.get(track);
    const capture = feed ? null : new ImageCapture(track);
    const blob = feed
      ? await nextPreview(feed, signal)
      : borrowedTrack && typeof capture.grabFrame === 'function'
        ? await readCameraFrame(track, capture, () => !signal.aborted, 1280, 0.88)
        : await capture.takePhoto({
            mode: 'default',
            quality: 'normal',
            enableSystemPreview: !borrowedTrack,
          });
    release();
    if (signal.aborted) throw new Error('Photo cancelled.');
    if (blob?.data) return validatePhoto(photoBytes(blob.data), options);
    if (blob instanceof ArrayBuffer || ArrayBuffer.isView(blob))
      return validatePhoto(photoBytes(blob), options);
    if (!blob?.size) throw new Error('Camera returned an empty photo.');
    if (blob.size > (options?.maxBytes ?? MAX_PHOTO_BYTES))
      throw new Error('Photo too large. Try again.');
    const bytes = new Uint8Array(await blob.arrayBuffer());
    if (signal.aborted) throw new Error('Photo cancelled.');
    return validatePhoto(bytes, options);
  } finally {
    signal.removeEventListener('abort', release);
    release();
  }
}
