// The speech gateway returns a RIFF/WAV container while the director's browser
// publishes raw PCM frames into the Agora channel, so the container is stripped
// here and the set hears the announcement without any public callback URL.

const endpoint = process.env.OPENDEV_TTS_URL || 'https://api.openai-next.com/v1/audio/speech';
const model = process.env.OPENDEV_TTS_MODEL || 'qwen3-tts-flash';
const voice = process.env.OPENDEV_TTS_VOICE || 'Cherry';
const sampleRate = Number(process.env.OPENDEV_TTS_SAMPLE_RATE || 24_000);

export const speechSampleRate = sampleRate;

function pcmOf(buffer) {
  if (buffer.subarray(0, 4).toString('latin1') !== 'RIFF') return buffer;
  let offset = 12;
  while (offset + 8 <= buffer.length) {
    const id = buffer.subarray(offset, offset + 4).toString('latin1');
    const size = buffer.readUInt32LE(offset + 4);
    const start = offset + 8;
    if (id === 'data') return buffer.subarray(start, Math.min(start + size, buffer.length));
    offset = start + size + (size % 2);
  }
  return buffer.subarray(44);
}

export async function synthesize(text, { apiKey, signal } = {}) {
  if (!apiKey) throw Object.assign(new Error('TTS key is not configured.'), { code: 'TTS_UNAVAILABLE' });
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({
      model,
      input: text,
      voice,
      response_format: 'pcm',
      sample_rate: sampleRate,
    }),
    signal: signal ?? AbortSignal.timeout(30_000),
  });
  if (!response.ok)
    throw Object.assign(new Error('The speech gateway failed.'), { code: 'TTS_FAILED' });
  return pcmOf(Buffer.from(await response.arrayBuffer()));
}
