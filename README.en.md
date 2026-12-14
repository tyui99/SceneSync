[![SceneSync · Rokid smart glasses and Agora voice for on-set collaboration](docs/readme/scenesync.svg)](https://tyui99.github.io/SceneSync/#film)

**A live call shows what’s happening. What happens after everyone hangs up?** SceneSync pairs a first-person view from smart glasses with a voice assistant that tracks each task. Ask what’s still open and it can tell a photo waiting for review from a job the lead has approved.

On a film set or during event setup, the crew can keep both hands free, the lead can review the work remotely, and the next shift can see what still needs attention.

[Try the walkthrough](https://tyui99.github.io/SceneSync/#film) · [Watch the 43-second device demo](https://www.bilibili.com/video/BV12NCyzfEof/) · [Local setup](#try-it-without-glasses) · [中文](README.md)

[![A simulated prop reset. The director marks the mug, the wearer asks the assistant what to photograph, and the director reviews and approves the change.](docs/readme/flow-en.webp)](https://tyui99.github.io/SceneSync/#film)

*12-second loop · Simulated glasses display and director view with AI-generated scenery. [Try the steps yourself](https://tyui99.github.io/SceneSync/#film).*

## One reset, three perspectives

**The director points.** “Move it to the right” means opposite things across a table. In the live view, the director marks the red mug and asks for it to go to the left of the open notebook. If it moves the wrong way, the director can intervene immediately.

**The crew member acts.** Agora Conversational AI reads the cue aloud. With both hands on the table, the wearer can interrupt to ask what needs to be in the photo. A crew member without glasses can use the phone interface to acknowledge a task and return a photo.

**The script supervisor checks continuity.** The supervisor can compare the mug and chair with the previous setup. A director who was busy with an actor can review the photo later. The person in charge makes the final call.

<details>
<summary>Open the full director console · Dispatch and review</summary>

[![Director console in simulation mode. The red mug is marked on the left. The task stages and voice controls are on the right.](docs/readme/director.png)](https://tyui99.github.io/SceneSync/#film)

[![Review mode. A draggable divider compares two prop positions. The task awaits human sign-off.](docs/readme/review.png)](https://tyui99.github.io/SceneSync/#film)

*The live feed lets the director catch a mistake as it happens. The photo lets someone else check the result later.*

</details>

## Full-duplex voice with task context

The glasses default to [full-duplex audio](examples/agent/configuration.js). The wearer can interrupt the assistant to clarify a cue. During a take, the assistant waits to be called by default.

When a crew member asks [“What’s the status of my task?”](https://www.bilibili.com/video/BV12NCyzfEof/?t=27), the distinction matters. An unacknowledged request needs a response. An acknowledged task may still need a photo. A delivered photo may only need the director’s approval. The assistant uses current-session context and checks photo associations against the task and its revision. Live queries require a verified callback.

For low latency, voice travels over Agora RTC while a [separate video relay](examples/server/scenesync-video.js) limits buffering for slow viewers. End-to-end latency has yet to be benchmarked.

## What carries over to the next shift?

The [console](examples/server/scenesync-web/app.js) exports a text record of tasks, instructions and receipt times. It excludes photos, transcripts and credentials. The script supervisor can turn a repeated correction into a checklist item. If an actor needs to reach for a mug while seated, try the reach and include the chair in the reference photo.

The same workflow can be rehearsed at a [venue entrance](https://tyui99.github.io/SceneSync/#event) or a [retail display](https://tyui99.github.io/SceneSync/#retail). Production readiness still requires evidence for concurrent use, persistent recovery, access isolation and failover.

## What ran on hardware?

The [recorded exercise](https://www.bilibili.com/video/BV12NCyzfEof/) used one Mac, one pair of glasses and a jelly cup as a prop. The set backdrop was AI-generated. The operator dispatched the task at 11:26:51, acknowledged it at 11:26:57, returned a photo at 11:27:11 and confirmed it at 11:27:27. **Those 36 seconds include human actions.** This single run does not establish time savings on a working set.

**Bilibili** · [Glasses and voice Q&A, 43s](https://www.bilibili.com/video/BV12NCyzfEof/) · [Camera timing and blocking](https://www.bilibili.com/video/BV1e8CyzkEQe/)

**Xiaohongshu** · [Returning a photo with both hands busy, 21s](https://www.xiaohongshu.com/explore/6b1e65a9000000000f029b97) · [Open-source project in pictures](https://www.xiaohongshu.com/explore/6b1e58ca0000000014022b14)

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

*Artwork uses the project’s [glasses illustration](examples/server/scenesync-web/scenes/visor.svg), AI-generated rehearsal scene and v15 web console screenshots. The animated display illustrates the workflow. [MIT](LICENSE).*
