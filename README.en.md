# SceneSync · 片场同频

[中文](README.md) · [Try a prop reset](https://tyui99.github.io/SceneSync/) · [Watch the demo with sound](https://www.bilibili.com/video/BV12NCyzfEof/)

The camera has moved for the reverse angle. Which side of the book was the cup on when the actor reached for it?

With SceneSync, a director sends a cue from a browser. A prop assistant wearing Rokid glasses hears it read aloud, shares their view while moving the prop and sends a photo when their hand is out of frame. The director can come back to the task, compare photos and sign off.

[![A director sends a cue, the wearer moves a prop and the director reviews the result](docs/demo.gif)](https://www.bilibili.com/video/BV12NCyzfEof/)

The video combines an AI-generated film set with footage of a real desk exercise. In that single run, 36 seconds elapsed from dispatch to confirmation with one Mac and one pair of glasses. Multi-crew operation and time savings on a working set remain unverified.

## Try it without glasses

The [interactive walkthrough](https://tyui99.github.io/SceneSync/) uses simulated images. Switch roles, send a photo and drag the divider to check the reset. The [blocking study](https://tyui99.github.io/SceneSync/blocking.html) lets you scrub through two preset camera moves. Both have Chinese controls and need no API keys.

For a local two-tab rehearsal, use Node.js 24, npm and Chrome. The initial install requires network access.

```sh
git clone https://github.com/tyui99/SceneSync.git
cd SceneSync
npm ci
node scripts/prepare-agent.js
npm cache add @yodaos-pkg/ink@0.21.1
node scripts/scenesync-rehearsal.mjs
```

Open the printed address and select **完整排练**. Send a task from the console, acknowledge it in the virtual glasses and return a photo. Confirm it in the console. This exercises the local workflow only.

## How it works

- **Voice** — Shengwang (Agora) RTC carries audio. Conversational AI relays cues and answers questions. The language model and voice provider require separate configuration.
- **Vision** — A [separate relay](examples/server/scenesync-video.js) carries the live preview. Photos belong to [tasks](examples/server/scenesync.js) within the current session.
- **Control** — LAN mode supplies session context. Live [tool calls](examples/server/scenesync-assistant.js) require a verified public callback. The assistant can acknowledge a specific task on request. Only the director signs off.

The [hardware guide](docs/setup.md) is in Chinese and covers macOS, Rokid AIUI Studio, local credentials and Wi-Fi changes. Never publish device packages or private footage. See [security](SECURITY.md) and [contributing](CONTRIBUTING.md).

Derived from the YodaOS Project Agora AIUI SDK example. [MIT license](LICENSE). Third-party SDKs and services have their own terms.
