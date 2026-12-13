# SceneSync · 片场同频

[中文](README.md) · [Try a prop reset](https://tyui99.github.io/SceneSync/) · [Watch the demo with sound](https://www.bilibili.com/video/BV12NCyzfEof/)

“I wasn’t waiting for you.”

A key turns in the lock. She lifts a red cup with her left hand and takes a sip before she speaks. That half-second gives her away.

Now the crew moves in for a close-up. Someone shifted the table to make room for the camera. She reaches out on the same beat and finds empty space.

SceneSync pairs a director’s web console with Rokid glasses. The director sends a cue and goes back to working with the actor. The prop assistant hears the cue, shares a live view while resetting the cup, then sends a photo from the glasses. The director can compare the two photos and sign off when ready.

[![A director sends a cue, the wearer moves a prop and the director reviews the result](docs/demo.gif)](https://www.bilibili.com/video/BV12NCyzfEof/)

The video combines an AI-generated film set with footage of a real desk exercise. In that single run, 36 seconds elapsed from dispatch to confirmation with one Mac and one pair of glasses. Multi-crew operation and time savings on a working set remain unverified.

[Watch the hands-free reset on Xiaohongshu](https://www.xiaohongshu.com/explore/6b1e65a9000000000f029b97) · [Project photo essay](https://www.xiaohongshu.com/explore/6b1e58ca0000000014022b14) · [Blocking study on Bilibili](https://www.bilibili.com/video/BV1e8CyzkEQe/)

## What happens at the reshoot?

Three weeks later, a new crew member finds a dozen nearly identical photos of that desk. Which one did the director approve?

Today, photos stay in the current session. Next, I want the script supervisor to be able to export a selected photo with the scene, shot, take and a short note. “Left hand. Sip before the line.” That tells the next person why the cup belongs there.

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

The [hardware guide](docs/setup.md) is in Chinese and covers macOS, Rokid AIUI Studio, local credentials and Wi-Fi changes.

[Contributing](CONTRIBUTING.md) · [Security](SECURITY.md) · [Credits](docs/setup.md#来源和边界) · [MIT](LICENSE)
