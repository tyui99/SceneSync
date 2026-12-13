import test from 'node:test';
import assert from 'node:assert/strict';
import { guideModels } from '../examples/server/guide-models.js';

const keys = { MINIMAX_LLM_API_KEY: 'test-llm-key', MINIMAX_TTS_API_KEY: 'test-tts-key' };

test('workshop model overrides keep vendor credentials on the server and preserve Chinese ASR', () => {
  const result = guideModels({
    ...keys,
    MINIMAX_LLM_URL: 'https://models.example.test/v1/chat/completions',
    MINIMAX_LLM_MODEL: 'event-vision-model',
    MINIMAX_TTS_MODEL: 'event-speech-model',
    MINIMAX_TTS_VOICE_ID: 'event-voice',
    MINIMAX_GROUP_ID: 'event-group',
  });
  assert.deepEqual(result.asr, { vendor: 'fengming', language: 'zh-CN' });
  assert.equal(result.llm.url, 'https://models.example.test/v1/chat/completions');
  assert.equal(result.llm.params.model, 'event-vision-model');
  assert.equal(result.llm.api_key, keys.MINIMAX_LLM_API_KEY);
  assert.equal(result.tts.params.key, keys.MINIMAX_TTS_API_KEY);
  assert.equal(result.tts.params.model, 'event-speech-model');
  assert.equal(result.tts.params.voice_setting.voice_id, 'event-voice');
  assert.equal(result.tts.params.group_id, 'event-group');
  assert.equal('group_id' in guideModels(keys).tts.params, false);
});

test('model setup rejects placeholder keys and URLs with embedded credentials', () => {
  for (const key of ['', ' ', 'replace-with-key', '<MINIMAX_API_KEY>']) {
    assert.throws(() => guideModels({ ...keys, MINIMAX_LLM_API_KEY: key }), /MINIMAX_LLM_API_KEY/);
  }
  for (const url of [
    'http://models.test',
    'https://user:private@models.test',
    'https://models.test?key=private',
    'https://models.test/#private',
  ]) {
    assert.throws(() => guideModels({ ...keys, MINIMAX_LLM_URL: url }), /MINIMAX_LLM_URL/);
  }
});

test('thinking is disabled only for MiniMax-M3', () => {
  assert.deepEqual(guideModels(keys).llm.params, {
    model: 'MiniMax-M3',
    thinking: { type: 'disabled' },
  });
  for (const model of ['MiniMax-M3', 'MiniMax-M4', 'MiniMax-M3.1-Flash']) {
    const params = guideModels({ ...keys, MINIMAX_LLM_MODEL: model }).llm.params;
    assert.equal(params.model, model);
    if (model === 'MiniMax-M3') assert.deepEqual(params.thinking, { type: 'disabled' });
    else assert.equal('thinking' in params, false);
  }
});
