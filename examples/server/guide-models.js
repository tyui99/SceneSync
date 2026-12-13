// Server-only BYOK configuration. Keep vendor keys out of the glasses bundle.
// LLM: OpenAI-compatible endpoint that the Shengwang cloud can reach (public HTTPS).
// Allow a MiniMax conversation while keeping OpenDev available for vision.
export function guideModels(env = process.env) {
  if (env.SCENESYNC_VOICE_PROVIDER?.trim() === 'minimax' || !env.OPENDEV_API_KEY?.trim()) {
    return miniMaxModels(env);
  }
  const required = (name) => {
    const value = env[name]?.trim();
    if (!value || /^(replace[-_]|your[-_]|<)/i.test(value))
      throw new Error(`Set ${name} in examples/server/.env.shengwang.`);
    return value;
  };
  const endpoint = (name, fallback) => {
    const value = env[name]?.trim() || fallback;
    let parsed;
    try {
      parsed = new URL(value);
    } catch {
      throw new Error(`Set ${name} to a valid HTTPS Chat Completions endpoint.`);
    }
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password)
      throw new Error(`Set ${name} to an HTTPS endpoint without credentials.`);
    if (parsed.search || parsed.hash)
      throw new Error(`Set ${name} to an HTTPS endpoint without query or fragment.`);
    return value;
  };

  const llmKey = required('OPENDEV_API_KEY');
  const url = endpoint('OPENDEV_LLM_URL', 'https://api.openai-next.com/v1/chat/completions');
  const model = env.OPENDEV_LLM_MODEL?.trim() || 'gpt-6.2-astra';

  // 声网 generic_http 会向该地址 POST /audio/speech 并读取 PCM 流。
  const ttsUrl = endpoint('OPENDEV_TTS_URL', 'https://api.openai-next.com/v1/audio/speech');
  const ttsModel = env.OPENDEV_TTS_MODEL?.trim() || 'qwen3-tts-flash';
  const ttsVoice = env.OPENDEV_TTS_VOICE?.trim() || 'Cherry';
  const ttsSampleRate = Number(env.OPENDEV_TTS_SAMPLE_RATE || 24000);

  return {
    asr: { vendor: 'fengming', language: 'zh-CN' },
    llm: {
      url,
      api_key: llmKey,
      params: { model },
    },
    tts: {
      vendor: 'generic_http',
      // ConvoAI reads endpoint and auth here. Only synthesis options belong in params.
      url: ttsUrl,
      headers: { Authorization: `Bearer ${llmKey}` },
      params: {
        model: ttsModel,
        voice: ttsVoice,
        sample_rate: ttsSampleRate,
        response_format: 'pcm',
      },
    },
  };
}

function miniMaxModels(env) {
  const required = (name) => {
    const value = env[name]?.trim();
    if (!value || /^(replace[-_]|your[-_]|<)/i.test(value))
      throw new Error(`Set ${name} in examples/server/.env.shengwang.`);
    return value;
  };
  const llmKey = required('MINIMAX_LLM_API_KEY');
  const ttsKey = required('MINIMAX_TTS_API_KEY');
  const url = env.MINIMAX_LLM_URL?.trim() || 'https://api.minimax.cn/v1/chat/completions';
  let endpoint;
  try {
    endpoint = new URL(url);
  } catch {
    throw new Error('Set MINIMAX_LLM_URL to a valid HTTPS Chat Completions endpoint.');
  }
  if (
    endpoint.protocol !== 'https:' ||
    endpoint.username ||
    endpoint.password ||
    endpoint.search ||
    endpoint.hash
  )
    throw new Error(
      'Set MINIMAX_LLM_URL to an HTTPS endpoint without credentials, query or fragment.',
    );
  const model = env.MINIMAX_LLM_MODEL?.trim() || 'MiniMax-M3';
  return {
    asr: { vendor: 'fengming', language: 'zh-CN' },
    llm: {
      url,
      api_key: llmKey,
      params: { model, ...(model === 'MiniMax-M3' ? { thinking: { type: 'disabled' } } : {}) },
    },
    tts: {
      vendor: 'minimax',
      params: {
        key: ttsKey,
        ...(env.MINIMAX_GROUP_ID?.trim() ? { group_id: env.MINIMAX_GROUP_ID.trim() } : {}),
        model: env.MINIMAX_TTS_MODEL?.trim() || 'speech-2.8-turbo',
        voice_setting: { voice_id: env.MINIMAX_TTS_VOICE_ID?.trim() || 'female-shaonv' },
        audio_setting: { sample_rate: 16000 },
      },
    },
  };
}
