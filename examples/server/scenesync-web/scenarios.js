// These images are matched before/after contact sheets for the local walkthrough only.
export const scenes = {
  film: {
    name: '书房内景 · 道具复位',
    role: '导演',
    worker: '道具师',
    device: 'Rokid 眼镜',
    subtitle: '补拍前核对红杯位置，避免不同镜头里道具穿帮。',
    command: '请把红杯移到摊开的笔记本左侧。',
    issue: '红杯在右侧',
    fixed: '已移到左侧',
    before: '红杯在笔记本右侧，靠近台灯。',
    after: '红杯出现在笔记本左侧，杯柄朝右。',
    focus: [
      [77.5, 63, 10, 15],
      [28.5, 67, 11, 16],
    ],
    question: '补拍这条，红杯放在哪一边？',
    answer: '按上一条的摆位，红杯要放在笔记本左边。',
    location: ['S03', 'A'],
    fields: ['场', '镜', '条'],
    phases: ['准备', '调整', '核验', '开拍', '复盘'],
    progress: '拍摄进度',
    end: '开拍',
    check: '对照前后两帧，核对红杯与笔记本的位置。',
  },
  retail: {
    name: '饮品货架 · 排面补齐',
    role: '督导',
    worker: '店员',
    device: '手机现场端',
    subtitle: '督导远程指出缺口，店员补齐后在原点位拍照交接。',
    command: '请补齐中层右侧的橙汁，瓶标朝外。',
    issue: '排面有空缺',
    fixed: '空缺已补齐',
    before: '中层橙汁瓶之间有明显空位，靠近货架右侧。',
    after: '中层橙汁排面连续，能看到一排朝外的瓶标。',
    focus: [
      [66.5, 52, 26, 33],
      [66.5, 52, 26, 33],
    ],
    question: '货架有几层，要补哪一排？',
    answer: '请看中层靠右的橙汁，蓝色饮料下面那排。',
    location: ['南山店', 'B02'],
    fields: ['门店', '货架', '轮次'],
    phases: ['巡店', '补货', '核验', '营业', '交接'],
    progress: '营业准备',
    end: '营业',
    check: '核对中层空位是否补齐、瓶标是否朝外。',
  },
  event: {
    name: '主会场入口 · 立牌移位',
    role: '统筹',
    worker: '场务',
    device: '手机现场端',
    subtitle: '开场前让异地统筹看清立牌与门口的位置，减少来回跑动。',
    command: '请把蓝色立牌移到入口右侧墙边，箭头朝右。',
    issue: '立牌在门口',
    fixed: '已移到墙边',
    before: '蓝色指引牌立在入口中央，挡住了部分视线。',
    after: '蓝色指引牌位于门框右侧，箭头指向右方。',
    focus: [
      [50.5, 60.5, 13, 58],
      [92.5, 61, 13.5, 58],
    ],
    question: '入口的指引牌具体放在哪儿？',
    answer: '移到入口右侧的墙边，保持箭头朝右。',
    location: ['主会场', '东入口'],
    fields: ['会场', '点位', '轮次'],
    phases: ['进场', '布场', '核验', '开场', '复盘'],
    progress: '开场准备',
    end: '开场',
    check: '对照两张照片，核对立牌已移到右侧且箭头方向正确。',
  },
};

export const phaseModes = {
  preparation: 'collab',
  adjustment: 'collab',
  ready: 'active',
  rolling: 'silent',
  review: 'collab',
};

export function demoFrame(key, after) {
  const scene = scenes[key];
  return {
    id: 'sample-' + key + '-' + (after ? 'after' : 'before'),
    imageUrl: typeof localImages !== 'undefined' ? localImages[key] : './scenes/' + key + '.jpg',
    after,
    trigger: after ? '调整后 · 现场回传' : '调整前 · 现场抓拍',
    createdAt: Date.now() - (after ? 0 : 45000),
    highlight: scene.focus[Number(after)],
    note: after ? scene.fixed : scene.issue,
  };
}

export function demoSnapshot(key) {
  const scene = scenes[key];
  const [area, shot] = scene.location;
  const frame = demoFrame(key, false);
  return {
    sessionId: 'demo-' + key,
    name: scene.name,
    channel: 'demo',
    production: { scenario: key, phase: 'adjustment', scene: area, shot, take: 2 },
    aiMode: 'collab',
    aiModeApplied: 'collab',
    visualSharing: true,
    glassesOnline: true,
    convoiRunning: true,
    fieldDevice: key === 'film' ? 'glasses' : 'phone',
    frames: [frame],
    tasks: [],
    commands: [],
    insights: [
      {
        id: 'observation-before',
        frameId: frame.id,
        title: '调整前 · 画面观察',
        summary: scene.before,
        createdAt: frame.createdAt + 1000,
      },
    ],
    transcript: [
      {
        id: 'question',
        speaker: scene.worker,
        text: scene.question,
        createdAt: frame.createdAt + 5000,
      },
      { id: 'reply', speaker: scene.role, text: scene.answer, createdAt: frame.createdAt + 9000 },
    ],
  };
}
