# SceneSync · 片场同频

[中文](README.md) · [Try a prop reset](https://tyui99.github.io/SceneSync/) · [Watch the demo with sound](https://www.bilibili.com/video/BV12NCyzfEof/)

**See what the crew sees, point to the change and check it before the set comes down.**

The editor cuts from a wide shot to a pickup. The actor reaches with her left hand. In the close-up, a right hand enters from the opposite side. Yesterday the fix was a quick prop reset. Today it might mean getting the actor, location and lighting crew back.

SceneSync connects a director’s browser to Rokid glasses. The director points to a position in the live view. Shengwang’s voice assistant relays the cue. The wearer acknowledges it, makes the change and sends a photo. If the director was talking to an actor, the photo is still attached to the original request.

[![A director sends a cue, the wearer moves a prop and the director reviews the result](docs/demo.gif)](https://www.bilibili.com/video/BV12NCyzfEof/)

The video combines an AI-generated film set with footage of a real desk exercise. In that single run, 36 seconds elapsed from dispatch to confirmation with one Mac and one pair of glasses. Multi-crew operation and time savings on a working set remain unverified.

**Bilibili** · [Glasses and voice Q&A, 43s](https://www.bilibili.com/video/BV12NCyzfEof/) · [Camera timing and blocking](https://www.bilibili.com/video/BV1e8CyzkEQe/)

**Xiaohongshu** · [Returning a photo with both hands busy, 21s](https://www.xiaohongshu.com/explore/6b1e65a9000000000f029b97) · [Open-source project in pictures](https://www.xiaohongshu.com/explore/6b1e58ca0000000014022b14)

## Which part of “ready” are we waiting for?

An assistant has changed the slate but forgotten the photo. A prop assistant has already sent one and is waiting for approval. The first needs a reminder. The second needs to know they can stop taking pictures. SceneSync tracks acknowledgement, photo delivery and sign-off separately.

## How a crew gets better from one shoot to the next

“Step back so I can see the chair, too. Can she still reach the cup?” The cup is on the correct side of the book, but someone moved the table. A script supervisor catches what a close-up missed.

A wider photo helps the next shift restore the distance between the chair and the table. On another production, a new assistant watches an actor reach for a bag in the back seat of a car. The same lesson now fits on a checklist. **For a seated reach, try the action from the actor’s position.**

At a reshoot, a new crew member may find ten photos of the same doorway. Which tape mark did the director approve, and why did the camera wait half a beat? Today the records last for one session. Next, I want a script supervisor to be able to export a selected photo with a take number and a note like “Start on the white mark after the keys stop rattling.”

The web console also has a phone workflow. Try the simulated [venue entrance](https://tyui99.github.io/SceneSync/#event) or [retail display](https://tyui99.github.io/SceneSync/#retail) to see why a wider photo can answer a question a close-up leaves open.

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
