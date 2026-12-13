# 片场同频 · SceneSync

**导演在网页上交代一句，现场戴着眼镜就能接单、共享视角、拍照回传。**

[在线当一次导演](https://tyui99.github.io/SceneSync/)　·　[看 43 秒真机演示](https://www.bilibili.com/video/BV12NCyzfEof/)　·　[小红书图文](https://www.xiaohongshu.com/explore/6b1e58ca0000000014022b14)　·　[运行指南](docs/setup.md)　·　[English](README.en.md)

## “我没等你。”

想象一场夜戏。钥匙响了。她用左手端起红杯，喝了一口，才说出这四个字。

导演喜欢这一条。她多等了半秒，观众就知道她在撒谎。

换机位拍近景。为了给摄影机让位置，桌子挪过，红杯也换了边。演员照刚才的节奏伸手，摸了个空。

> “道具，红杯放回摊开的本子左边。摆好拍一张给我。”

**片场同频是一套开源的网页导演台和 Rokid 眼镜应用。** 导演发出这句话，就能转身接着跟演员讲戏。道具师从眼镜里听到声网 AI 转述，签收、摆好、拍照。等导演回到监视器前，照片就在刚才那条指令下面。

[![从导演台发出指令，现场移动道具，眼镜拍照，导演核对](docs/demo.gif)](https://www.bilibili.com/video/BV12NCyzfEof/)

*黑客松现场只有一台 Mac、一副眼镜。我拿手边的一颗果冻演了红杯这场戏。片场背景为 AI 合成，眼镜和导演台操作来自实录。*

## 导演错过了直播里的那两秒

我回看调试录像，发现自己一伸手，正好把导演最想看的位置挡住了。等手挪开，导演可能已经转头去跟人说话了。

**正在摆的时候，看第一视角。摆好以后，看留在任务里的照片。** 导演可以拖动分界线，对照前后两次回图。道具师不用掏手机拍照、找群、再补一句“导演看一下”。

站在桌边的人还想知道一件事。**“图发过去了，我能撤了吗？”**

戴着眼镜问一句[“我现在任务情况如何？”](https://www.bilibili.com/video/BV12NCyzfEof/?t=27)，助手会把进度说给你听。照片送达后，任务会显示等待核对。只有导演看过、点了确认，现场才算交差。

[试着把红杯放回原位 →](https://tyui99.github.io/SceneSync/)　浏览器里就能演一遍，使用模拟布景。

## 再把时间倒回那声钥匙响

这场戏还差一个镜头。摄影机从门外横移，导演想让观众先听见钥匙响，等她回头，才看见她的脸。

第一条拍早了。导演说“晚一点”。演员问“我晚点回头？”摄影问“我晚点走，还是到门口慢一点？”

[![两次过门的时机对比，点击拖动时间轴](docs/blocking.gif)](https://tyui99.github.io/SceneSync/blocking.html)

[拖动时间轴，看看晚半拍有什么不同](https://tyui99.github.io/SceneSync/blocking.html) · [读导演手记](docs/field-notes.md)

这是两条预设的走位示意。假如让摄影助理戴上眼镜，导演就能看到门框边那两条胶带，指清楚从哪条起步。至于观众在哪一帧看见她，得回到摄影机的画面里判断。

## 三周后，剧组回来补拍

接班的道具师翻到十几张书桌照。每一张都拍得很清楚。**哪一张是导演最后说“对，就这样”的？**

我想让场记从导演确认过的照片里挑一张，连同场、镜、条和一句话，带到下一次开工。

> **第三场 · 书房 · 近景**
>
> 红杯在摊开的本子左边。钥匙响，左手端杯，喝一口再说“我没等你”。

同一张图，当晚帮导演确认摆好了，第二天帮场记交班，三周后让新来的道具师知道杯子为什么得放在左边。对一个人兼几份工的小剧组，这也是我最想省下来的功夫。

目前任务和照片只保留在当次会话里。下一步想先做可导出的复位单，再试着让摄影、灯光、道具各自接单，导演在同一处看进度。

## 看现场，也看怎么做出来的

| | 小红书 | B 站 |
| --- | --- | --- |
| 真机 | [双手都在忙，怎么给导演回图？](https://www.xiaohongshu.com/explore/6b1e65a9000000000f029b97) | [从派单到确认，含眼镜里的 AI 原声](https://www.bilibili.com/video/BV12NCyzfEof/) |
| 幕后 | [我开源了一个能接 AI 眼镜的导演台](https://www.xiaohongshu.com/explore/6b1e58ca0000000014022b14) | [导演说晚一点，到底谁晚一点？](https://www.bilibili.com/video/BV1e8CyzkEQe/) |

## 自己跑一次

- **只有电脑**　[本地排练](docs/setup.md#本地排练)用两个浏览器标签页分别扮演导演和眼镜佩戴者，无需云端密钥。
- **手边有 Rokid**　按[真机指南](docs/setup.md#真机开发)接入声网实时语音和对话式 AI，试试边共享第一视角边拍照。

<details>
<summary>看系统架构与源码入口</summary>

```mermaid
flowchart LR
  D[网页导演台] -->|派发与确认| S[会话服务]
  S -->|任务与状态| G[Rokid 眼镜]
  G -->|签收与照片| S
  S -->|回图与进度| D
  G -->|第一视角| V[画面中继]
  V -->|预览| D
  G <-->|实时语音| R[声网 RTC]
  R <--> A[声网对话式 AI]
  S -->|任务上下文| A
  A -.->|可选工具回调| S
```

- **语音**　声网 RTC 承载实时语音，对话式 AI 负责转述和问答。模型及语音合成需要单独配置。
- **画面**　[眼镜端](examples/agent/pages/call/)采集的预览通过[独立中继](examples/server/scenesync-video.js)送到[导演台](examples/server/scenesync-web/)。需要核对细节时看任务照片，最终构图仍看正式机位。
- **权限**　局域网默认用上下文同步。通过公网回调健康检查后，[任务工具](examples/server/scenesync-assistant.js)才能实时查询或按明确指令签收。助手没有导演验收权。

[任务状态](examples/server/scenesync.js) · [配置与故障处理](docs/setup.md) · [来源与许可](docs/setup.md#来源和边界)

</details>

**你在片场最怕听到哪句“再来一条”？** [讲讲那次最难接上的戏](https://github.com/tyui99/SceneSync/issues/new?template=on-set.md)

[参与开发](CONTRIBUTING.md) · [反馈故障](https://github.com/tyui99/SceneSync/issues/new?template=bug.md) · [安全](SECURITY.md) · [MIT](LICENSE)
