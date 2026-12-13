# 运行片场同频

[项目首页](../README.md) · [在线排练](https://tyui99.github.io/SceneSync/) · [故障处理](#故障处理)

只想核对一遍道具位置？直接打开在线排练，或下载仓库后双击 `docs/index.html`，保留同目录的 `film.jpg`、`event.jpg` 和 `retail.jpg`。下面的命令都从仓库根目录运行。

```sh
git clone https://github.com/tyui99/SceneSync.git
cd SceneSync
```

## 本地排练

建议 Node.js 24、npm、Chrome。首次安装和预缓存需要联网。排练使用模拟会话，无需云端密钥，不能验证真机语音和网络时延。

```sh
npm ci
node scripts/prepare-agent.js
npm cache add @yodaos-pkg/ink@0.21.1
node scripts/scenesync-rehearsal.mjs
```

打开终端输出的本机地址，选「完整排练」，在工作台派发任务，切到虚拟眼镜签收并回图，再回工作台核对。刷新会创建新会话。按 Ctrl+C 结束。

Ink 加载器会验证离线包摘要。若 npm 源没有对应版本，请用官方授权渠道获取匹配版本，勿跳过完整性校验。

## 真机开发

1. 真机启动脚本按 macOS 编写。先执行 `npm ci`（已装过可跳过），准备 Rokid AIUI Studio、声网项目及对话式 AI 服务、模型和语音合成账号。另需 Chrome、OpenSSL 和 unzip。云服务可能计费。
2. 在根目录复制下方两个模板。填写自己的 App ID、Certificate、MiniMax 配置，并按项目核对 WHIP 地址。保留兼容配置名 shenzhen-guide，SCENESYNC_PROFILE=1 开启片场模式。
3. 用密码管理器生成至少 32 字符且不含空格的随机 BACKEND_API_TOKEN。仅在本地眼镜配置的 authorization 中填入匹配的 Bearer 令牌。云厂商密钥只留服务端。
4. 在可信局域网执行打包，生成文件在仓库同级的 SceneSync-交付。只把自己生成的包上传自己的 Studio 项目。保存后用同账号更新眼镜资源包，再重开应用。眼镜需要能访问并信任后端 HTTPS 证书。电脑地址改变后重新打包。不要公开这个包。
5. 启动 lan，按终端地址打开导演台，从眼镜进入会话。若自签证书不受信任，可指定 SCENESYNC_LAN_CERT_PATH 与 SCENESYNC_LAN_KEY_PATH。

```sh
cp examples/server/.env.example examples/server/.env.shengwang
cp examples/agent/configuration.js examples/agent/configuration.local.js
# 填好本地配置再继续
node scripts/scenesync-lan.mjs pack
node scripts/scenesync-lan.mjs lan
```

## 实时语音与任务

- 声网 RTC 传输语音，对话式 AI 负责语音交互。眼镜预览由 scenesync-video.js 中继，照片独立挂到任务上。
- 默认局域网路径可用上下文同步。getSceneTasks 等实时工具需要通过健康检查的公网回调。单独填写公网地址不会自动开启。
- 可选开发入口依赖 ngrok 固定域名。只用本人控制的 https 固定 ngrok-free.dev 域名，填入 configuration.local.js 的 backendURL。启动进程通过环境变量 SCENESYNC_ORIGIN_SHA256 读取该完整 origin 的 SHA-256 小写十六进制摘要（无尾斜线或换行）。打包用 `node scripts/scenesync-lan.mjs pack-public`，启动用 `node scripts/scenesync-lan.mjs public`。先审核对外路由、权限及数据处理，勿暴露本机导演台端口。
- AI 签收需明确意图和唯一目标，验收留给导演。服务端状态仅保留在会话内。开发令牌不能替代生产身份认证。

## 源码入口

| 目录或文件 | 用途 |
| --- | --- |
| examples/agent/pages/call | 眼镜端 Ink 页面、拍照及画面共享 |
| examples/server/scenesync-web | 网页导演台、RTC、排练 UI |
| examples/server/scenesync.js | 指令、签收、回图和会话状态 |
| examples/server/scenesync-assistant.js | 任务工具和回调校验 |
| examples/server/scenesync-prompt.js | 角色与任务上下文 |
| src 和 scripts | SDK 适配、启动及打包 |
| tests | 自动化测试源码 |

## 来源和边界

基于 YodaOS Project 的 @yodaos-pkg/agora-aiui-sdk 示例二次开发。代码按 [MIT](../LICENSE) 开源，保留上游版权声明。项目保留上游包名方便内部引用，根包已设置 private，勿以上游名发布到 npm。第三方 SDK、依赖和云服务适用各自条款。场景目录三张 JPG 为 AI 生成的排练示意，不是真机记录。

仓库不含厂商运行时包、真机身份、试音人声或未裁切的现场录像。诊断面板的固定试音需自备 rtc-voice-check.pcm（放在 scenesync-web，16 kHz 单声道有符号 16 位小端，120816 字节，内容为“电脑试音，四二九”），未提供时可手动开麦。开启采集前请取得参与者同意。

## 故障处理

| 现象 | 从这里查 |
| --- | --- |
| npm 无法离线取到 Ink | 在联网环境重新执行 `npm cache add @yodaos-pkg/ink@0.21.1`。若摘要不匹配，停止使用该包。 |
| 启动时报本机配置不一致 | 对照 [校验逻辑](../scripts/scenesync-network.mjs)。中国站使用 `AGORA_AREA=CN`、`provider: 'shengwang'`、`sceneSync: true`。设备授权值为 `Bearer ` 加同一调试令牌。 |
| 多张网卡或换 Wi-Fi 后连不上 | 用 `SCENESYNC_INTERFACE` 指定实际 Wi-Fi 网卡。地址改变后重新执行 pack，更新眼镜资源，再启动 lan。默认 TLS 端口为 8446，检查网络隔离及证书信任。 |
| 能听见助手，但查不到刚回传的照片 | 先在导演台核对当前会话是否已收到图。局域网同步上下文与实时工具是两种路径，后者需要已验证的公网入口。 |
| 共享预览中断 | 先尝试拍照回传，检查原任务下的照片。不要仅根据字幕判断导演已确认。 |

## 任务工具

| 名称 | 用途 |
| --- | --- |
| `getSceneTasks` | 分页读本次会话的待办、签收和缺图状态 |
| `getSceneStatus` | 读阶段、点位、共享和最近回图情况 |
| `acknowledgeSceneTask` | 佩戴者明确要求签收后，使用查询结果里的签收码。目标不清先追问。 |

[工具定义](../examples/server/scenesync-assistant.js) · [启动入口](../scripts/scenesync-lan.mjs) · [局域网地址与配置](../scripts/scenesync-network.mjs) · [本地排练](../scripts/scenesync-rehearsal.mjs)
