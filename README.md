# 片场同频 · SceneSync

**导演在监视器前看构图，戴眼镜的道具师让他看清手边。**

换了机位，演员下一句要伸左手拿杯子。灯光组刚挪过桌子，杯子还在上一条的位置吗？

导演在网页上发一句要求，声网对话式 AI 读给戴 Rokid 眼镜的人听。道具师边摆边共享第一视角，摆好拍照。导演忙完回来，拖开两张回图对比，亲自确认。

**[在线试一次道具复位](https://tyui99.github.io/SceneSync/)**　·　[看 43 秒真机实测，含 AI 原声](https://www.bilibili.com/video/BV12NCyzfEof/)　·　[本地运行](docs/setup.md)　·　[English](README.en.md)

[![导演派单、手动复位、眼镜拍照、导演确认，点击观看有声版](docs/demo.gif)](https://www.bilibili.com/video/BV12NCyzfEof/)

*点击动图看有声版。视频用果冻模拟道具复位，片场背景为 AI 合成。想听眼镜里的回答，直接看视频 [第 27 秒](https://www.bilibili.com/video/BV12NCyzfEof/?t=27)，那是另一条桌面任务。*

## 从哪儿开始

| 你想做什么 | 需要什么 | 能看到什么 |
| --- | --- | --- |
| [当一次导演](https://tyui99.github.io/SceneSync/) | 手机或电脑浏览器 | 用 AI 布景练习回图对比，网页内模拟，免安装 |
| [跟摄影讨论走位](https://tyui99.github.io/SceneSync/blocking.html) | 浏览器 | 同一条横移路线，晚半拍出发，门后的人何时露出来？ |
| [在电脑上跑双端](docs/setup.md#本地排练) | Node.js 24、npm、Chrome | 网页导演台和虚拟眼镜共享本地任务状态，无需声网密钥 |
| [接入真机](docs/setup.md#真机开发) | Mac、Rokid、AIUI Studio、声网及模型账号 | 实时语音、眼镜取景、拍照回传和任务核验 |

## 已经能看直播，为什么还要拍照？

调试时我遇到过一个问题，眼镜一拍照，导演那边的共享画面就断了。回看录像时，伸手挪道具的那一刻，手正好挡住了导演最想看清的地方。等手移开拍一张，导演就不用守着直播等那几秒。

| 现场 | 眼镜端 | 导演台 |
| --- | --- | --- |
| 人在桌边，两手都占着 | 听 AI 转述，选中任务签收 | 知道有人接手，不用追问“收到没” |
| 还在调整 | 开启第一视角，继续动手 | 看见现场，及时指位置 |
| 导演正在讲戏 | 手移开后拍照回传 | 忙完从原任务里找图，拖动分界线核对 |
| 想知道能不能撤 | 问“我现在任务情况如何？” | 助手能报告进度，最后一步由导演确认 |

**一次实测，36 秒。** 11:26:51 派发 → 11:26:57 签收 → 11:27:11 回图 → 11:27:27 确认。这是一台电脑、一副眼镜完成一次桌面任务的记录。没有测过剧组节省的工时，也没有验证多人并发。

## 声网、眼镜和导演台怎么配合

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

[看配置、故障处理和代码入口](docs/setup.md) · [查看任务状态实现](examples/server/scenesync.js) · [反馈现场问题](https://github.com/tyui99/SceneSync/issues/new/choose)

## 两次排练

| 过道横移 | 书房复位 |
| --- | --- |
| [![预设轨迹下的横移时机](docs/blocking.gif)](https://tyui99.github.io/SceneSync/blocking.html) | [![红杯复位前后示意](docs/film.jpg)](https://tyui99.github.io/SceneSync/) |
| 摄影应该晚出发，还是演员晚回头？走位和角度均为预设。 | 让红杯回到书左边。上下两张布景为 AI 生成。 |

[读完整的导演手记](docs/field-notes.md) · [观看第一版走戏视频](https://www.bilibili.com/video/BV1e8CyzkEQe/)

## 下一步，给补拍留一张能用的图

三周后补拍，换了一位道具师。他最需要的也许只有导演确认过的那张照片和一句“左手拿杯”。

当前任务和回图只留在会话内。计划先让场记主动挑选照片，带上场、镜、条和动作备注，导出复位单。之后再验证道具、灯光分组接单时，语音和照片能否各归各组。

[告诉我一次最难交接的细节](https://github.com/tyui99/SceneSync/issues/new/choose) · [参与开发](CONTRIBUTING.md) · [数据与安全](SECURITY.md)

基于 YodaOS Project 的 `@yodaos-pkg/agora-aiui-sdk` 示例开发，代码遵循 [MIT](LICENSE)。第三方 SDK 和云服务遵循各自条款。请勿公开真机包、凭据或未获授权的剧组素材。
