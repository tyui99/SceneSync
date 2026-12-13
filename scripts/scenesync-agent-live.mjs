import { AgoraClient, Area } from 'agora-agents';
import agoraToken from 'agora-token';
import { sceneSyncGreeting, sceneSyncInstructions } from '../examples/server/scenesync-prompt.js';

// Starts the cloud assistant on the fixed direct-connect channel so the glasses
// can hold a call without reaching the business backend.
const { ConvoAITokenBuilder } = agoraToken;
const appId = process.env.AGORA_APP_ID;
const certificate = process.env.AGORA_APP_CERTIFICATE;
const channel = process.argv[2] || 'scene-sync-demo';
const client = new AgoraClient({ area: Area.CN, appId, appCertificate: certificate, timeoutInSeconds: 20, maxRetries: 0 });
const wearer = 'aiui-wearer-01';
const agentUid = `agent-${channel}`;
const token = ConvoAITokenBuilder.buildToken(appId, certificate, channel, agentUid, 7200, 7200);
const { guideModels } = await import('../examples/server/guide-models.js');
const models = guideModels(process.env);
const { data, rawResponse } = await client.agents.start({
  appid: appId,
  name: `${channel}-live`,
  properties: {
    channel,
    token,
    agent_rtc_uid: agentUid,
    remote_rtc_uids: [wearer],
    enable_string_uid: true,
    interruption: { enable: true },
    advanced_features: { enable_rtm: true },
    parameters: { data_channel: 'rtm' },
    asr: models.asr,
    llm: {
      ...models.llm,
      system_messages: [{ role: 'system', content: sceneSyncInstructions }],
      max_history: 15,
      greeting_message: sceneSyncGreeting,
      failure_message: '抱歉，暂时没能回答，请再试一次。',
      input_modalities: ['text', 'image'],
      style: 'openai',
    },
    tts: models.tts,
    idle_timeout: 600,
  },
}, { headers: { Authorization: `agora token=${token}` } }).withRawResponse();
console.log(JSON.stringify({ status: rawResponse.status, agentId: data.agent_id, channel, wearer }));
const stop = async () => {
  await client.agents.stop({ appid: appId, agentId: data.agent_id }, { headers: { Authorization: `agora token=${token}` } }).catch(() => {});
  process.exit(0);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
setInterval(() => {}, 60_000);
