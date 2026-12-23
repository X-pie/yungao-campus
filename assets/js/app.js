(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const PI = Math.PI;
  const TAU = PI * 2;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const smoothstep = (t) => t * t * (3 - 2 * t);
  const smootherstep = (t) => t * t * t * (t * (t * 6 - 15) + 10);
  const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
  const rngFactory = (seed) => () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const rand = rngFactory(1957);
  const $params = new URLSearchParams(location.search);
  const COARSE = matchMedia('(pointer: coarse)').matches;
  const REDUCED = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const culture = { facilities: {}, textures: {}, countdown: null, initialized: false };

  // Public-countdown helper. Only a real Gregorian calendar date is accepted;
  // day counting uses UTC midnights so local DST changes cannot shift a day.
  function gaokaoCountdown(year, month, day) {
    if (![year, month, day].every(Number.isInteger) || month < 1 || month > 12 || day < 1 || day > 31) return null;
    const test = new Date(Date.UTC(year, month - 1, day));
    if (test.getUTCFullYear() !== year || test.getUTCMonth() !== month - 1 || test.getUTCDate() !== day) return null;
    let targetYear = year;
    if (month > 6 || (month === 6 && day > 7)) targetYear += 1;
    const target = Date.UTC(targetYear, 5, 7);
    const days = Math.round((target - test.getTime()) / 86400000);
    return { days, targetYear, date: `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}` };
  }
  function daysToGaokao(date) {
    if (!(date instanceof Date) || !Number.isFinite(date.getTime())) return null;
    return gaokaoCountdown(date.getFullYear(), date.getMonth() + 1, date.getDate());
  }

  const app = {
    ready: false,
    mode: 'landing',
    theme: 'day',
    firstPerson: false,
    landingT: 0,
    modal: null,
    infoOpen: false,
    walking: false,
    enteredOnce: false,
    movedOnce: false,
    flying: false,
    flyTween: null,
  };

  // ---------------------------------------------------------------------------
  // Data
  // ---------------------------------------------------------------------------
  // v7 masterplan coordinates are traced from the supplied Baidu map / aerial
  // references (px -> m: 0.32, x = (px - 520) * 0.32, north = -z).
  // The walkable area now extends into the surrounding blocks so visitors can
  // leave through the south gate and walk outside the school fence.
  const MAP_BOUNDS = { minX: -136, maxX: 136, minZ: -214, maxZ: 228 };
  const WALK_BOUNDS = { minX: -126, maxX: 126, minZ: -204, maxZ: 220 };
  const START = { x: 39.8, z: 183.2, yaw: 0, pitch: -0.035 };
  const MOVE = {
    jumpSpeed: 5.9,
    gravity: 17,
    minFly: 0.55,
    maxFly: 78,
    flySpeed: 6.6,
    flyBoost: 11.5,
    climbSpeed: 4.7,
    climbBoost: 7.4
  };
  // North-west track (the large red pin in the supplied aerial screenshot).
  const TRACK = { x: -18, z: -38, rx: 76, ry: 35, w: 152, d: 70 };
  // The official campus plan has no three outdoor courts at the south-west;
  // keep the old `court` id as the east plaza (格致广场) instead.
  const COURTS = [];
  const PAVED = [
    { x: 53, z: 138, w: 18, d: 38, type: 'paving', y: 0.035 },
    { x: 34, z: 128, w: 12, d: 12, type: 'paving', y: 0.034 },
    { x: 52.8, z: 111.5, w: 34, d: 11, type: 'paving', y: 0.035 },
    { x: 53, z: 180, w: 16, d: 19, type: 'paving', y: 0.035 },
    { x: 53, z: 179.2, w: 46, d: 8, type: 'paving', y: 0.036 },
    { x: 74, z: -38, w: 31, d: 62, type: 'paving', y: 0.034 },
    { x: -54, z: 46, w: 48, d: 4, type: 'paving', y: 0.032 },
    { x: -56, z: 77, w: 42, d: 3.2, type: 'paving', y: 0.032 },
    { x: 73.3, z: 35, w: 40, d: 4, type: 'paving', y: 0.032 },
    { x: 20, z: 63, w: 76, d: 3.2, type: 'paving', y: 0.032 },
    { x: -62, z: -76.5, w: 72, d: 4, type: 'paving', y: 0.032 },
    { x: 55, z: 190, w: 302, d: 12, type: 'asphalt', y: 0.025 },
    { x: -111, z: 8, w: 11, d: 420, type: 'asphalt', y: 0.025 },
    { x: 116, z: -5, w: 11, d: 420, type: 'asphalt', y: 0.025 },
    { x: -88, z: -190, w: 250, d: 8, type: 'asphalt', y: 0.025 },
  ];

  // Real campus outline traced from the supplied Baidu map (north-up).
  // It is deliberately irregular: a north-east block, a long west side and a
  // narrowing entrance tail on 清泽路. Points are in world metres.
  const V7_BOUNDARY = [
    [42.9, -165.8], [102.1, -158.7], [100.5, -96], [97.6, -64], [95.4, -10],
    [92.0, 48], [89.6, 73.6], [86.4, 108.8], [85.8, 128], [83.2, 160],
    [82.6, 168], [78.4, 179.2], [68.8, 177.6], [59.2, 176], [51.2, 174.4],
    [41.6, 172.8], [33.6, 171.2], [31.7, 166.4], [32, 140.8], [30.7, 115.2],
    [-12.8, 108.8], [-60.8, 102.4], [-91.2, 96], [-92.2, 89.6], [-92.8, 80],
    [-95, 0], [-97, -32], [-97.9, -64], [-98.9, -108.8], [42.9, -102.4]
  ];
  const V7_GATE_X = 53;
  const V7_GATE_Z = 174.8;

  // White context massing. Coordinates follow the blocks visible around the
  // school in the Baidu aerial/map and promo drone shots: low village rows
  // north and south, a band of medium blocks west, taller flats east.
  const CONTEXT_BUILDINGS = [];
  (() => {
    const add = (x, z, w, d, h, note) => CONTEXT_BUILDINGS.push({ x, z, w, d, h, note: note || '' });
    // North village / low-rise rows.
    for (let row = 0; row < 3; row++) {
      const z = -178 - row * 11.5;
      for (let i = 0; i < 6; i++) add(-112 + i * 44 + (row % 2) * 9, z, 31 + (i % 2) * 5, 8.4, 8 + ((i + row) % 3) * 2.3, '北侧低层');
    }
    // North-east： neighbouring school / sheds (plain white volumes only).
    add(119, -170, 25, 18, 11, '东北邻栋'); add(118, -145, 27, 15, 12, '东北邻栋');
    add(119, -118, 22, 30, 15, '东北邻栋');
    // West band along 西门街.
    const westH = [10, 13, 9, 12, 11, 9, 13, 11, 10, 12];
    for (let i = 0; i < 10; i++) {
      const z = -146 + i * 29;
      add(-118 - (i % 2) * 3, z, 15, 21, westH[i], '西侧街坊');
    }
    // East residential blocks / 翰文尚城方向.
    const eastH = [25, 31, 22, 27, 19, 24, 21, 18];
    for (let i = 0; i < 8; i++) {
      const z = -125 + i * 30;
      add(126 + (i % 2) * 2, z, 15, 23, eastH[i], '东侧住宅');
    }
    // South-east corner outside the fence.
    add(108, 116, 24, 20, 13, '东南街坊'); add(112, 146, 25, 22, 19, '东南街坊');
    add(111, 174, 25, 18, 12, '东南街坊'); add(107, 88, 22, 24, 14, '东南街坊');
    // South across 清泽路.
    for (let i = 0; i < 9; i++) add(-112 + i * 28, 210 + (i % 2) * 3, 21, 13, 9 + (i % 4) * 2, '清泽路对面');
    // A few large sheds immediately inside the far north-west context.
    add(-119, -171, 20, 25, 6, '西北低层'); add(-111, 198, 17, 10, 7, '清泽路南');
  })();

﻿  const POIS = [
    {
      id: 'gate', num: '01', name: '南大门', cat: '入口 · 礼仪轴线',
      map: [53, 176], anchor: [53, 3.05, 170.8],
      view: { x: 46.2, z: 183.2, tx: 53, tz: 120, pitch: -0.015, fp: 0.06 },
      tags: ['清泽路', '校名石', '入口'],
      facts: [['朝街', '清泽路'], ['入门', '左右车道绕校名石入校']],
      desc: '南大门位于清泽路北侧，为校园朝南的主入口：入口中央是红字校名石，两侧留有车行与人行通道，门内接怡情广场的规整花坛中轴。校名石上的“郓城高级中学”与现场影像可辨文字一致；门楼、绿地与道闸的尺寸、造型仍是依据公开地图与影像绘制的非官方示意。'
    },
    {
      id: 'plaza', num: '02', name: '怡情广场', cat: '礼仪 · 中心景观带',
      map: [53, 139], anchor: [53, 4.05, 139.3],
      view: { x: 60, z: 152.5, tx: 53, tz: 139, pitch: -0.02, fp: 0.08 },
      tags: ['校园平面图', '中心花坛', '迎宾轴线'],
      facts: [['可辨名称', '怡情广场'], ['形式', '校名石—花坛—学思楼一线']],
      desc: '经公开校园平面分布图可辨读为“怡情广场”。B站学校宣传片开场镜头中，南门内是一条规整的矩形花坛，两侧为通道，尽端正对教学主楼。本模型据此把广场放在校门与学思楼之间，并取消旧版与资料不符的巨型旗杆；花坛中的红色雕塑为几何化艺术示意，不是对原件造型的精摹。'
    },
    {
      id: 'teaching', num: '03', name: '学思楼', cat: '教学区 · 南门中轴',
      map: [52.8, 85.1], anchor: [52.8, 14.3, 105.45],
      view: { x: 72, z: 132, tx: 52.8, tz: 85, pitch: -0.015, fp: 0.07 },
      tags: ['学思楼', '南门内', '五层主楼'],
      facts: [['可辨楼名', '学思楼'], ['相对位置', '南门内中轴北端 · 怡情广场后']],
      desc: '学思楼位于南校门内中轴线的尽端，是从怡情广场一路向北首先看到的主体教学建筑，采用红砖色墙面、浅色线脚与中央抬高的屋顶。这里依据官方宣传片开场航拍及公开地图重排了朝向和位置；立面细部与内部房间未获完整资料，不作功能推断。'
    },
    {
      id: 'office', num: '04', name: '博雅书院', cat: '书院文化 · 运动场北侧',
      map: [-30, -90], anchor: [-30, 15.5, -76.7],
      view: { x: -30, z: -8, tx: -30, tz: -88, pitch: -0.01, fp: 0.07 },
      tags: ['博雅书院', '运动场北侧', '教学区'],
      facts: [['可辨楼名', '博雅书院'], ['相对位置', '田径场北侧横向长楼']],
      desc: '博雅书院在校园平面图中位于田径场北侧，是一组横向展开的现代教学建筑；公开宣传片中的“博雅书院”竖牌与楼名也指向这一区域。模型把它放回运动场北侧并概括为平屋顶、红砖与浅色窗带的体量。书院内哪些空间是教室、阅读室或办公区，没有可靠资料，不逐间断言。'
    },
    {
      id: 'science', num: '05', name: '格致楼', cat: '教学组团 · 运动场东南',
      map: [13.3, 41.4], anchor: [13.3, 11.9, 51.93],
      view: { x: 13.3, z: 72, tx: 13.3, tz: 43, pitch: -0.02, fp: 0.07 },
      tags: ['格致楼', '教学组团', '格致文化'],
      facts: [['可辨楼名', '格致楼'], ['相对位置', '田径场东南、格致广场西侧']],
      desc: '格致楼位于校园南部教学组团中，地图与宣传片可辨“格致楼”字样。它在模型中是一栋东西向的四层列窗建筑，南立面附有“诚业厚”“与格致相遇”“智能多元 同理心”的示意铭牌。前两条题词置信度低、字序不稳；楼内学科与用途未获校方确认。'
    },
    {
      id: 'field', num: '06', name: '运动场', cat: '田径 · 校园西北',
      map: [-18, -38], anchor: [-18, 1.35, -38],
      view: { x: 31, z: -38, tx: -24, tz: -38, pitch: -0.08, fp: 0.04 },
      tags: ['田径场', '西北角', '看台'],
      facts: [['相对位置', '校园西北部'], ['周边', '北邻博雅书院 · 南接看台']],
      desc: '田径场位于校园西北部，是对照航拍与平面图后改动最大的一项。红褐色跑道包围绿茵场，北侧紧邻横向展开的博雅书院，南侧为低矮看台；东侧留出格致广场与校园边界。跑道的道数、尺度、看台排数和球场标线均为艺术化简化。'
    },
    {
      id: 'canteen', num: '07', name: '学生餐厅', cat: '生活区 · 校园东部',
      map: [75.8, 45.8], anchor: [75.8, 4.4, 55.15],
      view: { x: 75.8, z: 58, tx: 75.8, tz: 52.5, pitch: -0.025, fp: 0.06 },
      tags: ['学生餐厅', '三层面', '校园东部'],
      facts: [['可辨楼名', '学生餐厅'], ['相对位置', '格致楼东侧 · 学思楼东侧以北']],
      desc: '学生餐厅位于校园东部、格致楼与学思楼东侧的空地旁；公开视频字幕提到校内有多处餐厅及一处较大的三层餐厅。此处的体量只表现一座三层平顶餐饮建筑，不提供档口、座位与内部平面的细节，具体名称也以官方平面图标注为准。'
    },
    {
      id: 'dorm', num: '08', name: '至善楼 · 达德楼', cat: '教学组团 · 校园西侧',
      map: [-54.1, 46], anchor: [-56, 11.8, 69.45],
      view: { x: -26, z: 76, tx: -56, tz: 59.8, pitch: -0.01, fp: 0.07 },
      tags: ['至善楼', '达德楼', '西侧教学组团'],
      facts: [['可辨楼名', '至善楼 / 达德楼'], ['相对位置', '格致楼以西，南北相邻两列']],
      desc: '公开平面图上的“至善楼”“达德楼”位于田径场南侧、校园西半部的教学组团。模型将其还原为南北相邻的两栋四层平顶楼（北侧达德楼、南侧至善楼）。旧 ID dorm 继续保留只为链接兼容，不表示宿舍功能；两栋楼的具体年级与内部用途不作断言。'
    },
    {
      id: 'library', num: '09', name: '思源楼', cat: '教学组团 · 校园西南',
      map: [-56.5, 92.5], anchor: [-30.05, 5.4, 92.5],
      view: { x: -18, z: 92.5, tx: -56.5, tz: 92.5, pitch: -0.01, fp: 0.07 },
      tags: ['思源楼', '西南侧', '教学建筑'],
      facts: [['可辨楼名', '思源楼'], ['相对位置', '达德楼以南、校园西南侧']],
      desc: '思源楼位于校园西南部、达德楼南侧的第四排教学建筑，采用四层红砖色平顶体量。旧 ID library 仅作链接兼容，不再宣称这里是图书馆或报告厅；模型也未添加未获证实的阅览、藏书功能。'
    },
    {
      id: 'apartments', num: '10', name: '体育训练中心', cat: '体育建筑 · 东北角',
      map: [73, -142], anchor: [73, 10.3, -121.8],
      view: { x: 73, z: -95, tx: 73, tz: -136, pitch: -0.025, fp: 0.07 },
      tags: ['体育训练中心', '东北角', '大跨度场馆'],
      facts: [['可辨楼名', '体育训练中心'], ['相对位置', '校园东北角大体量建筑']],
      desc: '地图东北角的大型独立体量对应学校体育训练中心：它位于博雅书院以东、校园东北角，尺度明显大于普通教学楼。模型只做成浅色平顶的大跨度建筑，不复制馆内球场；旧 ID apartments 仅用于保持旧链接可用，不代表教工居住用途。'
    },
    {
      id: 'court', num: '11', name: '格致广场', cat: '校园文化 · 东侧广场',
      map: [73, -31], anchor: [74, 3.55, -31],
      view: { x: 67, z: -31, tx: 79, tz: -31, pitch: -0.015, fp: 0.07 },
      tags: ['格致广场', '文化景墙', '东侧场地'],
      facts: [['名称来源', '公开校园平面图可辨'], ['位置', '运动场东侧 · 教学区东北']],
      desc: '格致广场取自公开校园平面分布图的标注，被还原在校园西北田径场的东侧。这里集中了三面示意文化景墙、孔子艺术示意像与一块升旗教育用倒计时景牌；这些展项的排布是为本次三维展示设计的示意，不代表校园原件的真实位置。旧 ID court 仅保留兼容，不再表示篮球场。'
    },
    {
      id: 'values', num: '12', name: '核心价值观墙', cat: '校园文化 · 主题景墙',
      map: [92, -62], anchor: [84.8, 5.06, -52],
      view: { x: 76, z: -52, tx: 85, tz: -52, pitch: -0.04, fp: 0.055 },
      tags: ['社会主义核心价值观', '主题景墙', '三行'],
      facts: [['可辨文字', '三行 · 每行四词'], ['呈现', '依据公开影像的规范整理']],
      desc: '这段景墙依据公开画面中反复出现的文字整理为三行：“富强 民主 文明 和谐”“自由 平等 公正 法治”“爱国 敬业 诚信 友善”。文字在 OCR 中较稳定，但公开影像未提供完整墙面；造型、位置与周边绿化为本次三维示意，并不指认为校园某一真实点位。'
    },
    {
      id: 'literacy', num: '13', name: '核心素养墙', cat: '校园文化 · 成长主题景墙',
      map: [92, -41], anchor: [84.8, 5.06, -36],
      view: { x: 76, z: -36, tx: 85, tz: -36, pitch: -0.04, fp: 0.055 },
      tags: ['学生发展核心素养', '成长', '景墙'],
      facts: [['可辨文字', '三行 · 六项素养'], ['呈现', 'OCR 规范整理']],
      desc: '核心素养墙的三行文字为“人文底蕴 科学精神”“学会学习 健康生活”“责任担当 实践创新”。它被布置在校园东侧格致广场的示意展示带中；公开画面不足以确定原件的准确位置与完整形制，文字采用规范整理后的版本。'
    },
    {
      id: 'poetry', num: '14', name: '玉楼春诗墙', cat: '校园文化 · 诗词景墙',
      map: [92, -20], anchor: [84.8, 7.42, -17],
      view: { x: 76, z: -17, tx: 85, tz: -17, pitch: -0.025, fp: 0.04 },
      tags: ['宋祁', '玉楼春·春景', '八句诗墙'],
      facts: [['可辨作者', '宋祁'], ['可辨题名', '《玉楼春·春景》']],
      desc: '诗墙按公开影像中可辨的宋祁《玉楼春·春景》整理，题名、作者与八句俱全：“东城渐觉风光好，縠皱波纹迎客棹。绿杨烟外晓寒轻，红杏枝头春意闹。浮生长恨欢娱少，肯爱千金轻一笑。为君持酒劝斜阳，且向花间留晚照。”个别字形曾受 OCR 误识影响，这里采用规范文本整理；展墙形制与位置为示意。'
    },
    {
      id: 'confucius', num: '15', name: '孔子像（艺术示意）', cat: '校园文化 · 先贤雕塑',
      map: [70, -72], anchor: [77, 6.85, -65.85],
      view: { x: 77, z: -53.5, tx: 77, tz: -66, pitch: -0.015, fp: 0.05 },
      tags: ['孔子', '先贤', '艺术示意'],
      facts: [['基座题刻', '孔子 · 公元前551-479年'], ['形式', '几何化艺术示意，不写真']],
      desc: '校园里的孔子像在公开画面中只能辨出基座“孔子”与“公元前551-479年”。这里的铜色长袍像是用几何体搭建的艺术化示意，不是对真实雕像造型、朝向或具体位置的精摹；现置于格致广场北端，属本次展示的示意陈设。'
    },
    {
      id: 'countdown', num: '16', name: '高考倒计时牌', cat: '校园文化 · 动态倒计时',
      map: [34, 124], anchor: [34, 5.15, 124.15],
      view: { x: 34, z: 134, tx: 34, tz: 124, pitch: -0.06, fp: 0.055 },
      tags: ['距离高考', '仅剩', '今天你足够努力了吗'],
      facts: [['可辨文字', '距离高考 / 仅剩 / 天'], ['运算', '按系统本地日期，目标为每年6月7日']],
      desc: '倒计时牌根据访问设备的系统日期实时计算距下一个 6 月 7 日的天数，显示“距离高考”“仅剩 [数字] 天”及“选择权在你手里”“今天你足够努力了吗”。牌面字样来自公开影像的可辨内容；数字会随日期变化，整块牌子的造型与摆放位置为示意还原，并非现场拍摄。英文意译为 “Today, have you worked hard enough?”。'
    },
    {
      id: 'banner', num: '17', name: '初心主题横幅', cat: '校园文化 · 主题横幅',
      map: [52.8, 105.5], anchor: [52.8, 16.4, 105.72],
      view: { x: 40, z: 139, tx: 52.8, tz: 105.3, pitch: -0.005, fp: 0.08 },
      tags: ['不忘初心 牢记使命', '学思楼立面', '主题'],
      facts: [['可辨文字', '不忘初心 牢记使命'], ['依据', '宣传片开场建筑顶部横幅']],
      desc: 'B站学校宣传片开场镜头中，“不忘初心 牢记使命”以红底金字横幅出现在正对校门的主楼顶部。v7 因此把横幅从旧版独立门架移回学思楼南立面，而不是继续摆放在假想的三维位置。横幅字体、边框和宽度为艺术化示意，不表示原件的精确排版。'
    },
    {
      id: 'boyaMotto', num: '18', name: '博雅书院理念牌', cat: '校园文化 · 书院题词',
      map: [-10.5, -76.4], anchor: [-10.5, 4.8, -76.55],
      view: { x: -10.5, z: -66.5, tx: -10.5, tz: -77.0, pitch: -0.02, fp: 0.045 },
      tags: ['博雅正之品格', '慎思明之精神', 'OCR 推测还原'],
      facts: [['可辨文字', '博雅正之品格 / 慎思明之精神'], ['可信度', 'OCR 错识后推测还原 · 非官方确认']],
      desc: '牌面文字来自博雅书院一带公开画面的 OCR 辨认：“博雅正之品格”“慎思明之精神”。原字形存在误识、残缺与异序的可能，此处按可见字义推测整理，不是校方确认的正式校训。牌体现附在博雅书院南立面为示意展示，实际题字可能位于入口或外墙他处。'
    },
    {
      id: 'gezhiMotto', num: '19', name: '格致楼文化铭牌', cat: '校园文化 · 格致题词',
      map: [-1.5, 52.1], anchor: [-1.5, 4.3, 51.87],
      view: { x: -1.5, z: 62.8, tx: -1.5, tz: 52.1, pitch: -0.02, fp: 0.046 },
      tags: ['诚业厚', '与格致相遇', '智能多元 同理心'],
      facts: [['可辨文字', '诚业厚 / 与格致相遇 / 智能多元 同理心'], ['可信度', '前两条低置信 · 末条证据较强']],
      desc: '格致楼附近公开影像中可辨三组词句：“诚业厚”“与格致相遇”“智能多元 同理心”。前两组在 OCR 中置信度较低、字序也不稳定，是推测还原；最后一组有较强的重复识读证据。模型把三组文字合置于一块示意铭牌，不表示原件就在同一面墙、同一位置或以相同字序出现。'
    }
  ];

  const TOUR = [
    { name: '校园鸟瞰', pos: [120, 155, 260], target: [0, 6, 8], arcNext: 24 },
    { name: '南大门', pos: [46, 8, 201], target: [54, 5, 163], arcNext: 7 },
    { name: '怡情广场', pos: [53, 5.4, 160], target: [53, 4.5, 122], arcNext: 7 },
    { name: '学思楼', pos: [40, 9, 131], target: [52.8, 10, 86], arcNext: 12 },
    { name: '博雅书院', pos: [-72, 12, -38], target: [-30, 9, -88], arcNext: 15 },
    { name: '博雅书院理念牌', pos: [-10.5, 4.8, -57.5], target: [-10.5, 4.8, -75.4], arcNext: 5 },
    { name: '孔子像 · 艺术示意', pos: [77, 4.4, -50.2], target: [77, 3.2, -65.8], arcNext: 6 },
    { name: '核心价值观墙', pos: [76, 2.8, -52], target: [84.65, 2.65, -52], arcNext: 5 },
    { name: '玉楼春诗墙', pos: [76, 3.7, -17], target: [84.65, 3.7, -17], arcNext: 5 },
    { name: '格致楼', pos: [-8, 12, 70], target: [13.3, 9, 44], arcNext: 12 },
    { name: '格致楼文化铭牌', pos: [-1.5, 4.5, 64.5], target: [-1.5, 4.5, 52.1], arcNext: 4 },
    { name: '高考倒计时牌', pos: [34, 2.55, 134.2], target: [34, 2.55, 124.68], arcNext: 4 },
    { name: '核心素养墙', pos: [76, 2.8, -36], target: [84.65, 2.65, -36], arcNext: 5 },
    { name: '初心主题横幅', pos: [46, 16.45, 142], target: [52.8, 16.45, 105.6], arcNext: 7 },
    { name: '运动场', pos: [64, 23, 31], target: [-18, 1.5, -38], arcNext: 22 },
    { name: '格致广场', pos: [61, 6.2, -42], target: [84, 2.4, -31], arcNext: 7 },
    { name: '学生餐厅', pos: [95, 6.5, 67.5], target: [75.8, 5.8, 45.8], arcNext: 8 },
    { name: '思源楼', pos: [-24, 8.5, 76], target: [-56.5, 8, 92.5], arcNext: 9 },
    { name: '体育训练中心', pos: [103, 13, -105], target: [73, 8.5, -142], arcNext: 13 },
    { name: '至善楼 · 达德楼', pos: [-20, 11, 74], target: [-55, 8, 44], arcNext: 11 }
  ];

  // ---------------------------------------------------------------------------
  // Boot / renderer
  // ---------------------------------------------------------------------------
  function showFallback(err) {
    if (err) console.error(err);
    const loader = $('loader');
    if (loader) loader.classList.add('is-hidden');
    document.body.classList.remove('is-loading');
    document.body.classList.add('is-fatal');
    const landing = $('landing');
    if (landing) landing.style.display = 'none';
    const topbar = $('topbar');
    if (topbar) topbar.hidden = true;
    const hud = $('hud');
    if (hud) hud.hidden = true;
    const fallback = $('fallback');
    if (fallback) fallback.hidden = false;
    const detail = $('fallbackDetail');
    if (detail && err && $params.has('debug')) {
      detail.hidden = false;
      detail.textContent = `${err.name || 'Error'}: ${err.message || err}`;
    }
  }

  if (!window.THREE) {
    showFallback(new Error('Three.js 未加载'));
    return;
  }

  try {
    boot();
  } catch (err) {
    showFallback(err);
  }

  function boot() {
    const canvas = $('world');
    let renderer;
    try {
      renderer = new THREE.WebGLRenderer({
        canvas,
        antialias: !COARSE,
        alpha: false,
        powerPreference: 'high-performance'
      });
    } catch (err) {
      showFallback(err);
      return;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, COARSE ? 1.65 : 2));
    renderer.setSize(window.innerWidth, window.innerHeight, false);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.06;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    const MAX_ANISO = Math.min(8, renderer.capabilities.getMaxAnisotropy());

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0xdbe7e4);
    scene.fog = new THREE.Fog(0xdbe7e4, 330, 1080);

    const camera = new THREE.PerspectiveCamera(46, window.innerWidth / window.innerHeight, 0.08, 1800);
    const unitBox = new THREE.BoxGeometry(1, 1, 1);
    const unitPlane = new THREE.PlaneGeometry(1, 1);

    // -------------------------------------------------------------------------
    // Texture helpers
    // -------------------------------------------------------------------------
    function makeTexture(w, h, draw, opts) {
      opts = opts || {};
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      const ctx = c.getContext('2d');
      draw(ctx, w, h);
      const t = new THREE.CanvasTexture(c);
      if (opts.srgb !== false) t.colorSpace = THREE.SRGBColorSpace;
      if (opts.wrap) {
        t.wrapS = t.wrapT = THREE.RepeatWrapping;
      }
      if (opts.repeat) t.repeat.set(opts.repeat[0], opts.repeat[1]);
      t.anisotropy = MAX_ANISO;
      return t;
    }

    function repeatTexture(tex, rx, ry) {
      const t = tex.clone();
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.repeat.set(rx, ry);
      t.anisotropy = MAX_ANISO;
      t.needsUpdate = true;
      return t;
    }

    function rrect(ctx, x, y, w, h, r) {
      const rr = Math.min(r, w / 2, h / 2);
      ctx.beginPath();
      ctx.moveTo(x + rr, y);
      ctx.lineTo(x + w - rr, y);
      ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
      ctx.lineTo(x + w, y + h - rr);
      ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
      ctx.lineTo(x + rr, y + h);
      ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
      ctx.lineTo(x, y + rr);
      ctx.quadraticCurveTo(x, y, x + rr, y);
      ctx.closePath();
    }

    function grassTexture() {
      return makeTexture(256, 256, (ctx, w, h) => {
        ctx.fillStyle = '#749151';
        ctx.fillRect(0, 0, w, h);
        const r = rngFactory(13);
        for (let i = 0; i < 6500; i++) {
          const x = r() * w;
          const y = r() * h;
          const l = 1 + r() * 3.5;
          ctx.strokeStyle = r() > 0.5 ? 'rgba(232,240,195,.075)' : 'rgba(23,57,25,.105)';
          ctx.lineWidth = 0.8;
          ctx.beginPath();
          ctx.moveTo(x, y);
          ctx.lineTo(x + (r() - 0.5) * 2.2, y - l);
          ctx.stroke();
        }
        for (let i = 0; i < 34; i++) {
          ctx.fillStyle = `rgba(${50 + (r() * 28 | 0)},${80 + (r() * 30 | 0)},${35 + (r() * 20 | 0)},.075)`;
          ctx.beginPath();
          ctx.arc(r() * w, r() * h, 14 + r() * 34, 0, TAU);
          ctx.fill();
        }
      }, { wrap: true });
    }

    function pavingTexture() {
      const base = makeTexture(512, 512, (ctx, w, h) => {
        ctx.fillStyle = '#d5ccbc';
        ctx.fillRect(0, 0, w, h);
        const r = rngFactory(81);
        const cell = 64;
        for (let y = 0; y < h; y += cell) {
          for (let x = 0; x < w; x += cell) {
            const v = 196 + (r() * 22 | 0);
            ctx.fillStyle = `rgb(${v + 10},${v + 3},${v - 10})`;
            ctx.fillRect(x + 1, y + 1, cell - 2, cell - 2);
          }
        }
        ctx.strokeStyle = 'rgba(103,94,79,.24)';
        ctx.lineWidth = 1.3;
        for (let i = 0; i <= w; i += cell) {
          ctx.beginPath(); ctx.moveTo(i, 0); ctx.lineTo(i, h); ctx.stroke();
        }
        for (let j = 0; j <= h; j += cell) {
          ctx.beginPath(); ctx.moveTo(0, j); ctx.lineTo(w, j); ctx.stroke();
        }
        for (let i = 0; i < 2200; i++) {
          ctx.fillStyle = r() > 0.5 ? 'rgba(255,255,255,.08)' : 'rgba(75,65,50,.08)';
          ctx.fillRect(r() * w, r() * h, 1 + r() * 2.4, 1 + r() * 2.4);
        }
      }, { wrap: true });
      return base;
    }

    function asphaltTexture() {
      return makeTexture(256, 256, (ctx, w, h) => {
        ctx.fillStyle = '#606561';
        ctx.fillRect(0, 0, w, h);
        const r = rngFactory(42);
        for (let i = 0; i < 7000; i++) {
          ctx.fillStyle = r() > 0.5 ? 'rgba(255,255,255,.055)' : 'rgba(0,0,0,.07)';
          ctx.fillRect(r() * w, r() * h, 1 + r() * 2, 1 + r() * 2);
        }
        for (let i = 0; i < 12; i++) {
          ctx.fillStyle = 'rgba(25,30,27,.055)';
          ctx.beginPath();
          ctx.arc(r() * w, r() * h, 10 + r() * 30, 0, TAU);
          ctx.fill();
        }
      }, { wrap: true });
    }

    function soilTexture() {
      return makeTexture(128, 128, (ctx, w, h) => {
        ctx.fillStyle = '#6b5743';
        ctx.fillRect(0, 0, w, h);
        const r = rngFactory(14);
        for (let i = 0; i < 1800; i++) {
          ctx.fillStyle = r() > 0.5 ? 'rgba(255,225,180,.07)' : 'rgba(20,14,8,.17)';
          ctx.fillRect(r() * w, r() * h, 1 + r() * 3, 1 + r() * 2);
        }
      }, { wrap: true });
    }

    function fieldTexture() {
      return makeTexture(1200, 800, (ctx, w, h) => {
        ctx.fillStyle = '#6d8b4e';
        ctx.fillRect(0, 0, w, h);
        const cx = w / 2, cy = h / 2;
        const rxO = 552, ryO = 352, rxI = 496, ryI = 296;

        // Outer track surface
        ctx.fillStyle = '#b65f4d';
        ctx.beginPath();
        ctx.ellipse(cx, cy, rxO, ryO, 0, 0, TAU);
        ctx.fill();

        // Inner field
        ctx.fillStyle = '#6f954d';
        ctx.beginPath();
        ctx.ellipse(cx, cy, rxI, ryI, 0, 0, TAU);
        ctx.fill();

        // Mowing bands clipped to the infield
        ctx.save();
        ctx.beginPath();
        ctx.ellipse(cx, cy, rxI, ryI, 0, 0, TAU);
        ctx.clip();
        for (let x = 0; x < w; x += 140) {
          ctx.fillStyle = (x / 140) % 2 ? 'rgba(255,255,190,.045)' : 'rgba(15,50,20,.05)';
          ctx.fillRect(x, 0, 140, h);
        }
        ctx.restore();

        // Track lane lines
        for (let i = 0; i <= 5; i++) {
          const rx = rxI + (rxO - rxI) * (i / 5);
          const ry = ryI + (ryO - ryI) * (i / 5);
          ctx.strokeStyle = 'rgba(255,248,230,.8)';
          ctx.lineWidth = i === 0 || i === 5 ? 5 : 2.2;
          ctx.beginPath();
          ctx.ellipse(cx, cy, rx, ry, 0, 0, TAU);
          ctx.stroke();
        }

        // Football pitch lines
        const px = 318, py = 226, pw = 564, ph = 348;
        ctx.strokeStyle = 'rgba(255,251,236,.86)';
        ctx.lineWidth = 6;
        ctx.strokeRect(px, py, pw, ph);
        ctx.beginPath();
        ctx.moveTo(cx, py); ctx.lineTo(cx, py + ph);
        ctx.moveTo(px, cy); ctx.lineTo(px + pw, cy);
        ctx.stroke();
        ctx.beginPath(); ctx.arc(cx, cy, 62, 0, TAU); ctx.stroke();
        ctx.beginPath(); ctx.arc(cx, cy, 6, 0, TAU); ctx.fillStyle = 'rgba(255,251,236,.86)'; ctx.fill();
        // Penalty boxes
        ctx.strokeRect(px, cy - 112, 98, 224);
        ctx.strokeRect(px + pw - 98, cy - 112, 98, 224);
        ctx.strokeRect(px, cy - 48, 36, 96);
        ctx.strokeRect(px + pw - 36, cy - 48, 36, 96);
        // Penalty arcs
        ctx.beginPath(); ctx.arc(px + 98, cy, 74, -0.72, 0.72); ctx.stroke();
        ctx.beginPath(); ctx.arc(px + pw - 98, cy, 74, PI - 0.72, PI + 0.72); ctx.stroke();
        // Corner arcs
        ctx.beginPath(); ctx.arc(px, py, 18, 0, PI / 2); ctx.stroke();
        ctx.beginPath(); ctx.arc(px + pw, py, 18, PI / 2, PI); ctx.stroke();
        ctx.beginPath(); ctx.arc(px + pw, py + ph, 18, PI, PI * 1.5); ctx.stroke();
        ctx.beginPath(); ctx.arc(px, py + ph, 18, PI * 1.5, TAU); ctx.stroke();
      });
    }

    function courtTexture() {
      return makeTexture(512, 960, (ctx, w, h) => {
        ctx.fillStyle = '#a9604f';
        ctx.fillRect(0, 0, w, h);
        const pad = 30;
        ctx.fillStyle = '#487d72';
        ctx.fillRect(pad, pad, w - pad * 2, h - pad * 2);
        ctx.strokeStyle = 'rgba(255,250,235,.9)';
        ctx.lineWidth = 6;
        ctx.strokeRect(pad + 4, pad + 4, w - (pad + 4) * 2, h - (pad + 4) * 2);
        const mid = h / 2;
        ctx.beginPath();
        ctx.moveTo(pad, mid); ctx.lineTo(w - pad, mid);
        ctx.stroke();
        ctx.beginPath(); ctx.arc(w / 2, mid, 68, 0, TAU); ctx.stroke();
        // keys
        ctx.strokeRect(148, 36, 216, 215);
        ctx.strokeRect(148, h - 251, 216, 215);
        ctx.strokeRect(192, 36, 128, 128);
        ctx.strokeRect(192, h - 164, 128, 128);
        // three point arcs
        ctx.beginPath(); ctx.arc(w / 2, 36, 236, 0.18, PI - 0.18); ctx.stroke();
        ctx.beginPath(); ctx.arc(w / 2, h - 36, 236, PI + 0.18, TAU - 0.18); ctx.stroke();
        // painted center mark
        ctx.strokeStyle = 'rgba(255,250,235,.45)';
        ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(w / 2, mid, 22, 0, TAU); ctx.stroke();
      });
    }

    function parkingTexture() {
      return makeTexture(512, 1024, (ctx, w, h) => {
        const r = rngFactory(33);
        ctx.fillStyle = '#555c57';
        ctx.fillRect(0, 0, w, h);
        for (let i = 0; i < 8000; i++) {
          ctx.fillStyle = r() > 0.5 ? 'rgba(255,255,255,.04)' : 'rgba(0,0,0,.07)';
          ctx.fillRect(r() * w, r() * h, 1 + r() * 2, 1 + r() * 2);
        }
        ctx.strokeStyle = 'rgba(244,236,214,.78)';
        ctx.lineWidth = 5;
        for (let x = 128; x < w; x += 128) {
          ctx.beginPath(); ctx.moveTo(x, 64); ctx.lineTo(x, h - 64); ctx.stroke();
        }
        ctx.beginPath(); ctx.moveTo(0, 64); ctx.lineTo(w, 64); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(0, h - 64); ctx.lineTo(w, h - 64); ctx.stroke();
        ctx.strokeStyle = 'rgba(244,236,214,.32)';
        ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(0, 160); ctx.lineTo(w, 160); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(0, h - 160); ctx.lineTo(w, h - 160); ctx.stroke();
      });
    }

    function windowTexture(kind) {
      return makeTexture(160, 200, (ctx, w, h) => {
        let frame = '#f0e7d6';
        let glassTop = '#53798e';
        let glassBottom = '#2c4b5c';
        let mullion = '#f0e7d6';
        if (kind === 'duskBright') {
          frame = '#eadcc3'; glassTop = '#ffe0a0'; glassBottom = '#ee9a53'; mullion = '#e6d4b5';
        } else if (kind === 'duskDim') {
          frame = '#dfd0b7'; glassTop = '#b48755'; glassBottom = '#66503d'; mullion = '#d9c8ae';
        } else if (kind === 'duskOff') {
          frame = '#d9c8ad'; glassTop = '#273d49'; glassBottom = '#152630'; mullion = '#cebda2';
        }
        ctx.fillStyle = frame;
        ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = '#f5eddf';
        ctx.fillRect(8, 8, w - 16, 10);
        ctx.fillRect(8, h - 18, w - 16, 10);
        ctx.fillRect(8, 8, 10, h - 16);
        ctx.fillRect(w - 18, 8, 10, h - 16);

        const grad = ctx.createLinearGradient(0, 16, 0, h - 16);
        grad.addColorStop(0, glassTop);
        grad.addColorStop(0.55, glassTop);
        grad.addColorStop(1, glassBottom);
        ctx.fillStyle = grad;
        ctx.fillRect(18, 18, w - 36, h - 36);

        // A little reflected sky
        if (kind === 'day') {
          ctx.fillStyle = 'rgba(255,255,255,.13)';
          ctx.beginPath();
          ctx.moveTo(22, 22); ctx.lineTo(88, 22); ctx.lineTo(56, 128); ctx.lineTo(22, 128);
          ctx.closePath(); ctx.fill();
          ctx.fillStyle = 'rgba(255,255,255,.07)';
          ctx.beginPath();
          ctx.moveTo(108, 24); ctx.lineTo(132, 24); ctx.lineTo(108, 88);
          ctx.closePath(); ctx.fill();
        } else if (kind === 'duskBright') {
          ctx.fillStyle = 'rgba(255,248,220,.22)';
          ctx.beginPath();
          ctx.ellipse(80, 92, 32, 56, 0, 0, TAU); ctx.fill();
        }

        // Mullions
        ctx.fillStyle = mullion;
        ctx.fillRect(w / 2 - 4, 18, 8, h - 36);
        ctx.fillRect(18, h * 0.43, w - 36, 6);

        // A few interior silhouettes at dusk
        if (kind === 'duskBright') {
          ctx.fillStyle = 'rgba(145,88,43,.28)';
          ctx.fillRect(24, 128, 42, 48);
          ctx.fillStyle = 'rgba(255,247,209,.35)';
          ctx.fillRect(108, 86, 20, 80);
        }
        if (kind === 'day') {
          ctx.fillStyle = 'rgba(10,27,35,.18)';
          ctx.fillRect(28, 138, 36, 38);
        }
      });
    }

    function atriumTexture(kind) {
      const cols = 4, rows = 6;
      return makeTexture(512, 512, (ctx, w, h) => {
        ctx.fillStyle = '#eee2cb';
        ctx.fillRect(0, 0, w, h);
        const r = rngFactory(kind === 'day' ? 7 : 71);
        const gap = 6;
        const cw = w / cols, ch = h / rows;
        for (let row = 0; row < rows; row++) {
          for (let col = 0; col < cols; col++) {
            const x = col * cw + gap, y = row * ch + gap;
            const pw = cw - gap * 2, ph = ch - gap * 2;
            let top = '#5b8198', bottom = '#2d4c60';
            if (kind === 'dusk') {
              const lit = r();
              if (lit > 0.76) { top = '#ffdf98'; bottom = '#f09a54'; }
              else if (lit > 0.46) { top = '#c0905d'; bottom = '#74543d'; }
              else { top = '#2b404f'; bottom = '#172631'; }
            }
            const grad = ctx.createLinearGradient(0, y, 0, y + ph);
            grad.addColorStop(0, top);
            grad.addColorStop(1, bottom);
            ctx.fillStyle = grad;
            ctx.fillRect(x, y, pw, ph);
            if (kind === 'day') {
              ctx.fillStyle = 'rgba(255,255,255,.1)';
              ctx.beginPath();
              ctx.moveTo(x + 2, y + 2);
              ctx.lineTo(x + pw * 0.45, y + 2);
              ctx.lineTo(x + pw * 0.2, y + ph * 0.78);
              ctx.lineTo(x + 2, y + ph * 0.78);
              ctx.closePath();
              ctx.fill();
            }
          }
        }
        // thick verticals and floor lines
        ctx.fillStyle = '#eee2cb';
        for (let c = 0; c <= cols; c++) {
          ctx.fillRect(c * cw - gap / 2, 0, gap, h);
        }
        for (let rr = 0; rr <= rows; rr++) {
          ctx.fillRect(0, rr * ch - gap / 2, w, gap);
        }
        ctx.strokeStyle = 'rgba(50,42,30,.35)';
        ctx.lineWidth = 5;
        ctx.strokeRect(2, 2, w - 4, h - 4);
      });
    }

    function doorTexture() {
      return makeTexture(256, 320, (ctx, w, h) => {
        ctx.fillStyle = '#eee3d0';
        ctx.fillRect(0, 0, w, h);
        // frame
        ctx.fillStyle = '#f7f0e2';
        ctx.fillRect(8, 8, w - 16, h - 16);
        // two glass leaves
        const leafW = (w - 30) / 2;
        for (let i = 0; i < 2; i++) {
          const x = 15 + i * (leafW + 2);
          const g = ctx.createLinearGradient(0, 20, 0, h - 20);
          g.addColorStop(0, i ? '#3d6577' : '#35596d');
          g.addColorStop(0.62, '#243f4e');
          g.addColorStop(1, '#263a45');
          ctx.fillStyle = g;
          ctx.fillRect(x, 20, leafW - 1, h - 40);
          ctx.fillStyle = 'rgba(255,255,255,.1)';
          ctx.beginPath();
          ctx.moveTo(x + 4, 24); ctx.lineTo(x + leafW * 0.55, 24);
          ctx.lineTo(x + leafW * 0.3, 170); ctx.lineTo(x + 4, 170);
          ctx.closePath(); ctx.fill();
          // lower metal kick panel
          ctx.fillStyle = '#6b6d6b';
          ctx.fillRect(x, h - 76, leafW - 1, 56);
          ctx.fillStyle = '#e5d6b7';
          ctx.fillRect(x + leafW - 18, h * 0.53, 5, 32);
        }
      });
    }

    function fenceTexture() {
      return makeTexture(128, 128, (ctx, w, h) => {
        ctx.clearRect(0, 0, w, h);
        ctx.fillStyle = '#253b35';
        ctx.fillRect(0, 4, w, 5);
        ctx.fillRect(0, h - 26, w, 5);
        for (let x = 6; x < w; x += 16) {
          ctx.fillRect(x, 0, 4, h);
        }
        for (let x = 14; x < w; x += 16) {
          ctx.fillRect(x, 4, 2, h - 8);
        }
      });
    }

    function cloudTexture() {
      return makeTexture(512, 256, (ctx, w, h) => {
        ctx.clearRect(0, 0, w, h);
        const r = rngFactory(99);
        const blobs = [
          [270, 140, 150, 74],
          [160, 152, 88, 48],
          [354, 154, 96, 48],
          [240, 100, 80, 56],
          [320, 122, 70, 46],
          [200, 114, 62, 42]
        ];
        for (const [x, y, rx, ry] of blobs) {
          const g = ctx.createRadialGradient(x, y, 0, x, y, rx);
          g.addColorStop(0, 'rgba(255,255,255,.92)');
          g.addColorStop(0.56, 'rgba(255,255,255,.58)');
          g.addColorStop(1, 'rgba(255,255,255,0)');
          ctx.save();
          ctx.translate(x, y);
          ctx.scale(1, ry / rx);
          ctx.translate(-x, -y);
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.arc(x, y, rx, 0, TAU);
          ctx.fill();
          ctx.restore();
        }
        for (let i = 0; i < 22; i++) {
          ctx.fillStyle = 'rgba(255,255,255,.05)';
          ctx.beginPath();
          ctx.ellipse(90 + r() * 330, 80 + r() * 120, 30 + r() * 50, 16 + r() * 30, 0, 0, TAU);
          ctx.fill();
        }
      });
    }

    function glowTexture() {
      return makeTexture(128, 128, (ctx, w, h) => {
        const g = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
        g.addColorStop(0, 'rgba(255,244,209,1)');
        g.addColorStop(0.18, 'rgba(255,219,150,.92)');
        g.addColorStop(0.5, 'rgba(255,176,84,.28)');
        g.addColorStop(1, 'rgba(255,150,60,0)');
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, w, h);
      });
    }

    function sunTexture() {
      return makeTexture(256, 256, (ctx, w, h) => {
        const g = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
        g.addColorStop(0, 'rgba(255,255,244,1)');
        g.addColorStop(0.16, 'rgba(255,248,214,1)');
        g.addColorStop(0.4, 'rgba(255,204,134,.55)');
        g.addColorStop(1, 'rgba(255,160,90,0)');
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, w, h);
      });
    }

    function skyTexture(kind) {
      return makeTexture(32, 512, (ctx, w, h) => {
        const g = ctx.createLinearGradient(0, 0, 0, h);
        if (kind === 'day') {
          g.addColorStop(0, '#3f7fc4');
          g.addColorStop(0.24, '#6ca2d8');
          g.addColorStop(0.44, '#a0c9e6');
          g.addColorStop(0.505, '#d8e8ec');
          g.addColorStop(0.54, '#e5eee9');
          g.addColorStop(0.72, '#d8e3d7');
          g.addColorStop(1, '#b8c8b2');
        } else {
          g.addColorStop(0, '#1e2949');
          g.addColorStop(0.28, '#4d4569');
          g.addColorStop(0.48, '#b96c73');
          g.addColorStop(0.54, '#f0a777');
          g.addColorStop(0.64, '#c88e72');
          g.addColorStop(0.8, '#836f62');
          g.addColorStop(1, '#59645d');
        }
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, w, h);
        if (kind === 'dusk') {
          const r = rngFactory(55);
          for (let i = 0; i < 16; i++) {
            ctx.fillStyle = 'rgba(255,220,180,.09)';
            ctx.beginPath();
            ctx.ellipse(r() * w, 200 + r() * 90, 3 + r() * 10, 2 + r() * 4, 0, 0, TAU);
            ctx.fill();
          }
        }
      }, { wrap: true });
    }

    function flagTexture() {
      return makeTexture(900, 600, (ctx, w, h) => {
        ctx.fillStyle = '#d9271b';
        ctx.fillRect(0, 0, w, h);
        function star(cx, cy, R, rot) {
          ctx.beginPath();
          for (let i = 0; i < 10; i++) {
            const a = rot + i * PI / 5;
            const rr = i % 2 ? R * 0.382 : R;
            ctx.lineTo(cx + rr * Math.cos(a), cy + rr * Math.sin(a));
          }
          ctx.closePath();
          ctx.fillStyle = '#ffe029';
          ctx.fill();
        }
        star(150, 150, 112, -PI / 2);
        const small = [[300, 64], [360, 124], [360, 196], [300, 254]];
        for (const [x, y] of small) {
          const a = Math.atan2(150 - y, 150 - x);
          star(x, y, 38, a);
        }
        // subtle cloth shading
        const g = ctx.createLinearGradient(0, 0, w, h);
        g.addColorStop(0, 'rgba(255,255,255,.08)');
        g.addColorStop(0.45, 'rgba(0,0,0,.02)');
        g.addColorStop(1, 'rgba(0,0,0,.12)');
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, w, h);
      });
    }

    function textTexture(text, aspect, opts) {
      opts = opts || {};
      const H = opts.canvasH || 240;
      const W = Math.max(64, Math.round(H * aspect));
      const family = opts.family || '"STKaiti","KaiTi","FangSong","STSong",serif';
      return makeTexture(W, H, (ctx, w, h) => {
        if (opts.bg) {
          ctx.fillStyle = opts.bg;
          ctx.fillRect(0, 0, w, h);
        }
        if (opts.border) {
          ctx.strokeStyle = opts.border;
          ctx.lineWidth = opts.borderWidth || 4;
          const inset = opts.borderInset || 6;
          ctx.strokeRect(inset, inset, w - inset * 2, h - inset * 2);
        }
        if (!opts.bg) ctx.clearRect(0, 0, w, h);
        const fill = opts.fill || '#852019';
        const outline = opts.outline || 'rgba(255,247,229,.9)';
        const baseSize = opts.fontPx || Math.round(h * 0.78);
        let fontPx = baseSize;
        const spacing = opts.letterSpacing || 0.02;
        const setFont = (px) => {
          ctx.font = `${opts.weight || 700} ${px}px ${family}`;
          if ('letterSpacing' in ctx) ctx.letterSpacing = `${px * spacing}px`;
        };
        setFont(fontPx);
        const maxW = w * (opts.maxWidth || 0.9);
        let mw = ctx.measureText(text).width;
        if (mw > maxW) {
          fontPx = Math.max(8, Math.floor(fontPx * (maxW / mw)));
          setFont(fontPx);
        }
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.lineJoin = 'round';
        if (opts.shadow) {
          ctx.shadowColor = opts.shadow;
          ctx.shadowBlur = opts.shadowBlur || 8;
          ctx.shadowOffsetY = opts.shadowOffsetY || 0;
        }
        if (opts.outline !== false) {
          ctx.strokeStyle = outline;
          ctx.lineWidth = opts.outlineWidth || Math.max(4, fontPx * 0.055);
          ctx.strokeText(text, w / 2, h * 0.52);
        }
        ctx.fillStyle = fill;
        ctx.fillText(text, w / 2, h * 0.52);
        ctx.shadowBlur = 0;
      });
    }

    function stoneSignTexture() {
      const H = 300;
      const W = Math.round(H * (22 / 2.35));
      return makeTexture(W, H, (ctx, w, h) => {
        ctx.clearRect(0, 0, w, h);
        const sealX = 265, sealY = h / 2;
        ctx.save();
        ctx.strokeStyle = 'rgba(157,37,29,.92)';
        ctx.lineWidth = 9;
        ctx.beginPath(); ctx.arc(sealX, sealY, 104, 0, TAU); ctx.stroke();
        ctx.beginPath(); ctx.arc(sealX, sealY, 88, 0, TAU); ctx.stroke();
        ctx.fillStyle = 'rgba(157,37,29,.95)';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.font = '700 45px "STKaiti","KaiTi","FangSong",serif';
        if ('letterSpacing' in ctx) ctx.letterSpacing = '2px';
        ctx.fillText('郓城', sealX, sealY - 29);
        ctx.fillText('二中', sealX, sealY + 23);
        ctx.font = '700 17px Georgia,serif';
        ctx.fillText('1957', sealX, sealY + 65);
        ctx.restore();

        const text = '郓城高级中学';
        const fs = 198;
        ctx.font = `700 ${fs}px "STKaiti","KaiTi","FangSong","STSong",serif`;
        if ('letterSpacing' in ctx) ctx.letterSpacing = '18px';
        const targetX = 1420;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.lineJoin = 'round';
        ctx.strokeStyle = 'rgba(255,247,225,.94)';
        ctx.lineWidth = 13;
        ctx.strokeText(text, targetX, h * 0.52);
        ctx.fillStyle = '#92231b';
        ctx.fillText(text, targetX, h * 0.52);
      });
    }

    function plaqueTexture() {
      const aspect = 28 / 2.6;
      return textTexture('郓城高级中学', aspect, {
        canvasH: 240,
        bg: '#103a30',
        border: 'rgba(225,183,107,.88)',
        borderWidth: 7,
        borderInset: 8,
        fill: '#f0d79f',
        outline: 'rgba(0,0,0,.2)',
        outlineWidth: 4,
        letterSpacing: 0.11,
        maxWidth: 0.88
      });
    }

    function avatarBadgeTexture() {
      return makeTexture(128, 128, (ctx, w, h) => {
        ctx.clearRect(0, 0, w, h);
        ctx.fillStyle = 'rgba(247,239,218,.95)';
        ctx.beginPath(); ctx.arc(64, 64, 52, 0, TAU); ctx.fill();
        ctx.strokeStyle = '#8b6a34';
        ctx.lineWidth = 6;
        ctx.beginPath(); ctx.arc(64, 64, 46, 0, TAU); ctx.stroke();
        ctx.fillStyle = '#174137';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.font = '700 60px "STKaiti","KaiTi","FangSong",serif';
        ctx.fillText('郓', 64, 64);
      });
    }

    // Build textures
    const TEX = {
      grass: grassTexture(),
      paving: pavingTexture(),
      asphalt: asphaltTexture(),
      soil: soilTexture(),
      field: fieldTexture(),
      court: courtTexture(),
      parking: parkingTexture(),
      windowDay: windowTexture('day'),
      windowDuskBright: windowTexture('duskBright'),
      windowDuskDim: windowTexture('duskDim'),
      windowDuskOff: windowTexture('duskOff'),
      atriumDay: atriumTexture('day'),
      atriumDusk: atriumTexture('dusk'),
      door: doorTexture(),
      fence: fenceTexture(),
      cloud: cloudTexture(),
      glow: glowTexture(),
      sun: sunTexture(),
      skyDay: skyTexture('day'),
      skyDusk: skyTexture('dusk'),
      flag: flagTexture(),
      plaque: plaqueTexture(),
      stoneSign: stoneSignTexture(),
      badge: avatarBadgeTexture(),
    };

    // -------------------------------------------------------------------------
    // Materials
    // -------------------------------------------------------------------------
    const wallMats = {};
    function wallMat(hex) {
      if (!wallMats[hex]) {
        wallMats[hex] = new THREE.MeshStandardMaterial({
          color: new THREE.Color(hex),
          roughness: 0.88,
          metalness: 0.02
        });
      }
      return wallMats[hex];
    }
    const MAT = {
      trim: new THREE.MeshStandardMaterial({ color: 0xf0e6d3, roughness: 0.86 }),
      roof: new THREE.MeshStandardMaterial({ color: 0x304854, roughness: 0.74, metalness: 0.08, side: THREE.DoubleSide, flatShading: true }),
      roofDark: new THREE.MeshStandardMaterial({ color: 0x21333d, roughness: 0.7, metalness: 0.08 }),
      plinth: new THREE.MeshStandardMaterial({ color: 0x8c877c, roughness: 0.92 }),
      stone: new THREE.MeshStandardMaterial({ color: 0xd7c8b4, roughness: 0.86 }),
      canopy: new THREE.MeshStandardMaterial({ color: 0x18483d, roughness: 0.58, metalness: 0.22 }),
      hedge: new THREE.MeshStandardMaterial({ color: 0x51753d, roughness: 1.0 }),
      hedgeLight: new THREE.MeshStandardMaterial({ color: 0x668847, roughness: 1.0 }),
      soil: new THREE.MeshStandardMaterial({ color: 0x6d5844, roughness: 1.0 }),
      metal: new THREE.MeshStandardMaterial({ color: 0x354b45, roughness: 0.55, metalness: 0.45 }),
      whiteMetal: new THREE.MeshStandardMaterial({ color: 0xe7e3d6, roughness: 0.48, metalness: 0.25 }),
      flagpole: new THREE.MeshStandardMaterial({ color: 0xdcdcd3, roughness: 0.38, metalness: 0.5 }),
      cement: new THREE.MeshStandardMaterial({ color: 0xbab4a7, roughness: 0.95 }),
      seatBlue: new THREE.MeshStandardMaterial({ color: 0x2c5a73, roughness: 0.75 }),
      trunk: new THREE.MeshStandardMaterial({ color: 0x6d5138, roughness: 1.0 }),
      foliage: new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.95, flatShading: true }),
      shrub: new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1.0, flatShading: true }),
      flower: new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9 }),
      glassDark: new THREE.MeshStandardMaterial({ color: 0x2e4856, roughness: 0.18, metalness: 0.35 }),
      tire: new THREE.MeshStandardMaterial({ color: 0x1b1f1f, roughness: 0.92 }),
      window: [
        new THREE.MeshStandardMaterial({ map: TEX.windowDay, roughness: 0.3, metalness: 0.12, side: THREE.DoubleSide, emissive: 0x000000, emissiveIntensity: 0 }),
        new THREE.MeshStandardMaterial({ map: TEX.windowDay, roughness: 0.3, metalness: 0.12, side: THREE.DoubleSide, emissive: 0x000000, emissiveIntensity: 0 }),
        new THREE.MeshStandardMaterial({ map: TEX.windowDay, roughness: 0.3, metalness: 0.12, side: THREE.DoubleSide, emissive: 0x000000, emissiveIntensity: 0 })
      ],
      lampGlobe: new THREE.MeshStandardMaterial({ color: 0xfff2d1, roughness: 0.46, emissive: new THREE.Color(0xffb75e), emissiveIntensity: 0.08 }),
      lampPole: new THREE.MeshStandardMaterial({ color: 0x253a34, roughness: 0.62, metalness: 0.26 }),
      sign: new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, toneMapped: false })
    };

    const flagMaterial = new THREE.MeshStandardMaterial({
      map: TEX.flag,
      side: THREE.DoubleSide,
      roughness: 0.86,
      metalness: 0.0,
      emissive: 0x190602,
      emissiveIntensity: 0.25
    });

    // -------------------------------------------------------------------------
    // Scene registries
    // -------------------------------------------------------------------------
    const colliders = [];
    const circleColliders = [];
    const mapBuildings = [];
    const windowBuckets = [[], [], []];
    const glassFeatures = [];
    const v9Buildings = [];
    const trees = [];
    const canopies = [];
    const treeMarkers = [];
    const shrubs = [];
    const flowers = [];
    const lamps = [];
    const lampGlows = [];
    const cloudSprites = [];
    const animated = { flag: null, stars: null, sun: null };
    let flagBase = null;

    const addBox = (w, h, d, mat, x, y, z, cast = true, receive = true) => {
      const m = new THREE.Mesh(unitBox, mat);
      m.position.set(x, y, z);
      m.scale.set(w, h, d);
      m.castShadow = cast;
      m.receiveShadow = receive;
      scene.add(m);
      return m;
    };

    const addCylinder = (rTop, rBot, h, mat, x, y, z, seg = 12, cast = true) => {
      const m = new THREE.Mesh(new THREE.CylinderGeometry(rTop, rBot, h, seg), mat);
      m.position.set(x, y, z);
      m.castShadow = cast;
      m.receiveShadow = true;
      scene.add(m);
      return m;
    };

    const addCollider = (x, z, w, d, h = 10) => {
      colliders.push({ x0: x - w / 2, x1: x + w / 2, z0: z - d / 2, z1: z + d / 2, h });
    };
    const addCircleCollider = (x, z, r, h = 2) => {
      circleColliders.push({ x, z, r, h });
    };

    function addSignPlane(tex, w, h, x, y, z, ry = 0) {
      const mat = MAT.sign.clone();
      mat.map = tex;
      mat.needsUpdate = true;
      const m = new THREE.Mesh(unitPlane, mat);
      m.position.set(x, y, z);
      m.rotation.y = ry;
      m.scale.set(w, h, 1);
      m.renderOrder = 3;
      scene.add(m);
      return m;
    }

    // -------------------------------------------------------------------------
    // Ground, paving and water-less hardscape
    // -------------------------------------------------------------------------
    function buildGround() {
      const groundTex = repeatTexture(TEX.grass, 140, 140);
      const groundMat = new THREE.MeshStandardMaterial({ map: groundTex, roughness: 1.0 });
      const ground = new THREE.Mesh(unitPlane, groundMat);
      ground.rotation.x = -PI / 2;
      ground.scale.set(1800, 1800, 1);
      ground.position.set(0, -0.06, 0);
      ground.receiveShadow = true;
      scene.add(ground);

      const lawnTex = repeatTexture(TEX.grass, 44, 36);
      const lawnMat = new THREE.MeshStandardMaterial({ map: lawnTex, roughness: 1.0 });
      const lawn = new THREE.Mesh(unitPlane, lawnMat);
      lawn.rotation.x = -PI / 2;
      lawn.scale.set(256, 210, 1);
      lawn.position.set(0, -0.025, -0.5);
      lawn.receiveShadow = true;
      scene.add(lawn);

      const fenceMatBase = new THREE.MeshStandardMaterial({ map: TEX.fence, transparent: true, alphaTest: 0.35, side: THREE.DoubleSide, roughness: 0.8, metalness: 0.2 });

      // Paved interior
      for (const z of PAVED) {
        let mat;
        if (z.type === 'parking') {
          mat = new THREE.MeshStandardMaterial({ map: TEX.parking, roughness: 0.95 });
        } else if (z.type === 'asphalt') {
          mat = new THREE.MeshStandardMaterial({ map: repeatTexture(TEX.asphalt, z.w / 7, z.d / 7), roughness: 0.95 });
        } else {
          mat = new THREE.MeshStandardMaterial({ map: repeatTexture(TEX.paving, z.w / 6, z.d / 6), roughness: 0.95 });
        }
        const m = new THREE.Mesh(unitPlane, mat);
        m.rotation.x = -PI / 2;
        m.scale.set(z.w, z.d, 1);
        m.position.set(z.x, z.y, z.z);
        m.receiveShadow = true;
        scene.add(m);
      }

      // Sports field
      const fieldMat = new THREE.MeshStandardMaterial({ map: TEX.field, roughness: 0.96 });
      const field = new THREE.Mesh(unitPlane, fieldMat);
      field.rotation.x = -PI / 2;
      field.scale.set(TRACK.w, TRACK.d, 1);
      field.position.set(TRACK.x, 0.045, TRACK.z);
      field.receiveShadow = true;
      scene.add(field);

      // Curbs around the field
      addBox(TRACK.w + 1.4, 0.13, 0.35, MAT.cement, TRACK.x, 0.08, TRACK.z + TRACK.d / 2 + 0.1, false);
      addBox(TRACK.w + 1.4, 0.13, 0.35, MAT.cement, TRACK.x, 0.08, TRACK.z - TRACK.d / 2 - 0.1, false);
      addBox(0.35, 0.13, TRACK.d + 1.4, MAT.cement, TRACK.x + TRACK.w / 2 + 0.1, 0.08, TRACK.z, false);
      addBox(0.35, 0.13, TRACK.d + 1.4, MAT.cement, TRACK.x - TRACK.w / 2 - 0.1, 0.08, TRACK.z, false);

      // Basketball courts
      const courtTex = TEX.court;
      for (const c of COURTS) {
        const mat = new THREE.MeshStandardMaterial({ map: courtTex, roughness: 0.9 });
        const m = new THREE.Mesh(unitPlane, mat);
        m.rotation.x = -PI / 2;
        m.scale.set(c.w, c.d, 1);
        m.position.set(c.x, 0.055, c.z);
        m.receiveShadow = true;
        scene.add(m);
      }

      // Campus perimeter: low brick wall + metal fence
      const addFenceLine = (x1, z1, x2, z2) => {
        const dx = x2 - x1, dz = z2 - z1;
        const len = Math.hypot(dx, dz);
        const horizontal = Math.abs(dx) > Math.abs(dz);
        const mx = (x1 + x2) / 2, mz = (z1 + z2) / 2;
        if (horizontal) {
          addBox(len, 1.0, 0.42, wallMat('#a86d5c'), mx, 0.5, mz, true, true);
        } else {
          addBox(0.42, 1.0, len, wallMat('#a86d5c'), mx, 0.5, mz, true, true);
        }
        const tex = TEX.fence.clone();
        tex.wrapS = THREE.RepeatWrapping;
        tex.repeat.set(len / 3.4, 1);
        tex.needsUpdate = true;
        const mat = fenceMatBase.clone();
        mat.map = tex;
        mat.needsUpdate = true;
        const f = new THREE.Mesh(unitPlane, mat);
        f.scale.set(len, 1.55, 1);
        f.position.set(mx, 1.78, mz);
        f.rotation.y = horizontal ? 0 : PI / 2;
        f.receiveShadow = true;
        scene.add(f);

        // Posts
        const posts = Math.max(2, Math.round(len / 13));
        for (let i = 0; i <= posts; i++) {
          const t = i / posts;
          const px = lerp(x1, x2, t), pz = lerp(z1, z2, t);
          const post = new THREE.Mesh(unitBox, wallMat('#8e6352'));
          post.scale.set(0.55, 1.55, 0.55);
          post.position.set(px, 0.78, pz);
          post.castShadow = true;
          scene.add(post);
        }
      };
      // North, east and west boundaries
      addFenceLine(-128, -104.8, 128, -104.8);
      addFenceLine(-128, -104.8, -128, 104.8);
      addFenceLine(128, -104.8, 128, 104.8);
      // South wall, split by the gate
      addFenceLine(-128, 104.8, -33.4, 104.8);
      addFenceLine(3.4, 104.8, 128, 104.8);
    }

    // -------------------------------------------------------------------------
    // Buildings and windows
    // -------------------------------------------------------------------------
    function pushWindow(style, x, y, z, ry, w, h) {
      windowBuckets[style].push({ x, y, z, ry, w, h });
    }

    function addHipRoof(x, z, w, d, baseY, roofH) {
      const ov = 0.72;
      const W = w / 2 + ov;
      const D = d / 2 + ov;
      const r = Math.max(0.35, W - D);
      const pos = [
        -W, 0, -D,
         W, 0, -D,
         W, 0,  D,
        -W, 0,  D,
        -r, roofH, 0,
         r, roofH, 0
      ];
      const idx = [
        3, 2, 5, 3, 5, 4,
        1, 0, 4, 1, 4, 5,
        0, 3, 4,
        2, 1, 5
      ];
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      geo.setIndex(idx);
      geo.computeVertexNormals();
      const roof = new THREE.Mesh(geo, MAT.roof);
      roof.position.set(x, baseY, z);
      roof.castShadow = true;
      roof.receiveShadow = true;
      scene.add(roof);

      // Eaves band
      addBox(w + 1.5, 0.18, d + 1.5, MAT.trim, x, baseY + 0.07, z, false, true);
      // Ridge cap and finials
      addBox(2 * r + 0.25, 0.18, 0.34, MAT.roofDark, x, baseY + roofH + 0.06, z, true, false);
      const finialGeo = new THREE.CylinderGeometry(0.04, 0.13, 0.7, 8);
      for (const sx of [-1, 1]) {
        const f = new THREE.Mesh(finialGeo, MAT.roofDark);
        f.position.set(x + sx * r, baseY + roofH + 0.28, z);
        f.castShadow = false;
        scene.add(f);
      }
    }

    function addFlatRoof(x, z, w, d, baseY, opts) {
      opts = opts || {};
      addBox(w + 0.5, 0.24, d + 0.5, MAT.trim, x, baseY + 0.12, z, true, true);
      const ph = 0.7;
      addBox(w + 0.5, ph, 0.22, MAT.trim, x, baseY + 0.42, z + d / 2 + 0.14, true, true);
      addBox(w + 0.5, ph, 0.22, MAT.trim, x, baseY + 0.42, z - d / 2 - 0.14, true, true);
      addBox(0.22, ph, d + 0.5, MAT.trim, x + w / 2 + 0.14, baseY + 0.42, z, true, true);
      addBox(0.22, ph, d + 0.5, MAT.trim, x - w / 2 - 0.14, baseY + 0.42, z, true, true);
      const dark = new THREE.MeshStandardMaterial({ color: 0x4f6268, roughness: 0.8 });
      if (!opts.noEquipment) {
        addBox(3.4, 1.2, 2.2, dark, x - w * 0.2, baseY + 0.85, z - d * 0.18, true, true);
        addBox(2.2, 0.8, 1.8, dark, x + w * 0.19, baseY + 0.68, z + d * 0.14, true, true);
        addCylinder(0.4, 0.45, 1.4, dark, x + w * 0.07, baseY + 0.95, z - d * 0.2, 10, true);
      }
    }

    function addSolarPanels(x, z, w, baseY) {
      const panelMat = new THREE.MeshStandardMaterial({ color: 0x1d3c55, roughness: 0.28, metalness: 0.4 });
      for (let i = 0; i < 6; i++) {
        const px = x - w * 0.36 + i * (w * 0.72 / 5);
        const p = new THREE.Mesh(unitBox, panelMat);
        p.scale.set(3.3, 0.12, 2.1);
        p.position.set(px, baseY + 0.34, z);
        p.rotation.x = -0.26;
        p.castShadow = true;
        p.receiveShadow = true;
        scene.add(p);
      }
    }

    function createBuilding(def) {
      v9Buildings.push(def);
      const floorH = def.floorH || 3.65;
      const h = def.floors * floorH;
      const front = def.z + def.d / 2;
      const wall = wallMat(def.wall);
      const baseY = 0;

      addBox(def.w, h, def.d, wall, def.x, h / 2, def.z, true, true);
      addBox(def.w + 0.32, 0.62, def.d + 0.32, MAT.plinth, def.x, 0.31, def.z, true, true);
      // White floor bands
      for (let f = 1; f < def.floors; f++) {
        addBox(def.w + 0.18, 0.16, def.d + 0.18, MAT.trim, def.x, f * floorH, def.z, false, true);
      }
      addBox(def.w + 0.28, 0.26, def.d + 0.28, MAT.trim, def.x, h - 0.08, def.z, false, true);
      // Corner pilasters
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          addBox(0.34, h - 0.2, 0.34, MAT.trim, def.x + sx * (def.w / 2 - 0.02), h / 2, def.z + sz * (def.d / 2 - 0.02), false, true);
        }
      }

      // Roof
      if (def.roof === 'flat') {
        addFlatRoof(def.x, def.z, def.w, def.d, h, { noEquipment: def.noEquipment });
        if (def.solar) addSolarPanels(def.x, def.z, def.w, h + 0.24);
      } else {
        addHipRoof(def.x, def.z, def.w, def.d, h, def.roofH || 2.6);
      }

      // Collider
      addCollider(def.x, def.z, def.w, def.d, h + (def.roof === 'flat' ? 0.7 : def.roofH || 2.6));

      // Map footprint
      mapBuildings.push({ x: def.x, z: def.z, w: def.w, d: def.d, color: def.wall });

      // Door
      const doorW = def.door === false ? 0 : (def.doorW || 2.5);
      const doorH = def.doorH || 3.0;
      const avoid = [];
      if (doorW) {
        avoid.push({ x0: def.x - doorW / 2 - 0.35, x1: def.x + doorW / 2 + 0.35, y0: 0, y1: 3.65 });
        const dm = new THREE.MeshStandardMaterial({ map: TEX.door, roughness: 0.5, metalness: 0.12 });
        const d = new THREE.Mesh(unitPlane, dm);
        d.position.set(def.x, doorH / 2 + 0.03, front + 0.045);
        d.scale.set(doorW, doorH, 1);
        scene.add(d);
      }

      // Sign
      if (def.sign) {
        const s = def.sign;
        const avoidPad = 0.35;
        avoid.push({ x0: def.x - s.w / 2 - avoidPad, x1: def.x + s.w / 2 + avoidPad, y0: s.y - s.h / 2 - 0.25, y1: s.y + s.h / 2 + 0.25 });
        const aspect = s.w / s.h;
        const tex = textTexture(s.text, aspect, {
          fill: s.fill || '#7f1c15',
          outline: s.outline || 'rgba(255,246,225,.92)',
          outlineWidth: s.outlineWidth || 9,
          letterSpacing: s.letterSpacing || 0.08,
          maxWidth: 0.92,
          shadow: 'rgba(0,0,0,.25)',
          shadowBlur: 5
        });
        addSignPlane(tex, s.w, s.h, def.x, s.y, front + 0.06, 0);
      }

      // Windows
      const winW = def.windowW || 1.5;
      const winH = def.windowH || 1.84;
      const sideData = [
        { side: 'south', len: def.w, ry: 0 },
        { side: 'north', len: def.w, ry: PI },
        { side: 'east', len: def.d, ry: PI / 2 },
        { side: 'west', len: def.d, ry: -PI / 2 }
      ];
      const margin = 1.5;
      for (const sd of sideData) {
        const n = Math.max(2, Math.round((sd.len - margin * 2) / 3.15));
        const usable = sd.len - margin * 2;
        for (let f = 0; f < def.floors; f++) {
          const y = f * floorH + floorH * 0.53;
          for (let i = 0; i < n; i++) {
            const u = -sd.len / 2 + margin + (i + 0.5) * (usable / n);
            if (sd.side === 'south') {
              const wx = def.x + u;
              let skip = false;
              for (const a of avoid) {
                if (wx > a.x0 && wx < a.x1 && y > a.y0 && y < a.y1) { skip = true; break; }
              }
              if (skip) continue;
            }
            let style = 0;
            const r = rand();
            if (r > 0.72) style = 2;
            else if (r > 0.44) style = 1;
            if (sd.side === 'south') {
              pushWindow(style, def.x + u, y, front + 0.032, sd.ry, winW, winH);
            } else if (sd.side === 'north') {
              pushWindow(style, def.x + u, y, def.z - def.d / 2 - 0.032, sd.ry, winW, winH);
            } else if (sd.side === 'east') {
              pushWindow(style, def.x + def.w / 2 + 0.032, y, def.z + u, sd.ry, winW, winH);
            } else {
              pushWindow(style, def.x - def.w / 2 - 0.032, y, def.z + u, sd.ry, winW, winH);
            }
          }
        }
      }

      // Steps
      const steps = def.steps === undefined ? 2 : def.steps;
      for (let i = 0; i < steps; i++) {
        const sh = 0.18 * (steps - i);
        const sw = doorW + 3.0 - i * 0.35;
        addBox(sw, sh, 0.47, MAT.cement, def.x, sh / 2, front + 0.28 + i * 0.42, true, true);
      }

      // Door canopy
      if (doorW && def.canopy !== false) {
        addBox(doorW + 2.4, 0.28, 2.0, MAT.canopy, def.x, 3.62, front + 0.96, true, true);
        addBox(doorW + 2.9, 0.1, 2.4, MAT.trim, def.x, 3.8, front + 0.96, false, true);
      }

      // Foundation hedges left and right of the door
      if (def.hedge !== false && def.floors > 0) {
        const gap = doorW ? doorW + 3.0 : 0.5;
        if (def.w > gap + 5) {
          const segW = (def.w - gap) / 2 - 1.45;
          if (segW > 1.2) {
            addHedge(def.x - gap / 2 - segW / 2 - 0.65, front + 0.95, segW, 0.95, 0.58);
            addHedge(def.x + gap / 2 + segW / 2 + 0.65, front + 0.95, segW, 0.95, 0.58);
          }
        }
      }
    }

    function addHedge(x, z, w, d, h = 0.58) {
      addBox(w, h, d, MAT.hedge, x, h / 2, z, true, true);
      addCollider(x, z, w, d, h + 0.1);
      // Soft leafy top variation
      for (let i = 0; i < Math.max(3, Math.round(w / 2.2)); i++) {
        const bx = x - w / 2 + 1 + (w - 2) * (i / Math.max(1, Math.round(w / 2.2) - 1));
        shrubs.push({ x: bx, y: h + 0.12, z, s: 0.35 + rand() * 0.18, color: rand() > 0.5 ? 0x5d8446 : 0x6a904f });
      }
    }

    function finalizeWindows() {
      const wash = new THREE.Object3D();
      const frameMat = new THREE.MeshStandardMaterial({ color: 0xe9dcc6, roughness: 0.82 });
      const sillMat = new THREE.MeshStandardMaterial({ color: 0xd6c9b4, roughness: 0.88 });
      for (let s = 0; s < 3; s++) {
        const list = windowBuckets[s];
        if (!list.length) continue;
        const mesh = new THREE.InstancedMesh(unitPlane, MAT.window[s], list.length);
        const dummy = new THREE.Object3D();
        list.forEach((w, i) => {
          dummy.position.set(w.x, w.y, w.z);
          dummy.rotation.set(0, w.ry, 0);
          dummy.scale.set(w.w, w.h, 1);
          dummy.updateMatrix();
          mesh.setMatrixAt(i, dummy.matrix);
        });
        mesh.instanceMatrix.needsUpdate = true;
        mesh.castShadow = false;
        mesh.receiveShadow = false;
        mesh.frustumCulled = false;
        scene.add(mesh);

        // v9 joinery: wrap every glazing panel in a pale surround, with a
        // projecting drip cap and a deeper weathered stone sill. Both layers
        // are instanced, so the richer facade costs two draw calls, not
        // thousands of individual meshes.
        const frames = new THREE.InstancedMesh(unitBox, frameMat, list.length * 3);
        const sills = new THREE.InstancedMesh(unitBox, sillMat, list.length * 3);
        const placeTrim = (target, index, w, lx, ly, lz, sx, sy, sz) => {
          const c = Math.cos(w.ry), sn = Math.sin(w.ry);
          wash.position.set(w.x + c * lx + sn * lz, w.y + ly, w.z - sn * lx + c * lz);
          wash.rotation.set(0, w.ry, 0);
          wash.scale.set(sx, sy, sz);
          wash.updateMatrix();
          target.setMatrixAt(index, wash.matrix);
        };
        list.forEach((w, i) => {
          // two slim jambs, head, projecting cap and two-stage sill
          placeTrim(frames, i * 3, w, -w.w / 2 - 0.055, 0, 0.065, 0.13, w.h + 0.16, 0.17);
          placeTrim(frames, i * 3 + 1, w, w.w / 2 + 0.055, 0, 0.065, 0.13, w.h + 0.16, 0.17);
          placeTrim(frames, i * 3 + 2, w, 0, w.h / 2 + 0.065, 0.065, w.w + 0.11, 0.13, 0.17);
          placeTrim(sills, i * 3, w, 0, -w.h / 2 - 0.095, 0.07, w.w + 0.42, 0.11, 0.24);
          placeTrim(sills, i * 3 + 1, w, 0, -w.h / 2 - 0.18, 0.045, w.w + 0.29, 0.09, 0.19);
          placeTrim(sills, i * 3 + 2, w, 0, w.h / 2 + 0.175, 0.09, w.w + 0.35, 0.08, 0.25);
        });
        for (const m of [frames, sills]) {
          m.instanceMatrix.needsUpdate = true;
          m.castShadow = false;
          m.receiveShadow = true;
          m.frustumCulled = false;
          scene.add(m);
        }
        frames.name = 'v9-window-surrounds-' + s;
        sills.name = 'v9-window-sills-' + s;
      }
    }

    function addAtrium(x, zFront, y, w, h, ry = 0) {
      const mat = new THREE.MeshStandardMaterial({
        map: TEX.atriumDay,
        roughness: 0.22,
        metalness: 0.28,
        emissive: new THREE.Color(0x000000),
        emissiveIntensity: 0
      });
      const m = new THREE.Mesh(unitPlane, mat);
      m.position.set(x, y, zFront);
      m.rotation.y = ry;
      m.scale.set(w, h, 1);
      scene.add(m);
      glassFeatures.push(mat);
    }

    function buildBuildings() {
      const defs = [
        {
          name: '学思楼', x: -15, z: 29, w: 24, d: 22, floors: 5, roofH: 4.3, wall: '#b86754',
          sign: { text: '学思楼', w: 8.6, h: 1.52, y: 6.36 },
          doorW: 2.9, doorH: 3.25, canopy: false, steps: 0, hedge: false
        },
        {
          name: '学思楼', x: -44, z: 31, w: 34, d: 18, floors: 4, roofH: 3.0, wall: '#b86754',
          door: false, sign: false, hedge: true
        },
        {
          name: '学思楼', x: 14, z: 31, w: 34, d: 18, floors: 4, roofH: 3.0, wall: '#b86754',
          door: false, sign: false, hedge: true
        },
        {
          name: '博雅书院', x: -86, z: 28, w: 30, d: 18, floors: 4, roofH: 2.8, wall: '#bb705c',
          sign: { text: '博雅书院', w: 6.6, h: 1.15, y: 13.62 }, doorW: 2.8
        },
        {
          name: '格致楼', x: 69, z: 9, w: 34, d: 22, floors: 5, wall: '#c07a63', roof: 'flat', solar: true,
          sign: { text: '格致楼', w: 7.4, h: 1.15, y: 17.0 }, doorW: 3.0
        },
        {
          name: '至善楼', x: -103, z: -30, w: 44, d: 15, floors: 5, roofH: 2.6, wall: '#b96d5a',
          sign: { text: '至善楼', w: 9.4, h: 1.15, y: 17.02 }, doorW: 2.6
        },
        {
          name: '达德楼', x: -103, z: -68, w: 44, d: 15, floors: 5, roofH: 2.6, wall: '#b96d5a',
          sign: { text: '达德楼', w: 9.4, h: 1.15, y: 17.02 }, doorW: 2.6
        },
        {
          name: '学生餐厅', x: -15, z: -56, w: 62, d: 26, floors: 2, floorH: 4.2, roofH: 3.3, wall: '#c58169',
          sign: { text: '学生餐厅', w: 9.8, h: 1.15, y: 7.58 }, doorW: 4.2, doorH: 3.2, windowW: 1.95, windowH: 1.95
        },
        {
          name: '思源楼', x: 50, z: -49, w: 42, d: 28, floors: 3, floorH: 4.2, roofH: 3.2, wall: '#b96f5d',
          sign: { text: '思源楼', w: 8.0, h: 1.15, y: 11.78 }, doorW: 3.25, doorH: 3.2, windowW: 1.6, windowH: 1.95
        },
        {
          name: '体育训练中心', x: 95, z: -84, w: 32, d: 14, floors: 5, roofH: 2.5, wall: '#bd7763',
          sign: { text: '体育训练中心', w: 9.0, h: 1.15, y: 17.02 }, doorW: 2.5
        },
        {
          name: '门卫室', x: 20, z: 99.4, w: 7, d: 4.5, floors: 1, floorH: 3.2, wall: '#d5c7b1', roof: 'flat',
          noEquipment: true, doorW: 1.5, doorH: 2.5, sign: false, hedge: false, steps: 1, canopy: false
        }
      ];
      for (const def of defs) createBuilding(def);

      // Main entrance: wide canopy and steps
      const front = 40;
      addBox(13, 0.34, 6.1, MAT.canopy, -15, 5.25, front + 3.05, true, true);
      addBox(13.6, 0.12, 6.6, MAT.trim, -15, 5.48, front + 3.05, true, true);
      // Three lanterns under the entrance canopy
      for (const lx of [-19.2, -15, -10.8]) {
        addCylinder(0.018, 0.018, 0.3, MAT.metal, lx, 4.92, front + 3.05, 6, false);
        const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.16, 10, 8), MAT.lampGlobe);
        bulb.position.set(lx, 4.76, front + 3.05);
        scene.add(bulb);
      }
      for (const sx of [-1, 1]) {
        for (const sz of [0, 1]) {
          const cx = -15 + sx * 5.55;
          const cz = front + 3.05 + sz * -2.25 + 2.25;
          // two front columns and two rear columns
          const zz = sz === 0 ? front + 0.6 : front + 5.4;
          const col = addCylinder(0.29, 0.34, 5.05, MAT.trim, cx, 2.6, zz, 12, true);
          addBox(0.86, 0.22, 0.86, MAT.trim, cx, 0.22, zz, true, true);
          addBox(0.78, 0.18, 0.78, MAT.trim, cx, 5.02, zz, true, true);
          addCircleCollider(cx, zz, 0.44, 5.2);
        }
      }
      for (let i = 0; i < 4; i++) {
        const sh = 0.2 * (4 - i);
        addBox(18.5 - i * 0.55, sh, 0.62, MAT.cement, -15, sh / 2, front + 0.32 + i * 0.56, true, true);
      }
      addBox(0.24, 2.2, 0.24, MAT.canopy, -14.7, 4.0, front - 0.12, false, true);
      addBox(0.24, 2.2, 0.24, MAT.canopy, -15.3, 4.0, front - 0.12, false, true);

      // Glazing features
      addAtrium(69, 20.06, 9.97, 11.5, 11.3);
      addAtrium(50, -34.96, 7.92, 11.0, 6.9);
    }

    // -------------------------------------------------------------------------
    // Gate, monument, flag, sports extras
    // -------------------------------------------------------------------------
    function buildGate() {
      const z = 103.6;
      const px = [-33.3, 3.3];
      for (const x of px) {
        addBox(2.7, 6.5, 2.7, wallMat('#a96553'), x, 3.25, z, true, true);
        addBox(3.3, 0.35, 3.3, MAT.plinth, x, 0.18, z, true, true);
        addBox(3.25, 0.25, 3.25, MAT.trim, x, 6.55, z, true, true);
        addBox(3.3, 0.26, 3.3, MAT.trim, x, 5.2, z, false, true);
        addBox(0.8, 0.26, 0.8, MAT.roofDark, x, 6.85, z, true, false);
        addBox(3.0, 0.3, 3.0, MAT.roofDark, x, 6.78, z + 0.02, true, false);
        addCollider(x, z, 2.7, 2.7, 6.8);
        // pillar lanterns
        addLampAt(x, z - 1.55, 4.6);
      }
      addBox(40, 1.56, 1.25, MAT.canopy, -15, 7.15, z, true, true);
      addBox(40.4, 0.18, 1.5, MAT.trim, -15, 7.98, z, false, true);
      addHipRoof(-15, z, 40, 2.3, 8.07, 1.25);

      addSignPlane(TEX.plaque, 28, 2.6, -15, 7.15, z + 0.66, 0);
      const backTex = TEX.plaque;
      addSignPlane(backTex, 28, 2.6, -15, 7.15, z - 0.66, PI);

      // Gate number plaques on the pillars
      const small = textTexture('1957', 2.2, {
        canvasH: 160, fill: '#f0d89e', bg: '#123d33', border: 'rgba(221,178,103,.8)', borderWidth: 4, borderInset: 4,
        family: 'Georgia,serif', letterSpacing: 0.08, outline: false
      });
      addSignPlane(small, 1.15, 0.52, -33.3, 4.64, z - 1.38, 0);
      addSignPlane(small, 1.15, 0.52, 3.3, 4.64, z - 1.38, 0);
      addSignPlane(small, 1.15, 0.52, -33.3, 4.64, z + 1.38, PI);
      addSignPlane(small, 1.15, 0.52, 3.3, 4.64, z + 1.38, PI);

      // Horizontal gate bars, tucked back when open
      for (const x of [-28.7, -1.3]) {
        const bar = addBox(0.16, 4.0, 0.16, MAT.metal, x, 2.25, z - 0.8, false, true);
        bar.rotation.y = 0.22;
      }
    }

    function buildMonument() {
      const x = 5, z = 66.2;
      addBox(23.8, 0.26, 2.25, MAT.plinth, x, 0.13, z, true, true);
      addBox(22.2, 2.65, 1.12, MAT.stone, x, 1.55, z, true, true);
      addBox(22.6, 0.18, 1.42, MAT.stone, x, 2.93, z, true, true);
      addBox(22.5, 0.16, 1.35, MAT.plinth, x, 0.34, z, false, true);
      addSignPlane(TEX.stoneSign, 22, 2.35, x, 1.67, z + 0.585, 0);
      addCollider(x, z, 22.2, 1.12, 3.1);
      // Low planting bed in front
      addBox(22.8, 0.18, 1.5, MAT.soil, x, 0.14, z + 1.72, false, true);
      addBox(22.8, 0.24, 0.32, MAT.hedge, x, 0.38, z + 2.32, true, true);
      for (let i = 0; i < 30; i++) {
        flowers.push({
          x: x - 10.6 + i * (21.2 / 29) + (rand() - 0.5) * 0.2,
          y: 0.46 + rand() * 0.12,
          z: z + 1.75 + (rand() - 0.5) * 0.65,
          s: 0.09 + rand() * 0.06,
          color: [0xd8574a, 0xf1c84e, 0xf4e6cf, 0xc85c86][i % 4]
        });
      }
      for (let i = 0; i < 18; i++) {
        shrubs.push({
          x: x - 10.5 + i * (21 / 17) + (rand() - 0.5) * 0.35,
          y: 0.46 + rand() * 0.08,
          z: z + 1.45 + (rand() - 0.5) * 0.25,
          s: 0.26 + rand() * 0.18,
          color: rand() > 0.45 ? 0x5b8145 : 0x698f4f
        });
      }
      // A golden tree on the right flank keeps the central axis open
      addTree(x + 12.4, z + 1.3, { h: 4.7, r: 3.3, golden: true, marker: true });
    }

    function buildFlag() {
      const x = -15, z = 78;
      // Circular planter with a radial stone apron
      const apronMat = new THREE.MeshStandardMaterial({ color: 0xc7bca9, roughness: 0.94 });
      const apron = new THREE.Mesh(new THREE.RingGeometry(3.64, 6.35, 64), apronMat);
      apron.rotation.x = -PI / 2;
      apron.position.set(x, 0.048, z);
      apron.receiveShadow = true;
      scene.add(apron);
      const apronEdge = new THREE.Mesh(new THREE.RingGeometry(6.35, 6.62, 64), MAT.trim);
      apronEdge.rotation.x = -PI / 2;
      apronEdge.position.set(x, 0.05, z);
      apronEdge.receiveShadow = true;
      scene.add(apronEdge);
      // radial joints
      const jointMat = new THREE.MeshStandardMaterial({ color: 0xa89e8c, roughness: 1 });
      for (let i = 0; i < 16; i++) {
        const a = (i / 16) * TAU;
        const joint = new THREE.Mesh(unitBox, jointMat);
        joint.scale.set(0.055, 0.01, 2.72);
        joint.position.set(x + Math.sin(a) * 5.02, 0.053, z + Math.cos(a) * 5.02);
        joint.rotation.y = a;
        scene.add(joint);
      }
      addCylinder(3.45, 3.45, 0.34, MAT.cement, x, 0.17, z, 48, true);
      addCylinder(3.08, 3.08, 0.38, MAT.soil, x, 0.2, z, 48, false);
      addCircleCollider(x, z, 3.55, 0.7);

      // Flagpole
      addCylinder(0.075, 0.12, 15.8, MAT.flagpole, x, 7.9, z, 12, true);
      addCylinder(0.28, 0.38, 0.45, MAT.stone, x, 0.62, z, 16, true);
      const finial = new THREE.Mesh(new THREE.SphereGeometry(0.14, 12, 10), new THREE.MeshStandardMaterial({ color: 0xe9c777, roughness: 0.3, metalness: 0.55 }));
      finial.position.set(x, 15.88, z);
      finial.castShadow = true;
      scene.add(finial);

      // Flag
      const geo = new THREE.PlaneGeometry(4.8, 3.2, 24, 14);
      geo.translate(2.4, 0, 0);
      flagBase = geo.attributes.position.array.slice();
      const flag = new THREE.Mesh(geo, flagMaterial);
      flag.position.set(x + 0.08, 14.32, z);
      flag.castShadow = true;
      scene.add(flag);
      animated.flag = { mesh: flag, geo, base: flagBase };

      // Flowers / shrubs in the ring
      for (let i = 0; i < 100; i++) {
        const a = rand() * TAU;
        const rr = 1.25 + rand() * 1.55;
        flowers.push({
          x: x + Math.cos(a) * rr,
          y: 0.43 + rand() * 0.15,
          z: z + Math.sin(a) * rr,
          s: 0.075 + rand() * 0.06,
          color: [0xd95b4e, 0xf0c64b, 0xf2e5cc, 0xc95f86, 0xe58a52][i % 5]
        });
      }
      for (let i = 0; i < 18; i++) {
        const a = (i / 18) * TAU;
        shrubs.push({
          x: x + Math.cos(a) * 2.82,
          y: 0.54,
          z: z + Math.sin(a) * 2.82,
          s: 0.34 + rand() * 0.13,
          color: rand() > 0.5 ? 0x5b8345 : 0x6f9450
        });
      }
      // Low green ring under the flag
      const ring = new THREE.Mesh(new THREE.RingGeometry(0.72, 1.15, 40), new THREE.MeshStandardMaterial({ map: TEX.grass, roughness: 1 }));
      ring.rotation.x = -PI / 2;
      ring.position.set(x, 0.405, z);
      scene.add(ring);
    }

    function buildBleachers() {
      const x = 83, z0 = 35.3;
      for (let i = 0; i < 4; i++) {
        const z = z0 - i * 1.03;
        const h = 0.42 + i * 0.4;
        addBox(38, h, 1.02, MAT.cement, x, h / 2, z, true, true);
        addBox(38, 0.18, 0.72, MAT.seatBlue, x, h + 0.09, z + 0.31, true, true);
      }
      addBox(38, 0.45, 0.3, MAT.cement, x, 2.25, z0 - 3.35, true, true);
      // Stairs at each end
      for (const sx of [-16, 16]) {
        addBox(1.15, 0.28, 5.2, MAT.cement, x + sx, 1.45, z0 - 1.6, true, true);
      }
      addCollider(x, z0 - 1.6, 38, 5.2, 2.4);
    }

    function addHoop(x, z, facing) {
      // facing = +1 means the backboard faces +z (south), -1 faces -z
      const group = new THREE.Group();
      group.position.set(x, 0, z);
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.11, 3.4, 8), MAT.metal);
      pole.position.set(0, 1.7, facing === 1 ? -0.55 : 0.55);
      pole.castShadow = true;
      group.add(pole);
      const arm = new THREE.Mesh(unitBox, MAT.metal);
      arm.scale.set(0.11, 0.11, 0.78);
      arm.position.set(0, 3.33, facing === 1 ? -0.18 : 0.18);
      arm.castShadow = true;
      group.add(arm);
      const board = new THREE.Mesh(unitBox, new THREE.MeshStandardMaterial({ color: 0xf4f0e4, roughness: 0.6 }));
      board.scale.set(1.85, 1.12, 0.08);
      board.position.set(0, 3.38, facing === 1 ? 0.2 : -0.2);
      board.castShadow = true;
      group.add(board);
      const rim = new THREE.Mesh(new THREE.TorusGeometry(0.33, 0.035, 6, 18), new THREE.MeshStandardMaterial({ color: 0xc55a31, roughness: 0.45, metalness: 0.25 }));
      rim.rotation.x = PI / 2;
      rim.position.set(0, 3.02, facing === 1 ? 0.54 : -0.54);
      group.add(rim);
      scene.add(group);
    }

    function buildCourts() {
      for (const c of COURTS) {
        addHoop(c.x, c.z - c.d / 2 + 1.2, -1);
        addHoop(c.x, c.z + c.d / 2 - 1.2, 1);
      }
    }

    function addLampAt(x, z, height = 4.4) {
      const pos = new THREE.Vector3(x, height, z);
      lamps.push(pos);
    }

    // -------------------------------------------------------------------------
    // Trees, shrubs, flowers, lamps
    // -------------------------------------------------------------------------
    function addTree(x, z, opts) {
      opts = opts || {};
      const h = opts.h || (3.3 + rand() * 1.4);
      const rad = opts.r || (2.2 + rand() * 1.0);
      const trunkR = 0.16 + rand() * 0.09;
      const v = 0.92 + rand() * 0.16;
      trees.push({ x, z, h, color: 0x6c5139 });
      const sw = rad * (opts.golden ? 0.95 : 1);
      const color = opts.golden ? 0xb8a34d : null;
      // main crown
      canopies.push({
        x: x + (rand() - 0.5) * 0.4,
        y: h + rad * 0.74,
        z: z + (rand() - 0.5) * 0.4,
        sx: sw * v,
        sy: rad * 0.86 * (0.9 + rand() * 0.15),
        sz: sw * v * (0.92 + rand() * 0.14),
        ry: rand() * TAU,
        color: color
      });
      // secondary lobe
      canopies.push({
        x: x + (rand() - 0.5) * 1.25,
        y: h + rad * 1.43,
        z: z + (rand() - 0.5) * 1.25,
        sx: sw * 0.66,
        sy: rad * 0.58,
        sz: sw * 0.62,
        ry: rand() * TAU,
        color: color
      });
      // trunk instance is added separately via trees list
      treeMarkers.push({ x, z });
      if (opts.marker) {
        const grate = new THREE.Mesh(new THREE.CircleGeometry(1.35, 28), new THREE.MeshStandardMaterial({ map: repeatTexture(TEX.soil, 1, 1), roughness: 1 }));
        grate.rotation.x = -PI / 2;
        grate.position.set(x, 0.051, z);
        scene.add(grate);
        const rim = new THREE.Mesh(new THREE.RingGeometry(1.36, 1.62, 28), MAT.cement);
        rim.rotation.x = -PI / 2;
        rim.position.set(x, 0.052, z);
        scene.add(rim);
      }
    }

    function treeSpotFree(x, z) {
      if (x < -123 || x > 123 || z < -101 || z > 101) return false;
      for (const c of colliders) {
        if (x > c.x0 - 3.4 && x < c.x1 + 3.4 && z > c.z0 - 3.4 && z < c.z1 + 3.4) return false;
      }
      for (const p of PAVED) {
        if (x > p.x - p.w / 2 - 1.5 && x < p.x + p.w / 2 + 1.5 && z > p.z - p.d / 2 - 1.5 && z < p.z + p.d / 2 + 1.5) return false;
      }
      const tx = (x - TRACK.x) / (TRACK.w / 2 + 2.5);
      const tz = (z - TRACK.z) / (TRACK.d / 2 + 2.5);
      if (tx * tx + tz * tz < 1) return false;
      for (const c of COURTS) {
        if (x > c.x - c.w / 2 - 2 && x < c.x + c.w / 2 + 2 && z > c.z - c.d / 2 - 2 && z < c.z + c.d / 2 + 2) return false;
      }
      if (Math.hypot(x + 15, z - 78) < 6.2) return false;
      for (const p of POIS) {
        if (Math.hypot(x - p.view.x, z - p.view.z) < 11.5) return false;
      }
      for (const t of treeMarkers) {
        if (Math.hypot(x - t.x, z - t.z) < 4.6) return false;
      }
      return true;
    }

    function addLampInstances() {
      const poleGeo = new THREE.CylinderGeometry(0.055, 0.085, 1, 8);
      const globeGeo = new THREE.SphereGeometry(0.25, 12, 8);
      const capGeo = new THREE.CylinderGeometry(0.19, 0.28, 0.16, 10);
      const poleMesh = new THREE.InstancedMesh(poleGeo, MAT.lampPole, lamps.length);
      const globeMesh = new THREE.InstancedMesh(globeGeo, MAT.lampGlobe, lamps.length);
      const capMesh = new THREE.InstancedMesh(capGeo, MAT.lampPole, lamps.length);
      const dummy = new THREE.Object3D();
      lamps.forEach((p, i) => {
        dummy.position.set(p.x, p.y / 2, p.z);
        dummy.scale.set(1, p.y, 1);
        dummy.rotation.set(0, 0, 0);
        dummy.updateMatrix();
        poleMesh.setMatrixAt(i, dummy.matrix);
        dummy.position.set(p.x, p.y + 0.15, p.z);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        globeMesh.setMatrixAt(i, dummy.matrix);
        dummy.position.set(p.x, p.y + 0.43, p.z);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        capMesh.setMatrixAt(i, dummy.matrix);
        // soft additive halo
        const glowMat = new THREE.SpriteMaterial({
          map: TEX.glow,
          transparent: true,
          opacity: 0,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
          toneMapped: false
        });
        const g = new THREE.Sprite(glowMat);
        g.position.set(p.x, p.y + 0.18, p.z);
        g.scale.set(3.8, 3.8, 1);
        scene.add(g);
        lampGlows.push(g);
      });
      poleMesh.castShadow = true;
      poleMesh.receiveShadow = true;
      globeMesh.castShadow = false;
      capMesh.castShadow = false;
      scene.add(poleMesh, globeMesh, capMesh);
    }

    function finalizeTreesAndPlants() {
      if (!trees.length) return;
      const trunkGeo = new THREE.CylinderGeometry(0.17, 0.25, 1, 7);
      const canopyGeo = new THREE.IcosahedronGeometry(1, 1);
      const trunkMesh = new THREE.InstancedMesh(trunkGeo, MAT.trunk, trees.length);
      const canopyMesh = new THREE.InstancedMesh(canopyGeo, MAT.foliage, canopies.length);
      const dummy = new THREE.Object3D();
      const greenPalette = [0x56803f, 0x638f49, 0x71994f, 0x7fa358, 0x5c8643, 0x4d783a, 0x6d9249];
      const goldPalette = [0xb7a14b, 0xc2aa52, 0xcbb45a, 0xaf9942];
      const c = new THREE.Color();
      trees.forEach((t, i) => {
        dummy.position.set(t.x, t.h / 2, t.z);
        dummy.scale.set(1, t.h, 1);
        dummy.rotation.set(0, 0, 0);
        dummy.updateMatrix();
        trunkMesh.setMatrixAt(i, dummy.matrix);
      });
      canopies.forEach((t, i) => {
        dummy.position.set(t.x, t.y, t.z);
        dummy.rotation.set(0, t.ry || 0, 0);
        dummy.scale.set(t.sx, t.sy, t.sz);
        dummy.updateMatrix();
        canopyMesh.setMatrixAt(i, dummy.matrix);
        let palette = greenPalette;
        if (t.color) { c.setHex(t.color); }
        else {
          palette = greenPalette;
          // A gentle autumn note through the campus
          if (rand() > 0.985) palette = goldPalette;
          c.setHex(palette[Math.floor(rand() * palette.length)]);
        }
        canopyMesh.setColorAt(i, c);
      });
      trunkMesh.instanceMatrix.needsUpdate = true;
      canopyMesh.instanceMatrix.needsUpdate = true;
      if (canopyMesh.instanceColor) canopyMesh.instanceColor.needsUpdate = true;
      trunkMesh.castShadow = false;
      trunkMesh.receiveShadow = true;
      canopyMesh.castShadow = true;
      canopyMesh.receiveShadow = true;
      canopyMesh.frustumCulled = false;
      scene.add(trunkMesh, canopyMesh);

      if (shrubs.length) {
        const sGeo = new THREE.IcosahedronGeometry(1, 1);
        const sm = new THREE.InstancedMesh(sGeo, MAT.shrub, shrubs.length);
        const sc = new THREE.Color();
        shrubs.forEach((s, i) => {
          dummy.position.set(s.x, s.y, s.z);
          dummy.rotation.set(0, rand() * TAU, 0);
          dummy.scale.set(s.s, s.s * 0.82, s.s);
          dummy.updateMatrix();
          sm.setMatrixAt(i, dummy.matrix);
          sc.setHex(s.color);
          sm.setColorAt(i, sc);
        });
        sm.instanceMatrix.needsUpdate = true;
        if (sm.instanceColor) sm.instanceColor.needsUpdate = true;
        sm.castShadow = true;
        sm.receiveShadow = true;
        scene.add(sm);
      }
      if (flowers.length) {
        const fGeo = new THREE.IcosahedronGeometry(1, 0);
        const fm = new THREE.InstancedMesh(fGeo, MAT.flower, flowers.length);
        const fc = new THREE.Color();
        flowers.forEach((f, i) => {
          dummy.position.set(f.x, f.y, f.z);
          dummy.rotation.set(0, rand() * TAU, 0);
          dummy.scale.set(f.s, f.s * 0.7, f.s);
          dummy.updateMatrix();
          fm.setMatrixAt(i, dummy.matrix);
          fc.setHex(f.color);
          fm.setColorAt(i, fc);
        });
        fm.instanceMatrix.needsUpdate = true;
        if (fm.instanceColor) fm.instanceColor.needsUpdate = true;
        fm.castShadow = false;
        fm.receiveShadow = false;
        scene.add(fm);
      }
    }

    function buildPlanting() {
      // Formal tree rows on the main plaza
      for (const x of [-47, 27]) {
        for (const z of [53, 65, 77, 89]) {
          addTree(x, z, { h: 3.8 + rand() * 0.5, r: 2.75 + rand() * 0.35, marker: true });
        }
      }
      // Trees in the green pockets
      for (let gx = -123; gx <= 123; gx += 7) {
        for (let gz = -101; gz <= 101; gz += 7) {
          const x = gx + (rand() - 0.5) * 4.7;
          const z = gz + (rand() - 0.5) * 4.7;
          if (rand() < 0.6 && treeSpotFree(x, z)) {
            addTree(x, z, {});
          }
        }
      }
      // Tree belt outside the walls
      for (let i = 0; i < 265; i++) {
        const side = i % 4;
        let x, z;
        if (side === 0) { x = -128 + rand() * 256; z = 114 + rand() * 92; }
        else if (side === 1) { x = -128 + rand() * 256; z = -124 - rand() * 120; }
        else if (side === 2) { x = -144 - rand() * 110; z = -110 + rand() * 220; }
        else { x = 138 + rand() * 110; z = -110 + rand() * 220; }
        if (!trees.some((t) => Math.hypot(t.x - x, t.z - z) < 7.4)) {
          addTree(x, z, { h: 3.8 + rand() * 1.8, r: 2.6 + rand() * 1.2 });
        }
      }
    }

    // -------------------------------------------------------------------------
    // Vehicles / small details
    // -------------------------------------------------------------------------
    function addCar(x, z, rot, color) {
      const g = new THREE.Group();
      const paint = new THREE.MeshStandardMaterial({ color, roughness: 0.38, metalness: 0.38 });
      const body = new THREE.Mesh(unitBox, paint);
      body.scale.set(1.82, 0.52, 4.15);
      body.position.set(0, 0.66, 0);
      body.castShadow = true;
      g.add(body);
      const hood = new THREE.Mesh(unitBox, paint);
      hood.scale.set(1.72, 0.2, 1.0);
      hood.position.set(0, 0.95, 1.4);
      hood.castShadow = true;
      g.add(hood);
      const cabin = new THREE.Mesh(unitBox, new THREE.MeshStandardMaterial({ color: 0x3a4d55, roughness: 0.22, metalness: 0.3 }));
      cabin.scale.set(1.58, 0.56, 2.0);
      cabin.position.set(0, 1.16, -0.2);
      cabin.castShadow = true;
      g.add(cabin);
      const roof = new THREE.Mesh(unitBox, paint);
      roof.scale.set(1.48, 0.14, 1.6);
      roof.position.set(0, 1.48, -0.2);
      roof.castShadow = true;
      g.add(roof);
      const tireGeo = new THREE.CylinderGeometry(0.31, 0.31, 0.2, 12);
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          const tire = new THREE.Mesh(tireGeo, MAT.tire);
          tire.rotation.z = PI / 2;
          tire.position.set(sx * 0.91, 0.36, sz * 1.28);
          tire.castShadow = true;
          g.add(tire);
        }
      }
      // headlights
      const lightMat = new THREE.MeshStandardMaterial({ color: 0xfff0c7, emissive: 0xffc46d, emissiveIntensity: 0.08, roughness: 0.3 });
      for (const sx of [-1, 1]) {
        const l = new THREE.Mesh(unitBox, lightMat);
        l.scale.set(0.28, 0.12, 0.05);
        l.position.set(sx * 0.62, 0.74, 2.09);
        g.add(l);
      }
      g.position.set(x, 0, z);
      g.rotation.y = rot;
      scene.add(g);
      addCollider(x, z, 1.9, 4.25, 1.6);
    }

    // -------------------------------------------------------------------------
    // v7 accurate masterplan: rebuilt from the supplied Baidu aerial, vector
    // map and school promo drone frames. Coordinates are schematic metres,
    // not a survey. The old v6 builders above are kept for history only and
    // are no longer called by the world assembly.
    // -------------------------------------------------------------------------
    function v7InsideCampus(x, z) {
      let inside = false;
      for (let i = 0, j = V7_BOUNDARY.length - 1; i < V7_BOUNDARY.length; j = i++) {
        const xi = V7_BOUNDARY[i][0], zi = V7_BOUNDARY[i][1];
        const xj = V7_BOUNDARY[j][0], zj = V7_BOUNDARY[j][1];
        if (((zi > z) !== (zj > z)) && (x < (xj - xi) * (z - zi) / (zj - zi) + xi)) inside = !inside;
      }
      return inside;
    }

    function buildV7Ground() {
      // Muted outer ground, then the traced school lawn polygon in green.
      const outerMat = new THREE.MeshStandardMaterial({ map: repeatTexture(TEX.grass, 90, 90), color: 0xb0b3a4, roughness: 1 });
      const outer = new THREE.Mesh(unitPlane, outerMat);
      outer.rotation.x = -PI / 2;
      outer.scale.set(1800, 1800, 1);
      outer.position.set(0, -0.06, 0);
      outer.receiveShadow = true;
      scene.add(outer);

      const lawnShape = new THREE.Shape();
      V7_BOUNDARY.forEach(([x, z], i) => {
        if (i === 0) lawnShape.moveTo(x, -z); else lawnShape.lineTo(x, -z);
      });
      lawnShape.closePath();
      const lawnMat = new THREE.MeshStandardMaterial({ map: repeatTexture(TEX.grass, 0.052, 0.052), color: 0xb7c8a2, roughness: 1, side: THREE.DoubleSide });
      const lawn = new THREE.Mesh(new THREE.ShapeGeometry(lawnShape), lawnMat);
      lawn.rotation.x = -PI / 2;
      lawn.position.y = 0.004;
      lawn.receiveShadow = true;
      scene.add(lawn);

      // Paved areas, public roads and plaza aprons.
      for (const z of PAVED) {
        let mat;
        if (z.type === 'parking') mat = new THREE.MeshStandardMaterial({ map: TEX.parking, roughness: 0.95 });
        else if (z.type === 'asphalt') mat = new THREE.MeshStandardMaterial({ map: repeatTexture(TEX.asphalt, z.w / 7, z.d / 7), roughness: 0.95 });
        else mat = new THREE.MeshStandardMaterial({ map: repeatTexture(TEX.paving, z.w / 6, z.d / 6), roughness: 0.95 });
        const m = new THREE.Mesh(unitPlane, mat);
        m.rotation.x = -PI / 2;
        m.scale.set(z.w, z.d, 1);
        m.position.set(z.x, z.y, z.z);
        m.receiveShadow = true;
        scene.add(m);
      }

      // North-west 400 m-style track.
      const fieldMat = new THREE.MeshStandardMaterial({ map: TEX.field, roughness: 0.96 });
      const field = new THREE.Mesh(unitPlane, fieldMat);
      field.rotation.x = -PI / 2;
      field.scale.set(TRACK.w, TRACK.d, 1);
      field.position.set(TRACK.x, 0.045, TRACK.z);
      field.receiveShadow = true;
      scene.add(field);
      addBox(TRACK.w + 1.2, 0.13, 0.32, MAT.cement, TRACK.x, 0.08, TRACK.z + TRACK.d / 2 + 0.08, false, true);
      addBox(TRACK.w + 1.2, 0.13, 0.32, MAT.cement, TRACK.x, 0.08, TRACK.z - TRACK.d / 2 - 0.08, false, true);
      addBox(0.32, 0.13, TRACK.d + 1.2, MAT.cement, TRACK.x + TRACK.w / 2 + 0.08, 0.08, TRACK.z, false, true);
      addBox(0.32, 0.13, TRACK.d + 1.2, MAT.cement, TRACK.x - TRACK.w / 2 - 0.08, 0.08, TRACK.z, false, true);

      // White road centre dashes on 清泽路, purely illustrative.
      for (let x = -112; x <= 122; x += 9) addBox(3.2, 0.015, 0.13, MAT.trim, x, 0.036, 190, false, false);
    }

    function buildV7Buildings() {
      const defs = [
        {
          name: '博雅书院', x: -30, z: -90, w: 130, d: 26, floors: 5, roof: 'flat', wall: '#a95b50',
          sign: { text: '博雅书院', w: 15, h: 1.45, y: 15.9 }, doorW: 3.4, windowW: 1.7, windowH: 1.85, noEquipment: true
        },
        {
          name: '学思楼', x: 52.8, z: 85.1, w: 71.7, d: 40.3, floors: 5, roofH: 3.4, wall: '#a9594e',
          sign: { text: '学思楼', w: 10.2, h: 1.52, y: 13.8 }, doorW: 4.0, doorH: 3.4
        },
        {
          name: '格致楼', x: 13.3, z: 41.4, w: 67.5, d: 20.8, floors: 4, roof: 'flat', wall: '#a75b50',
          sign: { text: '格致楼', w: 10.8, h: 1.3, y: 12.4 }, doorW: 3.0, noEquipment: true
        },
        {
          name: '至善楼', x: -54.1, z: 30.4, w: 52.5, d: 21.1, floors: 4, roof: 'flat', wall: '#a75a50',
          sign: { text: '至善楼', w: 8.6, h: 1.3, y: 12.4 }, doorW: 2.8, noEquipment: true
        },
        {
          name: '达德楼', x: -56, z: 59.8, w: 50.6, d: 19.2, floors: 4, roof: 'flat', wall: '#a95c51',
          sign: { text: '达德楼', w: 8.6, h: 1.3, y: 12.4 }, doorW: 2.8, noEquipment: true
        },
        {
          name: '思源楼', x: -56.5, z: 92.5, w: 52.2, d: 19.2, floors: 4, roof: 'flat', wall: '#a75b50',
          sign: { text: '思源楼', w: 8.6, h: 1.3, y: 12.4 }, doorW: 2.8, noEquipment: true
        },
        {
          name: '学生餐厅', x: 75.8, z: 45.8, w: 26.9, d: 18.6, floors: 3, floorH: 3.8, roof: 'flat', wall: '#b56b59',
          sign: { text: '学生餐厅', w: 7.4, h: 1.2, y: 9.8 }, doorW: 3.0, noEquipment: true
        },
        {
          name: '体育训练中心', x: 73, z: -142, w: 56, d: 40, floors: 2, floorH: 6.1, roof: 'flat', wall: '#ad6657',
          sign: { text: '体育训练中心', w: 13.5, h: 1.55, y: 9.6 }, doorW: 4.4, doorH: 4.2, windowW: 2.0, windowH: 2.4
        }
      ];
      for (const def of defs) createBuilding(def);

      // The real school opens on a landscaped axis with a raised central bay
      // behind the gate. A modest parapet echoes that massing without
      // pretending to reproduce ornament exactly.
      addBox(14, 0.26, 1.4, wallMat('#985047'), 52.8, 18.42, 105.56, true, true);
      addBox(14.4, 0.14, 1.75, MAT.trim, 52.8, 18.62, 105.56, false, true);
      for (const sx of [-1, 1]) {
        addBox(0.44, 2.4, 1.52, MAT.trim, 52.8 + sx * 6.65, 16.95, 105.58, false, true);
      }
    }

    function buildV7FieldExtras() {
      // Stand on the south edge of the track (the long low blue-roof element
      // under the oval in the supplied aerial).
      const x = -22.6, z0 = 10.7;
      for (let i = 0; i < 5; i++) {
        const z = z0 - i * 1.13;
        const h = 0.38 + i * 0.36;
        addBox(58, h, 1.12, MAT.cement, x, h / 2, z, true, true);
        addBox(57.4, 0.15, 0.82, MAT.seatBlue, x, h + 0.08, z + 0.16, true, true);
      }
      addBox(59.2, 0.30, 1.4, MAT.cement, x, 0.43, z0 + 0.7, true, true);
      addCollider(x, z0 - 2.2, 59.2, 6.8, 2.2);
      mapBuildings.push({ x, z: z0 - 2.0, w: 59.2, d: 7.5, color: '#8f9aa4' });
    }

    function buildV7Plaza() {
      // 怡情广场: the formal rectangular garden between 南大门 and 学思楼.
      addBox(7.4, 0.14, 33, MAT.soil, 53, 0.085, 139.5, false, true);
      addBox(8.0, 0.24, 0.3, MAT.hedge, 53, 0.20, 122.8, true, true);
      addBox(8.0, 0.24, 0.3, MAT.hedge, 53, 0.20, 156.2, true, true);
      addBox(0.3, 0.24, 33.2, MAT.hedge, 48.85, 0.20, 139.5, true, true);
      addBox(0.3, 0.24, 33.2, MAT.hedge, 57.15, 0.20, 139.5, true, true);
      for (let z = 125.5; z <= 154; z += 2.2) {
        for (const x of [50.6, 53, 55.4]) {
          if (x === 53 && z > 132 && z < 147) continue;
          shrubs.push({ x: x + (rand() - 0.5) * 0.45, y: 0.38 + rand() * 0.08, z: z + (rand() - 0.5) * 0.4, s: 0.27 + rand() * 0.17, color: rand() > 0.45 ? 0x5b8245 : 0x6a8c4d });
        }
      }
      for (let i = 0; i < 80; i++) {
        flowers.push({ x: 49.6 + rand() * 6.8, y: 0.28 + rand() * 0.1, z: 124 + rand() * 30.5, s: 0.075 + rand() * 0.045, color: [0xd75a4e, 0xf0c64b, 0xf0dfc2, 0xc8668a][i % 4] });
      }
      // Abstract rust-red garden sculpture; the promo cover shows a similar
      // silhouette, but this is an original geometric interpretation.
      const rust = new THREE.MeshStandardMaterial({ color: 0xa84c38, roughness: 0.48, metalness: 0.28 });
      addCylinder(0.55, 0.72, 0.44, MAT.stone, 53, 0.22, 139.3, 20, true);
      const arc1 = new THREE.Mesh(new THREE.TorusGeometry(1.22, 0.15, 10, 28, PI * 1.42), rust);
      arc1.position.set(52.55, 1.9, 139.3); arc1.rotation.z = -0.42; arc1.rotation.y = -0.26; arc1.castShadow = true; scene.add(arc1);
      const arc2 = new THREE.Mesh(new THREE.TorusGeometry(0.72, 0.11, 10, 24, PI * 1.28), rust);
      arc2.position.set(53.25, 1.55, 139.55); arc2.rotation.z = 0.95; arc2.rotation.y = 0.25; arc2.castShadow = true; scene.add(arc2);
      addCylinder(0.045, 0.06, 1.85, rust, 53.0, 1.36, 139.35, 10, true);

      // The school-name stone sits at the entrance gates as in the promo.
      const gx = V7_GATE_X, gz = 170.8;
      addBox(15.4, 0.28, 1.9, MAT.plinth, gx, 0.14, gz, true, true);
      addBox(14.8, 1.9, 0.82, MAT.stone, gx, 1.21, gz, true, true);
      addBox(15.05, 0.18, 1.03, MAT.stone, gx, 2.25, gz, true, true);
      addSignPlane(TEX.stoneSign, 14.4, 14.4 * 300 / (300 * 22 / 2.35), gx, 1.42, gz + 0.425, 0);
      addCollider(gx, gz, 15, 0.95, 2.5);

      // Two small gate lodges outside the opening, matching the reference.
      const lodgeWall = wallMat('#a76255');
      for (const [x, z, w, d] of [[26.5, 172.8, 8.4, 5.4], [74.5, 178.1, 8.0, 5.2]]) {
        addBox(w, 3.4, d, lodgeWall, x, 1.7, z, true, true);
        addBox(w + 0.5, 0.22, d + 0.5, MAT.trim, x, 3.48, z, true, true);
        addBox(w + 0.18, 0.48, d + 0.18, MAT.roofDark, x, 3.83, z, true, false);
        addBox(w - 1.4, 1.15, 0.06, MAT.window[0], x, 1.95, z + d / 2 + 0.04, false, false);
        addCollider(x, z, w, d, 4.0);
        mapBuildings.push({ x, z, w, d, color: '#a76255' });
      }
    }

    function buildV7Fence() {
      const baseMat = new THREE.MeshStandardMaterial({ map: TEX.fence, transparent: true, alphaTest: 0.35, side: THREE.DoubleSide, roughness: 0.8, metalness: 0.2 });
      function seg(x1, z1, x2, z2) {
        const dx = x2 - x1, dz = z2 - z1, len = Math.hypot(dx, dz);
        const mx = (x1 + x2) / 2, mz = (z1 + z2) / 2;
        const ry = Math.atan2(-dz, dx);
        const wseg = addBox(len, 0.82, 0.34, wallMat('#a86d5c'), mx, 0.41, mz, true, true);
        wseg.rotation.y = ry;
        const tex = TEX.fence.clone(); tex.wrapS = THREE.RepeatWrapping; tex.repeat.set(len / 3.3, 1); tex.needsUpdate = true;
        const mat = baseMat.clone(); mat.map = tex; mat.needsUpdate = true;
        const f = new THREE.Mesh(unitPlane, mat);
        f.scale.set(len, 1.55, 1); f.position.set(mx, 1.66, mz); f.rotation.y = ry; f.receiveShadow = true; scene.add(f);
        for (let i = 0; i <= Math.round(len / 13); i++) {
          const t = i / Math.max(1, Math.round(len / 13));
          const post = addBox(0.44, 2.3, 0.44, MAT.cement, lerp(x1, x2, t), 1.15, lerp(z1, z2, t), true, true);
          post.rotation.y = ry;
        }
        // Circular collision samples give the irregular outline a real barrier.
        const count = Math.ceil(len / 1.22);
        for (let k = 0; k <= count; k++) {
          const t = k / count;
          addCircleCollider(lerp(x1, x2, t), lerp(z1, z2, t), 0.38, 2.25);
        }
      }
      for (let i = 0; i < V7_BOUNDARY.length; i++) {
        const a = V7_BOUNDARY[i], b = V7_BOUNDARY[(i + 1) % V7_BOUNDARY.length];
        const mx = (a[0] + b[0]) / 2, mz = (a[1] + b[1]) / 2;
        if (Math.hypot(mx - V7_GATE_X, mz - V7_GATE_Z) < 19.5) continue; // south-gate opening
        seg(a[0], a[1], b[0], b[1]);
      }
    }

    function buildV7Context() {
      const matA = new THREE.MeshStandardMaterial({ color: 0xdcdad4, roughness: 0.94 });
      const matB = new THREE.MeshStandardMaterial({ color: 0xe9e6df, roughness: 0.94 });
      const roofMat = new THREE.MeshStandardMaterial({ color: 0xcfccc5, roughness: 0.96 });
      for (const b of CONTEXT_BUILDINGS) {
        const m = addBox(b.w, b.h, b.d, (Math.round(b.x + b.z) % 2) ? matA : matB, b.x, b.h / 2, b.z, true, true);
        m.name = 'context-white-model';
        addBox(b.w + 0.45, 0.2, b.d + 0.45, roofMat, b.x, b.h + 0.1, b.z, false, true);
        addCollider(b.x, b.z, b.w, b.d, b.h + 0.2);
        mapBuildings.push({ x: b.x, z: b.z, w: b.w, d: b.d, color: '#d9d5cc', context: true });
      }
    }

    function v7TreeFree(x, z, pad = 0) {
      if (!v7InsideCampus(x, z)) return false;
      for (const c of colliders) {
        if (x > c.x0 - (2.8 + pad) && x < c.x1 + (2.8 + pad) && z > c.z0 - (2.8 + pad) && z < c.z1 + (2.8 + pad)) return false;
      }
      for (const p of PAVED) {
        if (x > p.x - p.w / 2 - 1.15 && x < p.x + p.w / 2 + 1.15 && z > p.z - p.d / 2 - 1.15 && z < p.z + p.d / 2 + 1.15) return false;
      }
      const tx = (x - TRACK.x) / (TRACK.rx + 2.2), tz = (z - TRACK.z) / (TRACK.ry + 2.2);
      if (tx * tx + tz * tz < 1) return false;
      for (const p of POIS) {
        if (Math.hypot(x - p.view.x, z - p.view.z) < 9.5) return false;
      }
      for (const c of circleColliders) {
        if (c.r > 0.8 && Math.hypot(x - c.x, z - c.z) < c.r + 2.2) return false;
      }
      for (const t of trees) if (Math.hypot(x - t.x, z - t.z) < 4.6) return false;
      return true;
    }

    function buildV7Planting() {
      // The tree-lined gate axis and plaza seen in the Bilibili cover.
      for (const z of [119, 131, 143, 155, 167]) {
        for (const x of [41.1, 64.9]) {
          if (v7TreeFree(x, z)) addTree(x, z, { h: 6.3 + rand() * 1.3, r: 3.45 + rand() * 0.45, marker: true });
        }
      }
      // Pavilion-like rows beside the main teaching building and the west strip.
      for (const x of [-76, -31, 82]) {
        for (const z of [110.5, 122, 133.5]) if (v7TreeFree(x, z)) addTree(x, z, { h: 4.2 + rand() * 0.5, r: 2.8 + rand() * 0.25 });
      }
      for (const z of [26, 41, 56, 71, 86, 101]) {
        for (const x of [-84.5, -26.5]) if (v7TreeFree(x, z)) addTree(x, z, { h: 3.9 + rand() * 0.6, r: 2.65 + rand() * 0.35 });
      }
      // Softened east plaza edge, kept clear of the culture walls and views.
      for (const z of [-63, -46, -29, -12]) {
        for (const x of [61.2, 91.0]) if (v7TreeFree(x, z)) addTree(x, z, { h: 3.6 + rand() * 0.7, r: 2.4 + rand() * 0.4 });
      }
      // Informal green pockets inside the real boundary, deterministic seed.
      for (let gx = -88; gx <= 96; gx += 13) {
        for (let gz = -96; gz <= 158; gz += 13) {
          const x = gx + (rand() - 0.5) * 7;
          const z = gz + (rand() - 0.5) * 7;
          if (rand() < 0.50 && v7TreeFree(x, z)) addTree(x, z, {});
        }
      }
      // Taller poplars along the outside avenue keep the campus framed.
      for (const z of [116, 132, 148, 164, 180]) {
        for (const x of [26.5, 24.5]) if (!trees.some(t => Math.hypot(t.x - x, t.z - z) < 3.2)) addTree(x, z, { h: 5.6 + rand() * 1.0, r: 2.2 + rand() * 0.4 });
      }
      for (const x of [33, 52, 72, 92, 112]) {
        if (!colliders.some(c => x > c.x0 - 2.5 && x < c.x1 + 2.5 && 199 > c.z0 - 2.5 && 199 < c.z1 + 2.5)) addTree(x, 199.2, { h: 4 + rand(), r: 2.3 + rand() * 0.4 });
      }
    }

    // -------------------------------------------------------------------------
    // Sky, lights, avatar
    // -------------------------------------------------------------------------
    let skyMesh, sunLight, hemiLight, fillLight, ambientLight;
    function buildSkyAndLights() {
      const skyMat = new THREE.MeshBasicMaterial({
        map: TEX.skyDay,
        side: THREE.BackSide,
        depthWrite: false,
        fog: false,
        toneMapped: false
      });
      skyMesh = new THREE.Mesh(new THREE.SphereGeometry(860, 36, 20), skyMat);
      skyMesh.frustumCulled = false;
      scene.add(skyMesh);

      hemiLight = new THREE.HemisphereLight(0xdfeeff, 0x7b8562, 1.15);
      scene.add(hemiLight);

      sunLight = new THREE.DirectionalLight(0xfff1d5, 2.85);
      sunLight.position.set(-120, 170, 115);
      sunLight.target.position.set(-5, 0, 0);
      sunLight.castShadow = true;
      sunLight.shadow.mapSize.set(COARSE ? 1024 : 2048, COARSE ? 1024 : 2048);
      sunLight.shadow.camera.left = -210;
      sunLight.shadow.camera.right = 210;
      sunLight.shadow.camera.top = 210;
      sunLight.shadow.camera.bottom = -210;
      sunLight.shadow.camera.near = 10;
      sunLight.shadow.camera.far = 500;
      sunLight.shadow.bias = -0.0004;
      sunLight.shadow.normalBias = 0.055;
      scene.add(sunLight, sunLight.target);

      fillLight = new THREE.DirectionalLight(0xa9c7f0, 0.45);
      fillLight.position.set(140, 80, -140);
      scene.add(fillLight);

      ambientLight = new THREE.AmbientLight(0xffffff, 0.16);
      scene.add(ambientLight);

      // Sun sprite
      const sunMat = new THREE.SpriteMaterial({
        map: TEX.sun, transparent: true, opacity: 0.0, depthWrite: false, depthTest: true, fog: false, toneMapped: false
      });
      const sunSprite = new THREE.Sprite(sunMat);
      sunSprite.position.set(-430, 150, 40);
      sunSprite.scale.set(45, 45, 1);
      scene.add(sunSprite);
      animated.sun = sunSprite;

      // Stars
      const starGeo = new THREE.BufferGeometry();
      const starPos = [];
      const sr = rngFactory(808);
      for (let i = 0; i < 420; i++) {
        const theta = sr() * TAU;
        const u = sr();
        const y = 70 + u * 520;
        const rad = Math.sqrt(Math.max(0, 760 * 760 - y * y));
        starPos.push(Math.cos(theta) * rad, y, Math.sin(theta) * rad);
      }
      starGeo.setAttribute('position', new THREE.Float32BufferAttribute(starPos, 3));
      const starMat = new THREE.PointsMaterial({ color: 0xfff3d7, size: 2.4, sizeAttenuation: true, transparent: true, opacity: 0, depthWrite: false, fog: false, toneMapped: false });
      const stars = new THREE.Points(starGeo, starMat);
      scene.add(stars);
      animated.stars = stars;

      // Clouds
      const cloudPos = [
        [-330, 205, -290], [-40, 250, -390], [260, 190, -250], [430, 235, 80],
        [-430, 220, 150], [40, 270, 360], [350, 245, 330], [-190, 150, 380],
        [-560, 195, -80], [570, 210, -100]
      ];
      for (const [x, y, z] of cloudPos) {
        const m = new THREE.SpriteMaterial({ map: TEX.cloud, transparent: true, opacity: 0.62, depthWrite: false, fog: false, toneMapped: false });
        const s = new THREE.Sprite(m);
        s.position.set(x, y, z);
        s.scale.set(92, 46, 1);
        scene.add(s);
        cloudSprites.push({ sprite: s, baseX: x, speed: 0.28 + rand() * 0.32 });
      }
    }

    function buildAvatar() {
      const g = new THREE.Group();
      const skin = new THREE.MeshStandardMaterial({ color: 0xd4a17c, roughness: 0.82 });
      const shirt = new THREE.MeshStandardMaterial({ color: 0xeeece1, roughness: 0.88 });
      const blue = new THREE.MeshStandardMaterial({ color: 0x315c81, roughness: 0.84 });
      const navy = new THREE.MeshStandardMaterial({ color: 0x1e3048, roughness: 0.86 });
      const shoeMat = new THREE.MeshStandardMaterial({ color: 0xf4f1e7, roughness: 0.72 });
      const hairMat = new THREE.MeshStandardMaterial({ color: 0x20211f, roughness: 0.92 });
      const bagMat = new THREE.MeshStandardMaterial({ color: 0x2e557a, roughness: 0.8 });
      const bagDark = new THREE.MeshStandardMaterial({ color: 0x203d59, roughness: 0.84 });

      const body = new THREE.Group();
      g.add(body);

      // legs
      const legGeo = new THREE.CapsuleGeometry(0.135, 0.52, 4, 9);
      for (const sx of [-1, 1]) {
        const leg = new THREE.Group();
        leg.position.set(sx * 0.145, 0.85, 0);
        const mesh = new THREE.Mesh(legGeo, navy);
        mesh.position.set(0, -0.4, 0);
        mesh.castShadow = true;
        leg.add(mesh);
        const shoe = new THREE.Mesh(unitBox, shoeMat);
        shoe.scale.set(0.23, 0.13, 0.35);
        shoe.position.set(0, -0.8, 0.06);
        shoe.castShadow = true;
        leg.add(shoe);
        const sole = new THREE.Mesh(unitBox, new THREE.MeshStandardMaterial({ color: 0x2a3d5c, roughness: 0.8 }));
        sole.scale.set(0.235, 0.045, 0.36);
        sole.position.set(0, -0.86, 0.06);
        leg.add(sole);
        g.add(leg);
        if (sx < 0) avatar.legL = leg; else avatar.legR = leg;
      }

      // torso
      const torso = new THREE.Mesh(unitBox, shirt);
      torso.scale.set(0.52, 0.57, 0.29);
      torso.position.set(0, 1.15, 0);
      torso.castShadow = true;
      body.add(torso);
      const hem = new THREE.Mesh(unitBox, blue);
      hem.scale.set(0.535, 0.1, 0.3);
      hem.position.set(0, 0.9, 0);
      hem.castShadow = true;
      body.add(hem);
      const collar = new THREE.Mesh(unitBox, blue);
      collar.scale.set(0.3, 0.065, 0.31);
      collar.position.set(0, 1.43, 0);
      collar.castShadow = true;
      body.add(collar);
      const stripe = new THREE.Mesh(unitBox, blue);
      stripe.scale.set(0.075, 0.45, 0.012);
      stripe.position.set(0, 1.16, 0.151);
      body.add(stripe);

      // arms
      const armGeo = new THREE.CapsuleGeometry(0.095, 0.48, 4, 9);
      for (const sx of [-1, 1]) {
        const arm = new THREE.Group();
        arm.position.set(sx * 0.33, 1.37, 0);
        arm.rotation.z = sx * -0.06;
        const mesh = new THREE.Mesh(armGeo, blue);
        mesh.position.set(0, -0.28, 0);
        mesh.castShadow = true;
        arm.add(mesh);
        const cuff = new THREE.Mesh(unitBox, shirt);
        cuff.scale.set(0.215, 0.11, 0.215);
        cuff.position.set(0, -0.53, 0);
        arm.add(cuff);
        const hand = new THREE.Mesh(new THREE.SphereGeometry(0.085, 10, 8), skin);
        hand.position.set(0, -0.62, 0);
        hand.castShadow = true;
        arm.add(hand);
        g.add(arm);
        if (sx < 0) avatar.armL = arm; else avatar.armR = arm;
      }

      // neck, head
      const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.085, 0.15, 10), skin);
      neck.position.set(0, 1.47, 0);
      body.add(neck);
      const head = new THREE.Mesh(new THREE.SphereGeometry(0.235, 18, 14), skin);
      head.position.set(0, 1.69, 0);
      head.castShadow = true;
      body.add(head);
      const hair = new THREE.Mesh(new THREE.SphereGeometry(0.252, 18, 14, 0, TAU, 0, PI * 0.56), hairMat);
      hair.position.set(0, 1.69, -0.006);
      hair.castShadow = true;
      body.add(hair);
      // fringe
      const fringe = new THREE.Mesh(unitBox, hairMat);
      fringe.scale.set(0.38, 0.09, 0.13);
      fringe.position.set(0, 1.86, 0.15);
      fringe.castShadow = true;
      body.add(fringe);
      // eyes
      const eyeGeo = new THREE.SphereGeometry(0.024, 8, 6);
      for (const sx of [-1, 1]) {
        const eye = new THREE.Mesh(eyeGeo, new THREE.MeshStandardMaterial({ color: 0x22221e, roughness: 0.4 }));
        eye.position.set(sx * 0.078, 1.69, 0.225);
        body.add(eye);
      }
      // ears
      for (const sx of [-1, 1]) {
        const ear = new THREE.Mesh(new THREE.SphereGeometry(0.055, 8, 6), skin);
        ear.position.set(sx * 0.23, 1.67, 0);
        body.add(ear);
      }

      // backpack
      const bag = new THREE.Mesh(unitBox, bagMat);
      bag.scale.set(0.43, 0.49, 0.19);
      bag.position.set(0, 1.18, -0.245);
      bag.castShadow = true;
      body.add(bag);
      const bagTop = new THREE.Mesh(unitBox, bagDark);
      bagTop.scale.set(0.44, 0.12, 0.2);
      bagTop.position.set(0, 1.39, -0.245);
      body.add(bagTop);
      const pocket = new THREE.Mesh(unitBox, bagDark);
      pocket.scale.set(0.27, 0.19, 0.06);
      pocket.position.set(0, 1.08, -0.36);
      pocket.castShadow = true;
      body.add(pocket);
      const tag = new THREE.Mesh(unitBox, new THREE.MeshStandardMaterial({ color: 0xd5a14c, roughness: 0.7 }));
      tag.scale.set(0.1, 0.06, 0.012);
      tag.position.set(0.0, 1.16, -0.394);
      body.add(tag);
      for (const sx of [-1, 1]) {
        const strap = new THREE.Mesh(unitBox, bagDark);
        strap.scale.set(0.045, 0.5, 0.04);
        strap.position.set(sx * 0.17, 1.22, 0.155);
        body.add(strap);
      }
      // school badge on the backpack (faces the camera)
      const badge = new THREE.Mesh(unitPlane, MAT.sign.clone());
      badge.material.map = TEX.badge;
      badge.material.needsUpdate = true;
      badge.position.set(0, 1.28, -0.346);
      badge.rotation.y = PI;
      badge.scale.set(0.17, 0.17, 1);
      body.add(badge);

      // Small jetpack flames, shown only while flying
      const flameMat = new THREE.MeshBasicMaterial({
        color: 0xff7a1a,
        transparent: true,
        opacity: 0.9,
        depthWrite: false,
        side: THREE.DoubleSide
      });
      for (const sx of [-1, 1]) {
        const flame = new THREE.Mesh(new THREE.ConeGeometry(0.075, 0.38, 8, 1, true), flameMat.clone());
        flame.rotation.x = PI;
        flame.position.set(sx * 0.115, 0.8, -0.35);
        flame.visible = false;
        body.add(flame);
        avatar.flames.push(flame);
      }

      // subtle rim silhouette
      g.scale.setScalar(0.94);
      g.position.set(START.x, 0, START.z);
      g.rotation.y = PI;
      scene.add(g);
      avatar.group = g;
      avatar.body = body;
      avatar.group.visible = false;
      avatar.anim = 0;
    }

    // -------------------------------------------------------------------------
    // Campus culture: schematic walls, bronze-style figure and live countdown
    // All lettering is baked locally into opaque canvas textures. The only
    // frequently repainted surface is the transparent digits layer of the
    // countdown board; the wording above and below it stays static.
    // -------------------------------------------------------------------------
    function buildCampusCulture() {
      if (culture.initialized) return;
      const KAI = '"STKaiti","KaiTi","FangSong","STSong","SimSun",serif';
      const SANS = '"Microsoft YaHei","PingFang SC","Noto Sans SC","SimHei",sans-serif';

      const redLacquer = new THREE.MeshStandardMaterial({ color: 0x763a2e, roughness: 0.74, metalness: 0.04 });
      const greenLacquer = new THREE.MeshStandardMaterial({ color: 0x234c42, roughness: 0.73, metalness: 0.05 });
      const walnut = new THREE.MeshStandardMaterial({ color: 0x583a2c, roughness: 0.65, metalness: 0.06 });
      const warmGold = new THREE.MeshStandardMaterial({ color: 0xbc9556, roughness: 0.48, metalness: 0.3 });
      const roofSlate = new THREE.MeshStandardMaterial({ color: 0x263f3b, roughness: 0.68, metalness: 0.12 });
      const frameDepth = 0.46;

      function ornamentCorner(ctx, x, y, sx, sy, color) {
        ctx.save();
        ctx.translate(x, y);
        ctx.scale(sx, sy);
        ctx.strokeStyle = color;
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.moveTo(0, 54); ctx.lineTo(0, 0); ctx.lineTo(54, 0);
        ctx.moveTo(12, 36); ctx.lineTo(12, 12); ctx.lineTo(36, 12);
        ctx.stroke();
        ctx.restore();
      }

      function border(ctx, w, h, color, innerColor) {
        ctx.strokeStyle = color;
        ctx.lineWidth = 10;
        ctx.strokeRect(30, 30, w - 60, h - 60);
        ctx.strokeStyle = innerColor;
        ctx.lineWidth = 3;
        ctx.strokeRect(52, 52, w - 104, h - 104);
        ornamentCorner(ctx, 76, 76, 1, 1, innerColor);
        ornamentCorner(ctx, w - 76, 76, -1, 1, innerColor);
        ornamentCorner(ctx, 76, h - 76, 1, -1, innerColor);
        ornamentCorner(ctx, w - 76, h - 76, -1, -1, innerColor);
      }

      const valuesTex = makeTexture(2400, 960, (ctx, w, h) => {
        const g = ctx.createLinearGradient(0, 0, 0, h);
        g.addColorStop(0, '#fbf3df');
        g.addColorStop(0.52, '#f7ecd1');
        g.addColorStop(1, '#ecdab7');
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, w, h);
        // Quiet paper-like fibres, well below the contrast of the lettering.
        const grain = rngFactory(1206);
        for (let i = 0; i < 1100; i++) {
          ctx.fillStyle = i % 3 ? 'rgba(103,75,44,.035)' : 'rgba(255,255,255,.08)';
          ctx.fillRect(grain() * w, grain() * h, 2 + grain() * 3, 1 + grain() * 2);
        }
        border(ctx, w, h, '#9c773f', 'rgba(156,119,63,.55)');
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.font = `700 190px ${KAI}`;
        if ('letterSpacing' in ctx) ctx.letterSpacing = '6px';
        ctx.fillStyle = '#72271d';
        ['富强　民主　文明　和谐', '自由　平等　公正　法治', '爱国　敬业　诚信　友善']
          .forEach((line, i) => ctx.fillText(line, w / 2, 248 + i * 235));
        if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';
      });

      const literacyTex = makeTexture(2400, 960, (ctx, w, h) => {
        const g = ctx.createLinearGradient(0, 0, w, h);
        g.addColorStop(0, '#163f36');
        g.addColorStop(0.55, '#0d342d');
        g.addColorStop(1, '#173b35');
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, w, h);
        const grain = rngFactory(1310);
        for (let i = 0; i < 850; i++) {
          ctx.fillStyle = i % 2 ? 'rgba(225,185,105,.035)' : 'rgba(255,255,255,.022)';
          ctx.fillRect(grain() * w, grain() * h, 2 + grain() * 4, 1 + grain() * 2);
        }
        border(ctx, w, h, '#b28b50', 'rgba(221,183,111,.55)');
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.font = `700 188px ${KAI}`;
        if ('letterSpacing' in ctx) ctx.letterSpacing = '7px';
        ctx.fillStyle = '#f8e8bd';
        ['人文底蕴　科学精神', '学会学习　健康生活', '责任担当　实践创新']
          .forEach((line, i) => ctx.fillText(line, w / 2, 248 + i * 235));
        if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';
      });

      const poetryTex = makeTexture(2800, 2000, (ctx, w, h) => {
        const g = ctx.createLinearGradient(0, 0, 0, h);
        g.addColorStop(0, '#fbf2db');
        g.addColorStop(0.5, '#f5e9cf');
        g.addColorStop(1, '#ead8b7');
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, w, h);
        const grain = rngFactory(1404);
        for (let i = 0; i < 1700; i++) {
          ctx.fillStyle = i % 3 ? 'rgba(95,68,39,.028)' : 'rgba(255,255,255,.085)';
          ctx.fillRect(grain() * w, grain() * h, 2 + grain() * 4, 1 + grain() * 2);
        }
        ctx.strokeStyle = '#315447';
        ctx.lineWidth = 18;
        ctx.strokeRect(26, 26, w - 52, h - 52);
        ctx.strokeStyle = 'rgba(174,133,70,.8)';
        ctx.lineWidth = 4;
        ctx.strokeRect(58, 58, w - 116, h - 116);
        ornamentCorner(ctx, 88, 88, 1, 1, 'rgba(144,105,55,.8)');
        ornamentCorner(ctx, w - 88, 88, -1, 1, 'rgba(144,105,55,.8)');
        ornamentCorner(ctx, 88, h - 88, 1, -1, 'rgba(144,105,55,.8)');
        ornamentCorner(ctx, w - 88, h - 88, -1, -1, 'rgba(144,105,55,.8)');
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = '#6b271e';
        ctx.font = `700 152px ${KAI}`;
        ctx.fillText('《玉楼春·春景》', 1240, 146);
        ctx.fillStyle = '#713526';
        ctx.font = `700 102px ${KAI}`;
        ctx.fillText('宋祁', 2350, 152);
        ctx.strokeStyle = 'rgba(118,79,43,.56)';
        ctx.lineWidth = 4;
        ctx.beginPath(); ctx.moveTo(200, 260); ctx.lineTo(w - 200, 260); ctx.stroke();
        ctx.fillStyle = '#173a32';
        ctx.font = `600 186px ${KAI}`;
        if ('letterSpacing' in ctx) ctx.letterSpacing = '4px';
        const poemLines = [
          '东城渐觉风光好，', '縠皱波纹迎客棹。',
          '绿杨烟外晓寒轻，', '红杏枝头春意闹。',
          '浮生长恨欢娱少，', '肯爱千金轻一笑。',
          '为君持酒劝斜阳，', '且向花间留晚照。'
        ];
        poemLines.forEach((line, i) => ctx.fillText(line, w / 2, 386 + i * 194));
        if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';
      });

      const confuciusTex = makeTexture(1280, 860, (ctx, w, h) => {
        const g = ctx.createLinearGradient(0, 0, 0, h);
        g.addColorStop(0, '#eadcbf');
        g.addColorStop(0.55, '#ddcca9');
        g.addColorStop(1, '#cdb994');
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, w, h);
        const stone = rngFactory(551479);
        for (let i = 0; i < 750; i++) {
          ctx.fillStyle = i % 2 ? 'rgba(73,57,37,.04)' : 'rgba(255,247,220,.07)';
          ctx.fillRect(stone() * w, stone() * h, 2 + stone() * 5, 1 + stone() * 2);
        }
        ctx.strokeStyle = '#223c35';
        ctx.lineWidth = 22;
        ctx.strokeRect(20, 20, w - 40, h - 40);
        ctx.strokeStyle = '#ad874b';
        ctx.lineWidth = 4;
        ctx.strokeRect(47, 47, w - 94, h - 94);
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = '#2b211a';
        ctx.font = `700 332px ${KAI}`;
        ctx.fillText('孔子', w / 2, 332);
        ctx.strokeStyle = 'rgba(77,59,35,.62)';
        ctx.lineWidth = 4;
        ctx.beginPath(); ctx.moveTo(w / 2 - 310, 518); ctx.lineTo(w / 2 + 310, 518); ctx.stroke();
        ctx.font = `700 108px ${SANS}`;
        let dateSize = 108;
        const dateText = '公元前551-479年';
        let measured = ctx.measureText(dateText).width;
        if (measured > w * 0.86) {
          dateSize = Math.floor(dateSize * (w * 0.86) / measured);
          ctx.font = `700 ${dateSize}px ${SANS}`;
        }
        ctx.fillStyle = '#2c241d';
        ctx.fillText(dateText, w / 2, 654);
      });

      const boyaMottoTex = makeTexture(1600, 820, (ctx, w, h) => {
        const g = ctx.createLinearGradient(0, 0, w, h);
        g.addColorStop(0, '#173f36');
        g.addColorStop(0.55, '#0c2e28');
        g.addColorStop(1, '#12362f');
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, w, h);
        border(ctx, w, h, '#bc995c', 'rgba(222,189,119,.58)');
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = '#f7e3b2';
        ctx.font = `700 216px ${KAI}`;
        if ('letterSpacing' in ctx) ctx.letterSpacing = '10px';
        ctx.fillText('博雅正之品格', w / 2, 282);
        ctx.fillText('慎思明之精神', w / 2, 572);
        if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';
        ctx.strokeStyle = 'rgba(203,165,94,.65)';
        ctx.lineWidth = 3;
        ctx.beginPath(); ctx.moveTo(250, 432); ctx.lineTo(w - 250, 432); ctx.stroke();
        ctx.beginPath(); ctx.arc(w / 2, 432, 12, 0, TAU); ctx.stroke();
      });

      const gezhiMottoTex = makeTexture(1600, 900, (ctx, w, h) => {
        const g = ctx.createLinearGradient(0, 0, w, h);
        g.addColorStop(0, '#32251f');
        g.addColorStop(0.5, '#1d2522');
        g.addColorStop(1, '#26362f');
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, w, h);
        border(ctx, w, h, '#b99559', 'rgba(225,190,121,.55)');
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = '#f7e3b5';
        ctx.font = `700 238px ${KAI}`;
        if ('letterSpacing' in ctx) ctx.letterSpacing = '16px';
        ctx.fillText('诚业厚', w / 2, 174);
        ctx.font = `700 184px ${KAI}`;
        if ('letterSpacing' in ctx) ctx.letterSpacing = '8px';
        ctx.fillText('与格致相遇', w / 2, 425);
        ctx.font = `700 172px ${KAI}`;
        if ('letterSpacing' in ctx) ctx.letterSpacing = '4px';
        ctx.fillText('智能多元 同理心', w / 2, 685);
        if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';
        ctx.strokeStyle = 'rgba(203,165,94,.5)';
        ctx.lineWidth = 3;
        [290, 548].forEach((y) => {
          ctx.beginPath(); ctx.moveTo(240, y); ctx.lineTo(w - 240, y); ctx.stroke();
        });
      });

      const bannerTex = makeTexture(2800, 420, (ctx, w, h) => {
        const g = ctx.createLinearGradient(0, 0, 0, h);
        g.addColorStop(0, '#a82c22');
        g.addColorStop(0.5, '#8f201a');
        g.addColorStop(1, '#741913');
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, w, h);
        const sheen = ctx.createLinearGradient(0, 0, w, 0);
        sheen.addColorStop(0, 'rgba(255,206,150,.06)');
        sheen.addColorStop(0.5, 'rgba(255,235,190,.13)');
        sheen.addColorStop(1, 'rgba(40,5,2,.16)');
        ctx.fillStyle = sheen;
        ctx.fillRect(0, 0, w, h);
        ctx.strokeStyle = 'rgba(246,213,147,.72)';
        ctx.lineWidth = 5;
        ctx.strokeRect(24, 24, w - 48, h - 48);
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.font = `700 226px ${KAI}`;
        if ('letterSpacing' in ctx) ctx.letterSpacing = '10px';
        ctx.fillStyle = '#ffe8b5';
        ctx.fillText('不忘初心 牢记使命', w / 2, h * 0.52);
        if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';
      });

      function addWall(config) {
        const { id, x, z, w, tex, bodyMat, ry = 0, label } = config;
        const aspect = tex.image.width / tex.image.height;
        const panelW = w - 0.7;
        const panelH = panelW / aspect;
        const baseH = 0.38;
        const bodyH = panelH + 0.34;
        const top = baseH + bodyH;
        const mesh = [];
        const at = (sx, sy, sz, mat, y, d) => {
          const m = addBox(sx, sy, sz, mat, x, y, z, true, true);
          m.rotation.y = ry;
          mesh.push(m);
          return m;
        };
        at(w + 1.0, 0.22, 1.30, new THREE.MeshStandardMaterial({ color: 0xa99a83, roughness: 0.9 }), 0.11);
        at(w + 0.5, 0.16, 0.94, new THREE.MeshStandardMaterial({ color: 0xd2c1a5, roughness: 0.86 }), 0.30);
        at(w, bodyH, frameDepth, bodyMat, baseH + bodyH / 2);
        at(w + 0.10, 0.10, frameDepth + 0.10, warmGold, top - 0.03);
        at(w + 0.62, 0.20, 0.88, roofSlate, top + 0.10);
        at(w + 1.02, 0.16, 1.08, roofSlate, top + 0.28);
        at(w + 0.30, 0.13, 0.56, new THREE.MeshStandardMaterial({ color: 0x1e322e, roughness: 0.64 }), top + 0.425);
        const front = frameDepth / 2 + 0.013;
        const fx = x + Math.sin(ry) * front;
        const fz = z + Math.cos(ry) * front;
        const faceMat = new THREE.MeshBasicMaterial({ map: tex, toneMapped: false, side: THREE.FrontSide });
        const plane = new THREE.Mesh(unitPlane, faceMat);
        plane.position.set(fx, baseH + bodyH / 2, fz);
        plane.rotation.y = ry;
        plane.scale.set(panelW, panelH, 1);
        plane.name = 'culture-' + id + '-lettering';
        plane.renderOrder = 2;
        scene.add(plane);
        // The plane's local width runs along local x; after a y rotation it
        // mostly runs along world z when the wall faces north/south.
        if (Math.abs(Math.sin(ry)) > 0.5) addCollider(x, z, 1.0, w + 1.0, top + 0.49);
        else addCollider(x, z, w + 1.0, 1.0, top + 0.49);
        culture.textures[id] = tex;
        culture.facilities[id] = {
          kind: 'wall', label: label || id, x, z, width: w, height: top + 0.49, depth: 1.3,
          ry, yaw: ry, meshes: mesh.map((m) => m.id).filter(Boolean), meshRefs: mesh, plane, material: faceMat,
          bounds: { minX: x - (Math.abs(Math.sin(ry)) > 0.5 ? 0.65 : (w + 1.0) / 2), maxX: x + (Math.abs(Math.sin(ry)) > 0.5 ? 0.65 : (w + 1.0) / 2), minZ: z - (Math.abs(Math.sin(ry)) > 0.5 ? (w + 1.0) / 2 : 0.65), maxZ: z + (Math.abs(Math.sin(ry)) > 0.5 ? (w + 1.0) / 2 : 0.65) }
        };
        return { panelW, panelH, top };
      }

      addWall({ id: 'values', x: 85, z: -52, w: 9.4, tex: valuesTex, bodyMat: redLacquer, ry: -PI / 2, label: '核心价值观墙' });
      addWall({ id: 'literacy', x: 85, z: -36, w: 9.4, tex: literacyTex, bodyMat: greenLacquer, ry: -PI / 2, label: '核心素养墙' });
      addWall({ id: 'poetry', x: 85, z: -17, w: 9.0, tex: poetryTex, bodyMat: walnut, ry: -PI / 2, label: '玉楼春诗墙' });

      function addFacadePlaque(id, label, tex, x, y, zWall, w, h) {
        const frame = new THREE.MeshStandardMaterial({ color: 0x382b22, roughness: 0.57, metalness: 0.2 });
        const box = addBox(w + 0.25, h + 0.25, 0.12, frame, x, y, zWall + 0.055, false, true);
        const faceMat = new THREE.MeshBasicMaterial({ map: tex, toneMapped: false, side: THREE.FrontSide });
        const plane = new THREE.Mesh(unitPlane, faceMat);
        plane.position.set(x, y, zWall + 0.124);
        plane.scale.set(w, h, 1);
        plane.name = 'culture-' + id + '-lettering';
        plane.renderOrder = 2;
        scene.add(plane);
        culture.textures[id] = tex;
        culture.facilities[id] = {
          kind: 'facade-plaque', label, x, y, z: zWall, width: w, height: h, meshes: [box, plane],
          meshRefs: [box, plane], plane, material: faceMat
        };
      }

      addFacadePlaque('boyaMotto', '博雅书院理念牌', boyaMottoTex, -10.5, 4.5, -77.0, 4.5, 4.5 * 820 / 1600);
      addFacadePlaque('gezhiMotto', '格致楼文化铭牌', gezhiMottoTex, -1.5, 4.0, 51.8, 4.55, 4.55 * 900 / 1600);

      // In the official opening shot the slogan hangs on the top of 学思楼—
      // the red-brick main block facing the south gate. v7 puts it back there.
      {
        const x = 52.8, z = 105.38, w = 18.0, h = 2.7, y = 16.55;
        const faceMat = new THREE.MeshBasicMaterial({ map: bannerTex, toneMapped: false, side: THREE.FrontSide });
        const plane = new THREE.Mesh(unitPlane, faceMat);
        plane.position.set(x, y, z);
        plane.scale.set(w, h, 1);
        plane.name = 'culture-banner-lettering';
        plane.renderOrder = 2;
        scene.add(plane);
        addBox(w + 0.55, 0.12, 0.12, warmGold, x, y + h / 2 + 0.08, z + 0.01, false, false);
        addBox(w + 0.55, 0.12, 0.12, warmGold, x, y - h / 2 - 0.08, z + 0.01, false, false);
        culture.textures.banner = bannerTex;
        culture.facilities.banner = {
          kind: 'facade-banner', label: '初心主题横幅', x, z, width: w, height: h, y, meshes: [plane],
          meshRefs: [plane], plane, material: faceMat
        };
      }

      // Stylised standing figure, explicitly schematic rather than a portrait.
      {
        const x = 77, z = -66;
        const g = new THREE.Group();
        g.name = 'culture-confucius-sculpture';
        g.position.set(x, 0, z);
        scene.add(g);
        const stoneBase = new THREE.MeshStandardMaterial({ color: 0xc3b394, roughness: 0.9 });
        const stoneTrim = new THREE.MeshStandardMaterial({ color: 0x8c806c, roughness: 0.84 });
        const patina = new THREE.MeshStandardMaterial({ color: 0x67523b, roughness: 0.68, metalness: 0.28, emissive: 0x1b130b, emissiveIntensity: 0.18 });
        const bronzeHi = new THREE.MeshStandardMaterial({ color: 0x90734e, roughness: 0.57, metalness: 0.34, emissive: 0x201507, emissiveIntensity: 0.17 });
        const bronzeDeep = new THREE.MeshStandardMaterial({ color: 0x413628, roughness: 0.67, metalness: 0.29 });
        const mesh = [];
        const addLocalMesh = (m, cast = true) => {
          m.castShadow = cast; m.receiveShadow = true; g.add(m); mesh.push(m); return m;
        };
        const dais1 = addCylinder(2.56, 2.66, 0.24, stoneBase, x, 0.12, z, 48, true);
        const dais2 = addCylinder(2.08, 2.16, 0.18, stoneTrim, x, 0.33, z, 48, true);
        const ped = addBox(2.12, 1.72, 1.50, stoneBase, x, 1.28, z, true, true);
        const cap = addBox(2.24, 0.12, 1.62, stoneTrim, x, 2.20, z, true, true);
        mesh.push(dais1, dais2, ped, cap);
        const baseY = 2.26;
        const profile = [
          [0.78, 0], [0.80, 0.12], [0.71, 0.52], [0.61, 1.05], [0.55, 1.64],
          [0.52, 1.98], [0.47, 2.22], [0.36, 2.38], [0.25, 2.46]
        ].map(([r, yy]) => new THREE.Vector2(r, yy));
        const robe = new THREE.Mesh(new THREE.LatheGeometry(profile, 40), patina);
        robe.position.y = baseY;
        addLocalMesh(robe);
        // Layers of a folded robe, kept intentionally abstract.
        const foldGeo = new THREE.TorusGeometry(0.56, 0.032, 8, 40);
        [0.70, 1.28, 1.86].forEach((yy, i) => {
          const ring = new THREE.Mesh(foldGeo, i === 1 ? bronzeDeep : patina);
          ring.position.y = baseY + yy;
          ring.rotation.x = PI / 2;
          ring.scale.set(i === 0 ? 1.2 : 1, i === 0 ? 1.2 : 1, 0.58);
          addLocalMesh(ring);
        });
        const belt = new THREE.Mesh(new THREE.TorusGeometry(0.545, 0.044, 10, 48), bronzeDeep);
        belt.position.y = baseY + 1.67;
        belt.rotation.x = PI / 2;
        addLocalMesh(belt);
        const shoulders = new THREE.Mesh(new THREE.SphereGeometry(0.36, 24, 16), patina);
        shoulders.position.y = baseY + 2.39;
        shoulders.scale.set(1.72, 0.78, 0.92);
        addLocalMesh(shoulders);
        const up = new THREE.Vector3(0, 1, 0);
        const addLimb = (a, b, radius, mat) => {
          const va = new THREE.Vector3(...a), vb = new THREE.Vector3(...b);
          const dir = vb.clone().sub(va);
          const len = dir.length();
          const c = new THREE.Mesh(new THREE.CylinderGeometry(radius * 0.90, radius * 1.10, len, 16), mat);
          c.position.copy(va).add(vb).multiplyScalar(0.5);
          c.quaternion.setFromUnitVectors(up, dir.normalize());
          addLocalMesh(c);
          return c;
        };
        // Wide sleeves fall from both shoulders and meet at clasped hands.
        for (const sx of [-1, 1]) {
          addLimb([sx * 0.47, baseY + 2.38, 0.03], [sx * 0.53, baseY + 1.78, 0.24], 0.22, patina);
          const elbow = new THREE.Mesh(new THREE.SphereGeometry(0.23, 18, 12), patina);
          elbow.position.set(sx * 0.53, baseY + 1.78, 0.24);
          addLocalMesh(elbow);
          addLimb([sx * 0.51, baseY + 1.79, 0.27], [sx * 0.10, baseY + 1.94, 0.52], 0.17, patina);
          const lapel = new THREE.Mesh(unitBox, bronzeHi);
          lapel.scale.set(0.075, 0.82, 0.045);
          lapel.position.set(sx * 0.145, baseY + 2.02, 0.50);
          lapel.rotation.z = sx * 0.32;
          addLocalMesh(lapel);
        }
        const hands = new THREE.Mesh(new THREE.SphereGeometry(0.21, 20, 14), bronzeHi);
        hands.position.set(0, baseY + 1.96, 0.55);
        hands.scale.set(1.08, 0.76, 0.90);
        addLocalMesh(hands);
        const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.145, 0.18, 0.27, 20), patina);
        neck.position.y = baseY + 2.62;
        addLocalMesh(neck);
        const head = new THREE.Mesh(new THREE.SphereGeometry(0.37, 30, 22), bronzeHi);
        head.position.y = baseY + 3.08;
        head.scale.set(0.93, 1.06, 0.94);
        addLocalMesh(head);
        const bun = new THREE.Mesh(new THREE.SphereGeometry(0.17, 20, 14), patina);
        bun.position.set(0, baseY + 3.49, -0.045);
        bun.scale.set(1.0, 0.92, 0.92);
        addLocalMesh(bun);
        const earGeo = new THREE.SphereGeometry(0.082, 14, 10);
        for (const sx of [-1, 1]) {
          const ear = new THREE.Mesh(earGeo, bronzeHi);
          ear.position.set(sx * 0.342, baseY + 3.06, 0.015);
          ear.scale.set(0.58, 1.0, 0.7);
          addLocalMesh(ear);
        }
        const nose = new THREE.Mesh(new THREE.SphereGeometry(0.072, 16, 12), bronzeHi);
        nose.position.set(0, baseY + 3.045, 0.337);
        nose.scale.set(0.73, 1.56, 1.12);
        addLocalMesh(nose);
        const eyeGeo = new THREE.SphereGeometry(0.027, 12, 8);
        for (const sx of [-1, 1]) {
          const eye = new THREE.Mesh(eyeGeo, bronzeDeep);
          eye.position.set(sx * 0.128, baseY + 3.125, 0.323);
          eye.scale.set(1.25, 0.55, 0.55);
          addLocalMesh(eye);
          const brow = new THREE.Mesh(unitBox, bronzeDeep);
          brow.scale.set(0.155, 0.031, 0.027);
          brow.position.set(sx * 0.13, baseY + 3.185, 0.314);
          brow.rotation.z = -sx * 0.12;
          addLocalMesh(brow);
          const moustache = new THREE.Mesh(new THREE.SphereGeometry(0.068, 12, 8), bronzeDeep);
          moustache.position.set(sx * 0.092, baseY + 2.985, 0.337);
          moustache.scale.set(1.18, 0.36, 0.48);
          moustache.rotation.z = sx * 0.18;
          addLocalMesh(moustache);
        }
        const beard = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.022, 0.58, 18), bronzeDeep);
        beard.position.set(0, baseY + 2.70, 0.285);
        beard.rotation.x = -0.07;
        addLocalMesh(beard);

        const plaqueMat = new THREE.MeshBasicMaterial({ map: confuciusTex, toneMapped: false, side: THREE.FrontSide });
        const plaque = new THREE.Mesh(unitPlane, plaqueMat);
        plaque.position.set(0, 1.57, 0.765);
        plaque.scale.set(1.94, 1.94 * 860 / 1280, 1);
        plaque.name = 'culture-confucius-inscription';
        plaque.renderOrder = 2;
        g.add(plaque); mesh.push(plaque);
        addCircleCollider(x, z, 2.66, 5.82);
        culture.textures.confucius = confuciusTex;
        culture.facilities.confucius = {
          kind: 'sculpture', label: '孔子像（艺术示意）', x, z, width: 5.32, height: 6.0,
          meshes: mesh, meshRefs: mesh, group: g, inscription: plaque, material: plaqueMat
        };
      }

      // Dynamic examination countdown. The panel is a crisp static texture;
      // only a transparent digits layer is repainted when the local date changes.
      {
        const x = 34, z = 124, cw = 1520, ch = 1120, pw = 5.4, ph = pw * ch / cw;
        const cy = 2.68;
        const pxPerM = cw / pw;
        const staticTex = makeTexture(cw, ch, (ctx, w, h) => {
          const g = ctx.createLinearGradient(0, 0, w, h);
          g.addColorStop(0, '#103f36');
          g.addColorStop(0.52, '#0b302b');
          g.addColorStop(1, '#133a33');
          ctx.fillStyle = g;
          ctx.fillRect(0, 0, w, h);
          ctx.strokeStyle = '#c69b57';
          ctx.lineWidth = 15;
          ctx.strokeRect(26, 26, w - 52, h - 52);
          ctx.strokeStyle = 'rgba(239,205,135,.55)';
          ctx.lineWidth = 3;
          ctx.strokeRect(50, 50, w - 100, h - 100);
          ornamentCorner(ctx, 78, 78, 1, 1, 'rgba(238,205,139,.78)');
          ornamentCorner(ctx, w - 78, 78, -1, 1, 'rgba(238,205,139,.78)');
          ornamentCorner(ctx, 78, h - 78, 1, -1, 'rgba(238,205,139,.78)');
          ornamentCorner(ctx, w - 78, h - 78, -1, -1, 'rgba(238,205,139,.78)');
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillStyle = '#ffe9b5';
          ctx.font = `700 132px ${KAI}`;
          if ('letterSpacing' in ctx) ctx.letterSpacing = '10px';
          ctx.fillText('距离高考', w / 2, 124);
          ctx.font = `600 88px ${KAI}`;
          if ('letterSpacing' in ctx) ctx.letterSpacing = '8px';
          ctx.fillStyle = '#f0d48c';
          ctx.fillText('仅剩', w / 2, 248);
          ctx.font = `700 108px ${KAI}`;
          ctx.fillStyle = '#ffe9b5';
          ctx.fillText('天', w / 2, 764);
          ctx.strokeStyle = 'rgba(214,170,95,.68)';
          ctx.lineWidth = 3;
          ctx.beginPath(); ctx.moveTo(250, 840); ctx.lineTo(w - 250, 840); ctx.stroke();
          ctx.fillStyle = '#ffe1a0';
          ctx.font = `600 88px ${KAI}`;
          ctx.fillText('选择权在你手里', w / 2, 925);
          ctx.fillStyle = '#f3ead3';
          ctx.font = `600 76px ${KAI}`;
          ctx.fillText('今天你足够努力了吗', w / 2, 1028);
          if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';
        });
        const dcw = 1400, dch = 400;
        const digitsTex = makeTexture(dcw, dch, (ctx, w, h) => ctx.clearRect(0, 0, w, h));
        const frameMat = new THREE.MeshStandardMaterial({ color: 0x3d3026, roughness: 0.58, metalness: 0.2 });
        const frame = addBox(5.74, ph + 0.30, 0.30, frameMat, x, cy, z, true, true);
        const foot = addBox(5.92, 0.48, 0.96, new THREE.MeshStandardMaterial({ color: 0x958b78, roughness: 0.87 }), x, 0.24, z + 0.04, true, true);
        const roofBar = addBox(5.92, 0.12, 0.58, warmGold, x, cy + ph / 2 + 0.21, z, true, true);
        const staticMat = new THREE.MeshBasicMaterial({ map: staticTex, toneMapped: false, side: THREE.FrontSide });
        const face = new THREE.Mesh(unitPlane, staticMat);
        face.position.set(x, cy, z + 0.158);
        face.scale.set(pw, ph, 1);
        face.name = 'culture-countdown-static';
        face.renderOrder = 2;
        scene.add(face);
        const digitY = cy + (ch / 2 - 510) / pxPerM;
        const dw = dcw / pxPerM, dh = dch / pxPerM;
        const digitsMat = new THREE.MeshBasicMaterial({
          map: digitsTex, transparent: true, depthWrite: false, toneMapped: false, side: THREE.FrontSide, opacity: 1
        });
        const digits = new THREE.Mesh(unitPlane, digitsMat);
        digits.position.set(x, digitY, z + 0.169);
        digits.scale.set(dw, dh, 1);
        digits.name = 'culture-countdown-digits';
        digits.renderOrder = 4;
        scene.add(digits);
        addCollider(x, z, 5.94, 1.0, 4.82);
        culture.textures.countdown = staticTex;
        culture.facilities.countdown = {
          kind: 'dynamic-wall', label: '高考倒计时牌', x, z, width: pw, height: ph, topY: cy + ph / 2,
          meshes: [frame, foot, roofBar, face, digits], meshRefs: [frame, foot, roofBar, face, digits],
          face, digits, staticMaterial: staticMat, digitsMaterial: digitsMat
        };
          const cd = {
            id: 'countdown', canvasW: cw, canvasH: ch, digitsW: dcw, digitsH: dch, physicalW: pw, physicalH: ph,
            staticTexture: staticTex, staticPixels: staticTex.image, digitsTexture: digitsTex, digitsCanvas: digitsTex.image,
            staticPaints: 1, dynamicPaints: 0, lastDateKey: null, lastText: '', days: null, targetYear: null,
            targetDate: null, lastPaintAt: 0, lastRefreshAt: 0, initialDate: null, initialDays: null, digitsMaterial: digitsMat
          };
          culture.countdown = cd;
          refreshCultureCountdown(new Date());
          cd.initialDate = cd.lastDateKey;
          cd.initialDays = cd.days;
      }
      culture.initialized = true;
    }

    function refreshCultureCountdown(date) {
      const cd = culture.countdown;
      if (!cd) return null;
      const result = daysToGaokao(date);
      const key = result ? result.date : 'invalid';
      cd.lastRefreshAt = Date.now();
      cd.days = result ? result.days : null;
      cd.targetYear = result ? result.targetYear : null;
      cd.targetDate = result ? result.targetYear + '-06-07' : null;
      if (key === cd.lastDateKey) return cd;
      const ctx = cd.digitsCanvas.getContext('2d');
      ctx.clearRect(0, 0, cd.digitsW, cd.digitsH);
      const text = result ? String(result.days) : '--';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#ffd36b';
      ctx.shadowColor = 'rgba(0,0,0,.38)';
      ctx.shadowBlur = 12;
      let fs = 338;
      const family = '700 %dpx Georgia,"Times New Roman",serif';
      ctx.font = family.replace('%d', fs);
      const measured = ctx.measureText(text).width;
      const avail = cd.digitsW * 0.84;
      if (measured > avail) {
        fs = Math.max(70, Math.floor(fs * avail / measured));
        ctx.font = family.replace('%d', fs);
      }
      ctx.fillText(text, cd.digitsW / 2, cd.digitsH * 0.52);
      ctx.shadowBlur = 0;
      cd.digitsTexture.needsUpdate = true;
      cd.lastDateKey = key;
      cd.lastText = text;
      cd.lastPaintAt = Date.now();
      cd.dynamicPaints++;
      return cd;
    }

    // -------------------------------------------------------------------------
    // Application state
    // -------------------------------------------------------------------------
    const player = {
      x: START.x, z: START.z, y: 0,
      yaw: START.yaw, pitch: START.pitch,
      facing: PI, vx: 0, vz: 0, vy: 0, speed: 0, grounded: true,
      walkPhase: 0, camDist: 6.4, bob: 0
    };
    const keys = new Set();
    const stickInput = { active: false, x: 0, y: 0, pointerId: null };
    const flightInput = { up: false, down: false };
    let dragging = null;
    let currentPose = { pos: new THREE.Vector3(), target: new THREE.Vector3() };
    let cameraTarget = new THREE.Vector3();
    let infoPoi = null;
    let hintTimer = 0;
    let lastMiniDraw = 0;
    let lastHotspot = 0;
    let lastLocation = 0;
    let mapBaseMini = null, mapBaseBig = null;
    let bigMapTransform = null;
    let travelTimer = 0;
    let lastToast = 0;
    const hotspotEls = new Map();
    const avatar = {
      group: null, body: null, legL: null, legR: null, armL: null, armR: null, flames: [], anim: 0
    };

    // -------------------------------------------------------------------------
    // World assembly
    // -------------------------------------------------------------------------
    buildSkyAndLights();
    buildV7Ground();
    buildV7Buildings();
    buildV7FieldExtras();
    buildV7Plaza();
    buildCampusCulture();
    buildV7Context();
    buildV7Fence();
    buildV7Planting();
    finalizeWindows();
    finalizeTreesAndPlants();
    // Lamps: gate axis, culture plaza and main teaching frontages.
    const lampPositions = [
      [39.8, 123], [66.2, 123], [39.8, 157], [66.2, 157],
      [60.7, -62], [90.2, -62], [60.7, -25], [90.2, -25],
      [-14, 34], [-13, 52], [-78, 45], [-33, 79],
      [23, 115], [82, 115], [57, 185], [30, 185]
    ];
    lampPositions.forEach(([x, z]) => addLampAt(x, z, 4.35));
    addLampInstances();
    addCar(28, 192.8, PI / 2, 0xe6e3da);
    addCar(96, 190.2, PI / 2, 0x304f69);
    addCar(-86, 191.3, -PI / 2, 0x8e3d35);
    buildAvatar();
    buildV9Details();

    // -------------------------------------------------------------------------
    // Map rendering
    // -------------------------------------------------------------------------
    function mapTransform(w, h) {
      const padX = w < 500 ? 14 : 22;
      const padY = h < 500 ? 11 : 18;
      const s = Math.min((w - padX * 2) / (MAP_BOUNDS.maxX - MAP_BOUNDS.minX), (h - padY * 2) / (MAP_BOUNDS.maxZ - MAP_BOUNDS.minZ));
      const mw = (MAP_BOUNDS.maxX - MAP_BOUNDS.minX) * s;
      const mh = (MAP_BOUNDS.maxZ - MAP_BOUNDS.minZ) * s;
      return { s, ox: (w - mw) / 2 - MAP_BOUNDS.minX * s, oy: (h - mh) / 2 - MAP_BOUNDS.minZ * s };
    }

    function drawMapBase(canvas, detailed) {
      const ctx = canvas.getContext('2d');
      const W = canvas.width, H = canvas.height;
      const t = mapTransform(W, H);
      ctx.clearRect(0, 0, W, H);
      ctx.fillStyle = '#e9e4d8';
      ctx.fillRect(0, 0, W, H);

      const mx = (x) => t.ox + x * t.s;
      const mz = (z) => t.oy + z * t.s;
      const rect = (x, z, w, d) => {
        ctx.fillRect(t.ox + (x - w / 2) * t.s, t.oy + (z - d / 2) * t.s, w * t.s, d * t.s);
      };

      // The real traced campus lawn, not the old invented rectangle.
      ctx.beginPath();
      V7_BOUNDARY.forEach(([x, z], i) => { if (i === 0) ctx.moveTo(mx(x), mz(z)); else ctx.lineTo(mx(x), mz(z)); });
      ctx.closePath();
      ctx.fillStyle = '#c8d4ae';
      ctx.fill();
      ctx.strokeStyle = 'rgba(63,84,55,.55)';
      ctx.lineWidth = detailed ? 2 : 1;
      ctx.stroke();

      // paved areas
      for (const p of PAVED) {
        ctx.fillStyle = p.type === 'parking' ? '#777b76' : p.type === 'asphalt' ? '#aaa79d' : '#d7cfbf';
        rect(p.x, p.z, p.w, p.d);
      }

      // track
      ctx.fillStyle = '#b66150';
      ctx.beginPath();
      ctx.ellipse(mx(TRACK.x), mz(TRACK.z), TRACK.rx * t.s, TRACK.ry * t.s, 0, 0, TAU);
      ctx.fill();
      ctx.fillStyle = '#c6d6a8';
      ctx.beginPath();
      ctx.ellipse(mx(TRACK.x), mz(TRACK.z), (TRACK.rx - 5.2) * t.s, (TRACK.ry - 5.2) * t.s, 0, 0, TAU);
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,250,237,.62)';
      ctx.lineWidth = detailed ? 1.2 : 1;
      for (let i = 1; i <= 4; i++) {
        ctx.beginPath();
        ctx.ellipse(mx(TRACK.x), mz(TRACK.z), (TRACK.rx - i * 1.04) * t.s, (TRACK.ry - i * 1.04) * t.s, 0, 0, TAU);
        ctx.stroke();
      }

      // basketball courts
      ctx.fillStyle = '#688c82';
      for (const c of COURTS) rect(c.x, c.z, c.w, c.d);
      ctx.strokeStyle = 'rgba(255,246,226,.62)';
      ctx.lineWidth = detailed ? 1.2 : 1;
      for (const c of COURTS) ctx.strokeRect(mx(c.x - c.w / 2), mz(c.z - c.d / 2), c.w * t.s, c.d * t.s);

      // trees (only on the full map to keep the minimap uncluttered)
      if (detailed && treeMarkers.length) {
        ctx.fillStyle = 'rgba(91,124,71,.48)';
        for (const tr of treeMarkers) {
          if (tr.x < -129 || tr.x > 129 || tr.z < -106 || tr.z > 106) continue;
          ctx.beginPath();
          ctx.arc(mx(tr.x), mz(tr.z), Math.max(2.0, 2.1 * t.s), 0, TAU);
          ctx.fill();
        }
      }

      // buildings
      for (const b of mapBuildings) {
        const x = mx(b.x - b.w / 2), y = mz(b.z - b.d / 2);
        const w = b.w * t.s, d = b.d * t.s;
        ctx.fillStyle = b.color || '#b96d5a';
        ctx.fillRect(x, y, w, d);
        ctx.strokeStyle = 'rgba(250,241,224,.92)';
        ctx.lineWidth = detailed ? 2.4 : 1.2;
        ctx.strokeRect(x, y, w, d);
        if (detailed) {
          ctx.fillStyle = 'rgba(255,255,255,.14)';
          ctx.fillRect(x + w * 0.08, y + d * 0.12, w * 0.28, d * 0.18);
        }
      }

      // POI numbers
      const rpx = detailed ? 13 : 7.2;
      for (const poi of POIS) {
        const px = mx(poi.map[0]), py = mz(poi.map[1]);
        ctx.beginPath();
        ctx.arc(px, py, rpx + (detailed ? 4 : 2), 0, TAU);
        ctx.fillStyle = detailed ? 'rgba(251,247,238,.9)' : 'rgba(251,247,238,.8)';
        ctx.fill();
        ctx.beginPath();
        ctx.arc(px, py, rpx, 0, TAU);
        ctx.fillStyle = '#17463b';
        ctx.fill();
        ctx.strokeStyle = '#e1b56e';
        ctx.lineWidth = detailed ? 2.2 : 1.5;
        ctx.stroke();
        ctx.fillStyle = '#f8efda';
        ctx.font = `${detailed ? 700 : 600} ${detailed ? 12 : 7.5}px Arial, sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(poi.num, px, py + 0.5);
      }

      if (detailed) {
        // compass rose
        const cx = W - 72, cy = 76;
        ctx.strokeStyle = 'rgba(23,70,59,.35)';
        ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(cx, cy, 22, 0, TAU); ctx.stroke();
        ctx.fillStyle = '#17463b';
        ctx.beginPath();
        ctx.moveTo(cx, cy - 27); ctx.lineTo(cx + 7, cy + 3); ctx.lineTo(cx, cy - 3); ctx.lineTo(cx - 7, cy + 3);
        ctx.closePath(); ctx.fill();
        ctx.fillStyle = 'rgba(23,70,59,.75)';
        ctx.font = '700 12px Georgia, serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('N', cx, cy + 37);
      }
    }

    function drawPlayerOnMap(ctx, t, w, h) {
      const px = t.ox + player.x * t.s;
      const py = t.oy + player.z * t.s;
      ctx.save();
      ctx.translate(px, py);
      ctx.rotate(-player.yaw);
      // halo
      ctx.fillStyle = 'rgba(255,249,235,.85)';
      ctx.beginPath(); ctx.arc(0, 0, 11, 0, TAU); ctx.fill();
      ctx.fillStyle = '#b6593f';
      ctx.strokeStyle = '#fff8ea';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(0, -12);
      ctx.lineTo(7.5, 7.5);
      ctx.lineTo(0, 3.6);
      ctx.lineTo(-7.5, 7.5);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }

    // -------------------------------------------------------------------------
    // v9 architectural detailing. Every addition is decorative, lies outside
    // the existing walking colliders, and is batched into a few instanced
    // ranges. White context blocks receive facade rhythm, low-rise roofs and
    // small entry porches without being given invented names or uses.
    // -------------------------------------------------------------------------
    function buildV9Details() {
      const trimMat = new THREE.MeshStandardMaterial({ color: 0xf0e4cf, roughness: 0.84 });
      const mouldMat = new THREE.MeshStandardMaterial({ color: 0xd8c5a9, roughness: 0.88 });
      const curbMat = new THREE.MeshStandardMaterial({ color: 0xe3d0b4, roughness: 0.9 });
      const bronzeMat = new THREE.MeshStandardMaterial({ color: 0xb89558, roughness: 0.44, metalness: 0.3 });
      const glassMat = new THREE.MeshStandardMaterial({ color: 0x68828b, roughness: 0.46, metalness: 0.1 });
      const entryMat = new THREE.MeshStandardMaterial({ color: 0x3f5a5e, roughness: 0.38, metalness: 0.16 });
      const gableMat = new THREE.MeshStandardMaterial({ color: 0x89928e, roughness: 0.9, flatShading: true, side: THREE.DoubleSide });
      const tankMat = new THREE.MeshStandardMaterial({ color: 0xbfc7c1, roughness: 0.7, metalness: 0.1 });
      const balconyMat = new THREE.MeshStandardMaterial({ color: 0xe0d4c0, roughness: 0.87 });
      const seatMat = new THREE.MeshStandardMaterial({ color: 0x397594, roughness: 0.68 });
      const warmMat = new THREE.MeshStandardMaterial({ color: 0xffe6b0, emissive: 0xffbe68, emissiveIntensity: 0.62, roughness: 0.38 });
      const sockMat = new THREE.MeshStandardMaterial({ color: 0xc9c0b2, roughness: 0.94 });
      const coolRoofMat = new THREE.MeshStandardMaterial({ color: 0xd2d2cb, roughness: 0.95 });

      const batches = new Map();
      const put = (mat, x, y, z, sx, sy, sz, ry = 0) => {
        let list = batches.get(mat);
        if (!list) { list = []; batches.set(mat, list); }
        list.push({ x, y, z, sx, sy, sz, ry });
      };
      const roofs = [];
      const tanks = [];

      // --- External neighbourhood: restrained white-model enrichment -------
      let ctxIndex = 0;
      for (const b of CONTEXT_BUILDINGS) {
        const { x, z, w, d, h, note } = b;
        const i = ctxIndex++;
        const westBand = note.indexOf('西侧街坊') >= 0;
        const eastRes = note.indexOf('东侧住宅') >= 0;
        const lowRise = /北侧低层|清泽路对面|清泽路南|西北低层/.test(note);
        const levels = Math.max(1, Math.round(h / 3.1));
        const fh = h / levels;
        const winH = clamp(fh * 0.4, 0.82, 1.36);
        const margin = 1.05;
        const colsW = Math.max(1, Math.round((w - 2 * margin) / (eastRes ? 2.9 : 2.7)));
        const colsD = Math.max(1, Math.round((d - 2 * margin) / (eastRes ? 3.0 : 2.8)));
        const bayW = (w - 2 * margin) / colsW;
        const bayD = (d - 2 * margin) / colsD;
        const wwX = clamp(bayW * (eastRes ? 0.5 : 0.56), 0.82, 1.8);
        const wwZ = clamp(bayD * (eastRes ? 0.5 : 0.56), 0.82, 1.8);
        const face = /北侧低层|西北低层/.test(note) ? 'S'
          : westBand ? 'E'
          : eastRes || note.indexOf('东南街坊') >= 0 || note.indexOf('东北邻栋') >= 0 ? 'W'
          : 'N';
        const cw = eastRes ? 4.2 : 3.2;
        // base socle and a narrow moulding above it
        put(sockMat, x, 0.29, z, w + 0.12, 0.58, d + 0.12);
        put(trimMat, x, 0.605, z, w + 0.18, 0.085, d + 0.18);
        // floor string courses, corner piers
        for (let f = 1; f < levels; f++) put(trimMat, x, f * fh, z, w + 0.16, 0.115, d + 0.16);
        for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
          put(trimMat, x + sx * (w / 2 - 0.02), 0.65 + (h - 0.98) / 2, z + sz * (d / 2 - 0.02), 0.26, h - 0.98, 0.26);
        }

        // Four facade window grids. Each opening has a pane, a projecting
        // sill and a slim drip hood. No glass or trim goes inside the massing.
        for (let f = 0; f < levels; f++) {
          const wy = (f + 0.5) * fh;
          for (const dir of [-1, 1]) {
            const zf = z + dir * (d / 2 + 0.028);
            const zSill = z + dir * (d / 2 + 0.062);
            const zHood = z + dir * (d / 2 + 0.045);
            const isFront = (dir > 0 && face === 'S') || (dir < 0 && face === 'N');
            for (let c = 0; c < colsW; c++) {
              const wx = x - w / 2 + margin + (c + 0.5) * bayW;
              if (f === 0 && isFront && Math.abs(wx - x) < cw / 2 + 0.12) continue;
              put(glassMat, wx, wy, zf, wwX, winH, 0.06);
              put(trimMat, wx, wy - winH / 2 - 0.055, zSill, wwX + 0.24, 0.09, 0.19);
              put(trimMat, wx, wy + winH / 2 + 0.055, zHood, wwX + 0.16, 0.075, 0.14);
            }
            const xf = x + dir * (w / 2 + 0.028);
            const xSill = x + dir * (w / 2 + 0.062);
            const xHood = x + dir * (w / 2 + 0.045);
            const isFrontEW = (dir < 0 && face === 'E') || (dir > 0 && face === 'W');
            for (let c = 0; c < colsD; c++) {
              const wz = z - d / 2 + margin + (c + 0.5) * bayD;
              if (f === 0 && isFrontEW && Math.abs(wz - z) < cw / 2 + 0.12) continue;
              put(glassMat, xf, wy, wz, 0.06, winH, wwZ);
              put(trimMat, xSill, wy - winH / 2 - 0.055, wz, 0.19, 0.09, wwZ + 0.24);
              put(trimMat, xHood, wy + winH / 2 + 0.055, wz, 0.14, 0.075, wwZ + 0.16);
            }
          }
        }

        // Residential balconies on the campus-facing west elevation.
        if (eastRes) {
          const picks = [Math.max(0, Math.floor(colsD * 0.25)), Math.min(colsD - 1, Math.floor(colsD * 0.75))];
          for (let f = 1; f < levels; f++) {
            for (let k = 0; k < picks.length; k++) {
              if (picks[k] === picks[0] && k === 1) continue;
              const bz = z - d / 2 + margin + (picks[k] + 0.5) * bayD;
              const bw = Math.min(2.3, bayD * 0.74);
              const xOut = x - w / 2;
              put(balconyMat, xOut - 0.4, f * fh + 0.13, bz, 0.82, 0.14, bw);
              put(balconyMat, xOut - 0.775, f * fh + 0.55, bz, 0.1, 0.72, bw);
              put(balconyMat, xOut - 0.4, f * fh + 0.55, bz - bw / 2 + 0.045, 0.72, 0.72, 0.09);
              put(balconyMat, xOut - 0.4, f * fh + 0.55, bz + bw / 2 - 0.045, 0.72, 0.72, 0.09);
            }
          }
        }

        // Ground-floor entrance on the side facing the campus / street.
        const half = face === 'S' || face === 'N' ? d / 2 : w / 2;
        const nx = face === 'E' ? 1 : face === 'W' ? -1 : 0;
        const nz = face === 'S' ? 1 : face === 'N' ? -1 : 0;
        const px = x + nx * half, pz = z + nz * half;
        const alongX = nz !== 0;
        const cy = 2.76;
        const depth = eastRes ? 1.5 : 1.3;
        const ex = px + nx * (depth / 2 - 0.02), ez = pz + nz * (depth / 2 - 0.02);
        put(MAT.canopy, ex, cy, ez, alongX ? cw : depth, 0.15, alongX ? depth : cw);
        put(trimMat, ex, cy + 0.105, ez, alongX ? cw + 0.2 : depth + 0.16, 0.085, alongX ? depth + 0.16 : cw + 0.2);
        for (const s of [-1, 1]) {
          const ox = alongX ? px + s * (cw / 2 - 0.2) : ex + nx * (depth / 2 - 0.15);
          const oz = alongX ? ez + nz * (depth / 2 - 0.15) : pz + s * (cw / 2 - 0.2);
          put(MAT.metal, ox, (cy - 0.075) / 2, oz, 0.16, cy - 0.075, 0.16);
        }
        const doorway = alongX ? { sx: cw * 0.5, sz: 0.09 } : { sx: 0.09, sz: cw * 0.5 };
        put(entryMat, px + nx * 0.035, 1.17, pz + nz * 0.035, doorway.sx, 2.34, doorway.sz);
        for (const s of [-1, 1]) {
          const ftx = alongX ? px + s * (cw * 0.25 + 0.08) : px + nx * 0.09;
          const ftz = alongX ? pz + nz * 0.09 : pz + s * (cw * 0.25 + 0.08);
          put(trimMat, ftx, 1.22, ftz, alongX ? 0.14 : 0.18, 2.44, alongX ? 0.18 : 0.14);
        }
        put(trimMat, px + nx * 0.09, 2.48, pz + nz * 0.09, alongX ? cw * 0.5 + 0.32 : 0.18, 0.15, alongX ? 0.18 : cw * 0.5 + 0.32);
        put(MAT.cement, px + nx * 0.56, 0.085, pz + nz * 0.56, alongX ? cw * 0.8 : 1.1, 0.17, alongX ? 1.1 : cw * 0.8);

        // Roof silhouette: gabled slate roofs on the low-rise rows, flat
        // parapet copings and small stair heads / tanks on taller blocks.
        if (lowRise) {
          const rh = clamp(h * 0.17, 1.05, 2.1);
          const over = 0.55;
          if (w >= d) roofs.push({ x, y: h + 0.19, z, sx: w + over * 2, sy: rh, sz: d + over * 2, ry: 0 });
          else roofs.push({ x, y: h + 0.19, z, sx: d + over * 2, sy: rh, sz: w + over * 2, ry: PI / 2 });
        } else {
          const top = h + 0.2;
          for (const sz of [-1, 1]) put(trimMat, x, top + 0.045, z + sz * (d / 2 + 0.185), w + 0.66, 0.095, 0.27);
          for (const sx of [-1, 1]) put(trimMat, x + sx * (w / 2 + 0.185), top + 0.045, z, 0.27, 0.095, d + 0.66);
          if (h >= 10.4) {
            const bw = Math.min(w * 0.3, 6.4), bd = Math.min(d * 0.32, 5.0), bh = 1.65 + (i % 3) * 0.3;
            const bx = x + (i % 2 ? 1 : -1) * w * 0.17, bz = z - d * 0.11;
            put(coolRoofMat, bx, top + bh / 2, bz, bw, bh, bd);
            put(trimMat, bx, top + bh + 0.06, bz, bw + 0.24, 0.13, bd + 0.24);
            put(entryMat, bx, top + bh * 0.53, bz + bd / 2 + 0.028, bw * 0.42, bh * 0.3, 0.055);
          }
          if (eastRes && h >= 21) {
            tanks.push({ x: x - w * 0.16, y: top + 0.8, z: z + d * 0.22, r: 0.95, h: 1.55 });
          }
        }
      }

      // --- Main school buildings: portals, plaque frames, cornice lines -----
      for (const def of v9Buildings) {
        const floorH = def.floorH || 3.65;
        const h = def.floors * floorH;
        const front = def.z + def.d / 2;
        const x = def.x, z = def.z, w = def.w, d = def.d;
        put(mouldMat, x, h - 0.3, z, w + 0.32, 0.095, d + 0.32);
        put(mouldMat, x, 0.655, z, w + 0.365, 0.075, d + 0.365);
        const doorW = def.door === false ? 0 : (def.doorW || 2.5);
        const doorH = def.doorH || 3.0;
        if (doorW) {
          const top = Math.min(doorH + 0.24, 3.33);
          const jamb = 0.235;
          for (const s of [-1, 1]) {
            put(trimMat, x + s * (doorW / 2 + jamb / 2 + 0.015), top / 2, front + 0.03, jamb, top, 0.27);
          }
          put(trimMat, x, top - 0.11, front + 0.03, doorW + jamb * 2 + 0.04, 0.225, 0.3);
          // slim bronze-style wall lanterns either side of the portal
          for (const s of [-1, 1]) {
            const sx = x + s * (doorW / 2 + 0.52);
            put(bronzeMat, sx, 2.67, front + 0.07, 0.17, 0.36, 0.12);
            put(warmMat, sx, 2.67, front + 0.137, 0.105, 0.24, 0.05);
            put(bronzeMat, sx, 2.865, front + 0.105, 0.225, 0.065, 0.225);
            put(bronzeMat, sx, 2.46, front + 0.095, 0.205, 0.06, 0.2);
          }
          // downlights under the entrance canopy (canopy underside y = 3.48)
          if (def.canopy !== false) {
            for (const s of [-1, 1]) put(warmMat, x + s * (doorW / 2 + 0.55), 3.457, front + 1.52, 0.26, 0.045, 0.18);
            put(bronzeMat, x, 3.79, front + 2.168, doorW + 2.9, 0.072, 0.055);
          }
        }
        if (def.sign) {
          const s = def.sign;
          const fw = s.w + 0.36, fh2 = s.h + 0.3;
          for (const sz of [-1, 1]) put(bronzeMat, x, s.y + sz * (fh2 / 2 + 0.045), front + 0.062, fw + 0.14, 0.075, 0.14);
          for (const sx of [-1, 1]) put(bronzeMat, x + sx * (fw / 2 + 0.04), s.y, front + 0.062, 0.075, fh2, 0.14);
        }
      }

      // --- Sports stand: individual seat pads, stepped cheek walls, rail -----
      const standX = -22.6, standZ0 = 10.7;
      for (let row = 0; row < 5; row++) {
        const rh = 0.38 + row * 0.36;
        const zr = standZ0 - row * 1.13;
        const count = 52, pitch = 57.4 / count;
        for (let c = 0; c < count; c++) {
          const cx = standX - 57.4 / 2 + (c + 0.5) * pitch;
          put(seatMat, cx, rh + 0.155 + 0.04, zr + 0.17, 0.96, 0.08, 0.74);
          put(seatMat, cx, rh + 0.155 + 0.255, zr + 0.17 - 0.34, 0.955, 0.37, 0.085);
        }
        for (const s of [-1, 1]) {
          const ex = standX + s * (58 / 2 + 0.2);
          put(MAT.cement, ex, (rh + 0.55) / 2, zr, 0.36, rh + 0.55, 1.17);
          put(mouldMat, ex, rh + 0.59, zr, 0.45, 0.085, 1.25);
        }
      }
      for (let px = standX - 57.4 / 2; px <= standX + 57.4 / 2 + 0.01; px += 57.4 / 20) {
        put(MAT.metal, px, 1.82 + 0.5, 5.735, 0.075, 1.0, 0.075);
      }
      put(MAT.metal, standX, 2.825, 5.735, 58.25, 0.085, 0.095);
      put(MAT.metal, standX, 2.35, 5.735, 58.05, 0.055, 0.065);

      // --- Yiqing garden: stone curb, corner piers, sculpture dais ----------
      for (const s of [-1, 1]) {
        put(curbMat, 53 + s * 4.47, 0.13, 139.5, 0.32, 0.26, 34.3);
        put(curbMat, 53, 0.13, 139.5 + s * 17.0, 9.26, 0.26, 0.32);
      }
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
        put(trimMat, 53 + sx * 4.47, 0.21, 139.5 + sz * 17.0, 0.45, 0.42, 0.45);
        put(curbMat, 53 + sx * 4.47, 0.445, 139.5 + sz * 17.0, 0.56, 0.075, 0.56);
      }
      addCylinder(1.08, 1.14, 0.16, curbMat, 53, 0.19, 139.3, 28, true);
      addCylinder(0.84, 0.9, 0.085, trimMat, 53, 0.48, 139.3, 28, false);

      // --- School-name stone: extra moulded edge, kept within its footprint --
      const gx = V7_GATE_X, gz = 170.8;
      put(trimMat, gx, 0.055, gz, 16.35, 0.11, 2.46);
      put(curbMat, gx, 0.325, gz, 15.1, 0.095, 1.0);

      // --- Two gate lodges: socle, corner piers, framed front windows --------
      for (const [lx, lz, lw, ld] of [[26.5, 172.8, 8.4, 5.4], [74.5, 178.1, 8.0, 5.2]]) {
        const towardGate = lx < 53 ? 1 : -1;
        put(sockMat, lx, 0.265, lz, lw + 0.12, 0.53, ld + 0.12);
        put(trimMat, lx, 0.57, lz, lw + 0.2, 0.09, ld + 0.2);
        for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
          put(trimMat, lx + sx * (lw / 2 - 0.055), 1.98, lz + sz * (ld / 2 - 0.055), 0.25, 2.72, 0.25);
        }
        const ww = lw - 1.4;
        const fz = lz + ld / 2 + 0.035;
        for (const sz of [-1, 1]) put(trimMat, lx, 1.95 + sz * (1.15 / 2 + 0.07), fz + 0.035, ww + 0.34, 0.155, 0.25);
        for (const sx of [-1, 1]) put(trimMat, lx + sx * (ww / 2 + 0.075), 1.95, fz + 0.035, 0.155, 1.39, 0.25);
        put(trimMat, lx, 1.30, fz + 0.065, ww + 0.44, 0.11, 0.31);
        for (let k = 1; k < 4; k++) put(trimMat, lx - ww / 2 + ww * k / 4, 1.95, fz + 0.045, 0.08, 1.15, 0.15);
        put(trimMat, lx, 1.95, fz + 0.045, ww, 0.065, 0.15);
        // a second glazed opening on the side towards the gate
        addBox(0.06, 1.05, 2.05, MAT.window[0], lx + towardGate * (lw / 2 + 0.035), 1.96, lz - 0.25, false, false);
        put(trimMat, lx + towardGate * (lw / 2 + 0.065), 1.34, lz - 0.25, 0.17, 0.095, 2.3);
        put(trimMat, lx + towardGate * (lw / 2 + 0.065), 2.56, lz - 0.25, 0.17, 0.095, 2.3);
        for (const sz of [-1, 1]) put(trimMat, lx + towardGate * (lw / 2 + 0.05), 1.96, lz - 0.25 + sz * 1.095, 0.15, 1.22, 0.09);
      }

      // --- Commit the instanced ranges --------------------------------------
      const dummy = new THREE.Object3D();
      const noCast = new Set([glassMat, entryMat, warmMat]);
      let v9BatchIndex = 0;
      for (const [mat, list] of batches) {
        if (!list.length) continue;
        const mesh = new THREE.InstancedMesh(unitBox, mat, list.length);
        list.forEach((t, i) => {
          dummy.position.set(t.x, t.y, t.z);
          dummy.rotation.set(0, t.ry, 0);
          dummy.scale.set(t.sx, t.sy, t.sz);
          dummy.updateMatrix();
          mesh.setMatrixAt(i, dummy.matrix);
        });
        mesh.instanceMatrix.needsUpdate = true;
        mesh.castShadow = !noCast.has(mat);
        mesh.receiveShadow = !noCast.has(mat);
        mesh.frustumCulled = false;
        mesh.name = 'v9-details-box-' + (v9BatchIndex++);
        scene.add(mesh);
      }

      if (roofs.length) {
        // Unit gable with its ridge on local X, footprint 1 x 1, height 1.
        const A = [-.5, 0, .5], B = [.5, 0, .5], C = [.5, 1, 0], D = [-.5, 1, 0];
        const E = [-.5, 0, -.5], F = [.5, 0, -.5], G = [.5, 1, 0], H = [-.5, 1, 0];
        // Front slope, back slope, left gable and right gable, wound outward.
        const tris = [
          A, B, C, A, C, D,
          E, H, G, E, G, F,
          E, D, H, E, A, D,
          F, G, B, F, B, C
        ];
        const gg = new THREE.BufferGeometry();
        gg.setAttribute('position', new THREE.Float32BufferAttribute(tris.flat(), 3));
        gg.computeVertexNormals();
        const gmesh = new THREE.InstancedMesh(gg, gableMat, roofs.length);
        roofs.forEach((r, i) => {
          dummy.position.set(r.x, r.y, r.z);
          dummy.rotation.set(0, r.ry, 0);
          dummy.scale.set(r.sx, r.sy, r.sz);
          dummy.updateMatrix();
          gmesh.setMatrixAt(i, dummy.matrix);
        });
        gmesh.instanceMatrix.needsUpdate = true;
        gmesh.castShadow = true;
        gmesh.receiveShadow = true;
        gmesh.frustumCulled = false;
        gmesh.name = 'v9-context-gable-roofs';
        scene.add(gmesh);
      }
      if (tanks.length) {
        const tg = new THREE.CylinderGeometry(1, 1, 1, 14);
        const tmesh = new THREE.InstancedMesh(tg, tankMat, tanks.length);
        tanks.forEach((r, i) => {
          dummy.position.set(r.x, r.y, r.z);
          dummy.rotation.set(0, 0, 0);
          dummy.scale.set(r.r, r.h, r.r);
          dummy.updateMatrix();
          tmesh.setMatrixAt(i, dummy.matrix);
        });
        tmesh.instanceMatrix.needsUpdate = true;
        tmesh.castShadow = true;
        tmesh.receiveShadow = true;
        tmesh.frustumCulled = false;
        tmesh.name = 'v9-context-roof-tanks';
        scene.add(tmesh);
      }
    }

    function buildMapBases() {
      mapBaseMini = document.createElement('canvas');
      mapBaseMini.width = 360;
      mapBaseMini.height = 360;
      drawMapBase(mapBaseMini, false);
      mapBaseBig = document.createElement('canvas');
      mapBaseBig.width = 900;
      mapBaseBig.height = 760;
      drawMapBase(mapBaseBig, true);
    }

    function drawMiniMap(force) {
      const now = performance.now();
      if (!force && now - lastMiniDraw < 115) return;
      lastMiniDraw = now;
      const c = $('minimapCanvas');
      if (!c || !mapBaseMini) return;
      const ctx = c.getContext('2d');
      ctx.clearRect(0, 0, c.width, c.height);
      ctx.drawImage(mapBaseMini, 0, 0);
      drawPlayerOnMap(ctx, mapTransform(c.width, c.height), c.width, c.height);
    }

    function drawBigMap() {
      const c = $('bigMap');
      if (!c || !mapBaseBig) return;
      const ctx = c.getContext('2d');
      ctx.clearRect(0, 0, c.width, c.height);
      ctx.drawImage(mapBaseBig, 0, 0);
      bigMapTransform = mapTransform(c.width, c.height);
      drawPlayerOnMap(ctx, bigMapTransform, c.width, c.height);
    }

    // -------------------------------------------------------------------------
    // UI references and helper functions
    // -------------------------------------------------------------------------
    const dom = {
      loader: $('loader'),
      landing: $('landing'),
      topbar: $('topbar'),
      hud: $('hud'),
      tourBar: $('tourBar'),
      infoPanel: $('infoPanel'),
      infoContent: $('infoContent'),
      hotspots: $('hotspots'),
      locationName: $('locationName'),
      locationAlt: $('locationAlt'),
      minimap: $('minimap'),
      hintsWalk: $('hintsWalk'),
      hintsFly: $('hintsFly'),
      flightToggle: $('flightToggle'),
      flightLabel: $('flightLabel'),
      actionPad: $('actionPad'),
      jumpBtn: $('jumpBtn'),
      flyUpBtn: $('flyUpBtn'),
      flyDownBtn: $('flyDownBtn'),
      stick: $('stick'),
      stickKnob: $('stickKnob'),
      toast: $('toast'),
      fader: $('fader'),
      mapModal: $('mapModal'),
      helpModal: $('helpModal'),
      aboutModal: $('aboutModal'),
      mapList: $('mapList'),
      viewLabel: $('viewLabel'),
      viewIcon: $('viewIcon'),
      themeLabel: $('themeLabel'),
      themeIcon: $('themeIcon'),
      themeToggle: $('themeToggle'),
      tourBtn: $('tourBtn'),
      tourBtnLabel: $('tourBtnLabel'),
      tourIndex: $('tourIndex'),
      tourName: $('tourName'),
      tourFill: $('tourFill'),
      tourPauseLabel: $('tourPauseLabel'),
      tourPauseIcon: $('tourPauseIcon'),
    };

    function showToast(text, ms = 2200) {
      if (!dom.toast) return;
      dom.toast.textContent = text;
      dom.toast.classList.add('is-visible');
      clearTimeout(showToast._t);
      showToast._t = setTimeout(() => {
        dom.toast.classList.remove('is-visible');
      }, ms);
    }

    function makeHotspots() {
      for (const poi of POIS) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'hotspot is-hidden';
        b.dataset.poi = poi.id;
        const desc = poi.id === 'countdown' ? '介绍与动态倒计时' : '查看介绍';
        b.setAttribute('aria-label', `${poi.name}，${desc}`);
        const dot = document.createElement('span');
        dot.className = 'hotspot__dot';
        dot.textContent = poi.num.replace(/^0/, '');
        const label = document.createElement('span');
        label.className = 'hotspot__label';
        label.textContent = poi.name;
        b.append(dot, label);
        b.addEventListener('click', (e) => {
          e.stopPropagation();
          openInfo(poi);
        });
        dom.hotspots.appendChild(b);
        hotspotEls.set(poi.id, b);
      }
    }

    function setActiveHotspot(id) {
      for (const [pid, el] of hotspotEls) {
        el.classList.toggle('is-active', pid === id);
      }
    }

    function poiById(id) {
      return POIS.find((p) => p.id === id) || null;
    }

    function yawTo(x, z, tx, tz) {
      return Math.atan2(-(tx - x), -(tz - z));
    }

    function openInfo(poi) {
      if (!poi || app.mode !== 'walk') return;
      infoPoi = poi;
      app.infoOpen = true;
      dom.infoContent.innerHTML = `
        <div class="info__top">
          <span class="info__cat">${poi.cat}</span>
          <span class="info__num">${poi.num} / ${String(POIS.length).padStart(2, '0')}</span>
        </div>
        <h2>${poi.name}</h2>
        <p class="info__desc">${poi.desc}</p>
        <div class="info__tags">${poi.tags.map((t) => `<span class="info__tag">${t}</span>`).join('')}</div>
        <div class="info__facts">
          ${poi.facts.map((f) => `<div class="info__fact"><span>${f[0]}</span><strong>${f[1]}</strong></div>`).join('')}
        </div>
        <button class="info__go" type="button" data-go="${poi.id}">
          <svg class="icon"><use href="#i-pin"/></svg>
          <span>前往这里</span>
        </button>
        <p class="info__note">这是一个独立制作的非官方概念展示：布局、外观与标识均为艺术化示意，题词与古文在 OCR 后经推测／规范整理，英文多为意译。旧编号（如 04–10 的 dorm、library、apartments）仅保持兼容，不代表原用途。点击“前往这里”可快速抵达当前设计的最佳观赏位置。</p>
      `;
      dom.infoPanel.hidden = false;
      setActiveHotspot(poi.id);
      dom.infoPanel.scrollTop = 0;
    }

    function closeInfo() {
      app.infoOpen = false;
      infoPoi = null;
      if (dom.infoPanel) dom.infoPanel.hidden = true;
      setActiveHotspot(null);
    }

    function openModal(el, trigger) {
      if (!el) return;
      closeInfoIfNeeded();
      if (app.mode === 'tour') { tour.paused = true; updateTourPause(); }
      app.modal = el;
      el.hidden = false;
      app._modalTrigger = trigger || document.activeElement;
      const close = el.querySelector('.modal__close');
      if (close) {
        setTimeout(() => { try { close.focus({ preventScroll: true }); } catch (e) {} }, 30);
      }
      if (el === dom.mapModal) {
        if (!dom.mapList.children.length) buildMapList();
        drawBigMap();
      }
    }

    function closeInfoIfNeeded() {
      if (app.infoOpen) closeInfo();
    }

    function closeModal(el) {
      el = el || app.modal;
      if (!el) return;
      el.hidden = true;
      app.modal = null;
      const trigger = app._modalTrigger;
      app._modalTrigger = null;
      if (trigger && trigger.focus) {
        try { trigger.focus({ preventScroll: true }); } catch (e) {}
      }
    }

    function buildMapList() {
      if (!dom.mapList) return;
      dom.mapList.innerHTML = '<span class="map-list__title">校园名录 · 文化与建筑并列 · 点击前往</span>' + POIS.map((p) => (
        `<button class="map-item" type="button" data-poi="${p.id}"><b>${p.num}</b><span>${p.name}</span></button>`
      )).join('');
    }

    function openMap() {
      if (app.mode !== 'walk' && app.mode !== 'tour') return;
      openModal(dom.mapModal, $('mapBtn') || dom.minimap);
      drawBigMap();
    }

    // -------------------------------------------------------------------------
    // Theme
    // -------------------------------------------------------------------------
    function applyTheme(theme) {
      app.theme = theme;
      const day = theme === 'day';
      const skyMat = skyMesh.material;
      skyMat.map = day ? TEX.skyDay : TEX.skyDusk;
      skyMat.needsUpdate = true;
      scene.background.set(day ? 0xdbe7e4 : 0x5c5b64);
      scene.fog.color.set(day ? 0xdbe7e4 : 0xaa8c7a);
      scene.fog.near = day ? 330 : 300;
      scene.fog.far = day ? 1080 : 980;
      renderer.toneMappingExposure = day ? 1.06 : 0.98;

      hemiLight.color.set(day ? 0xdfeeff : 0xffc79f);
      hemiLight.groundColor.set(day ? 0x7b8562 : 0x584c48);
      hemiLight.intensity = day ? 1.15 : 0.82;
      ambientLight.color.set(day ? 0xffffff : 0xe4d2c2);
      ambientLight.intensity = day ? 0.16 : 0.38;

      sunLight.color.set(day ? 0xfff1d5 : 0xffa268);
      sunLight.intensity = day ? 2.85 : 2.05;
      sunLight.position.set(day ? -120 : -235, day ? 170 : 82, day ? 115 : 150);
      sunLight.target.position.set(-5, 0, 0);
      fillLight.color.set(day ? 0xa9c7f0 : 0x7587ba);
      fillLight.intensity = day ? 0.45 : 0.38;

      for (let i = 0; i < 3; i++) {
        const mat = MAT.window[i];
        if (day) {
          mat.map = TEX.windowDay;
          mat.emissiveMap = null;
          mat.emissive.setHex(0x000000);
          mat.emissiveIntensity = 0;
        } else {
          mat.map = i === 0 ? TEX.windowDuskBright : i === 1 ? TEX.windowDuskDim : TEX.windowDuskOff;
          mat.emissiveMap = i === 0 ? TEX.windowDuskBright : i === 1 ? TEX.windowDuskDim : TEX.windowDuskOff;
          mat.emissive.setHex(i === 0 ? 0xffc77b : i === 1 ? 0xd6934d : 0x000000);
          mat.emissiveIntensity = i === 0 ? 0.52 : i === 1 ? 0.28 : 0;
        }
        mat.needsUpdate = true;
      }
      for (const mat of glassFeatures) {
        mat.map = day ? TEX.atriumDay : TEX.atriumDusk;
        mat.emissiveMap = day ? null : TEX.atriumDusk;
        mat.emissive.setHex(day ? 0x000000 : 0xffc278);
        mat.emissiveIntensity = day ? 0 : 0.32;
        mat.needsUpdate = true;
      }
      MAT.lampGlobe.emissiveIntensity = day ? 0.08 : 1.65;
      MAT.lampGlobe.color.setHex(day ? 0xfff2d1 : 0xffe2a7);
      for (const g of lampGlows) {
        g.material.opacity = day ? 0 : 0.86;
      }
      if (animated.stars) animated.stars.material.opacity = day ? 0 : 0.82;
      if (animated.sun) {
        animated.sun.material.opacity = day ? 0 : 0.78;
        animated.sun.position.set(day ? -430 : -430, day ? 150 : 110, day ? 40 : -120);
      }
      for (const c of cloudSprites) {
        c.sprite.material.color.setHex(day ? 0xffffff : 0xffc29d);
        c.sprite.material.opacity = day ? 0.64 : 0.38;
      }
      dom.themeLabel.textContent = day ? '黄昏' : '日间';
      dom.themeIcon.setAttribute('href', day ? '#i-moon' : '#i-sun');
      dom.themeToggle.setAttribute('aria-label', day ? '切换到黄昏' : '切换到日间');
    }

    // -------------------------------------------------------------------------
    // Camera / player
    // -------------------------------------------------------------------------
    function landingPose(time) {
      const a = Math.sin(time * 0.045) * 0.20;
      const radius = 330;
      return {
        pos: new THREE.Vector3(18 + Math.sin(a) * radius, 158 + Math.sin(time * 0.08) * 2.0, 85 + Math.cos(a) * radius),
        target: new THREE.Vector3(0, 8, 8)
      };
    }

    function cameraBlockedAt(x, y, z) {
      for (const c of colliders) {
        if (y < c.h + 0.15 && x > c.x0 - 0.18 && x < c.x1 + 0.18 && z > c.z0 - 0.18 && z < c.z1 + 0.18) return true;
      }
      for (const c of circleColliders) {
        if (y < c.h + 0.15 && (x - c.x) * (x - c.x) + (z - c.z) * (z - c.z) < (c.r + 0.15) * (c.r + 0.15)) return true;
      }
      return false;
    }

    function playerBlockedAt(x, z) {
      const r = 0.46;
      if (x < WALK_BOUNDS.minX || x > WALK_BOUNDS.maxX || z < WALK_BOUNDS.minZ || z > WALK_BOUNDS.maxZ) return true;
      for (const c of colliders) {
        if (x > c.x0 - r && x < c.x1 + r && z > c.z0 - r && z < c.z1 + r) return true;
      }
      for (const c of circleColliders) {
        const rr = c.r + r;
        if ((x - c.x) * (x - c.x) + (z - c.z) * (z - c.z) < rr * rr) return true;
      }
      return false;
    }

    function flightBlockedAt(x, z, y) {
      const r = 0.46;
      if (x < WALK_BOUNDS.minX || x > WALK_BOUNDS.maxX || z < WALK_BOUNDS.minZ || z > WALK_BOUNDS.maxZ) return true;
      for (const c of colliders) {
        if (y < c.h + 0.18 && x > c.x0 - r && x < c.x1 + r && z > c.z0 - r && z < c.z1 + r) return true;
      }
      for (const c of circleColliders) {
        if (y < c.h + 0.18) {
          const rr = c.r + r;
          if ((x - c.x) * (x - c.x) + (z - c.z) * (z - c.z) < rr * rr) return true;
        }
      }
      return false;
    }

    function findLandingSpot(x, z) {
      if (!playerBlockedAt(x, z)) return { x, z };
      for (let radius = 1.4; radius <= 72; radius += 1.4) {
        const count = Math.max(8, Math.ceil((TAU * radius) / 2.8));
        for (let i = 0; i < count; i++) {
          const a = (i / count) * TAU;
          const nx = x + Math.cos(a) * radius;
          const nz = z + Math.sin(a) * radius;
          if (!playerBlockedAt(nx, nz)) return { x: nx, z: nz };
        }
      }
      return { x: START.x, z: START.z };
    }

    function walkPose() {
      const dir = new THREE.Vector3(
        -Math.sin(player.yaw) * Math.cos(player.pitch),
        Math.sin(player.pitch),
        -Math.cos(player.yaw) * Math.cos(player.pitch)
      );
      if (app.firstPerson) {
        const bob = app.walking && !REDUCED ? Math.sin(player.walkPhase * 2) * 0.018 * clamp(player.speed / 5, 0, 1) : 0;
        const pos = new THREE.Vector3(player.x, player.y + 1.66 + bob, player.z);
        return { pos, target: pos.clone().addScaledVector(dir, 12) };
      }
      const pivot = new THREE.Vector3(player.x, player.y + 1.48, player.z);
      let dist = player.camDist;
      const steps = 18;
      let hit = dist;
      for (let i = 1; i <= steps; i++) {
        const t = (i / steps) * dist;
        const p = pivot.clone().addScaledVector(dir, -t);
        if (cameraBlockedAt(p.x, p.y, p.z)) { hit = Math.max(0.85, t - 0.35); break; }
      }
      dist = hit;
      const pos = pivot.clone().addScaledVector(dir, -dist);
      if (pos.y < 0.55) pos.y = 0.55;
      return { pos, target: pivot };
    }

    function applyPose(pose) {
      camera.position.copy(pose.pos);
      camera.lookAt(pose.target);
      cameraTarget.copy(pose.target);
      currentPose.pos.copy(pose.pos);
      currentPose.target.copy(pose.target);
    }

    function updatePlayer(dt) {
      const blockedUi = app.modal || app.mode !== 'walk';

      // Smooth takeoff and landing between ground and flight altitude.
      if (app.flyTween) {
        const tween = app.flyTween;
        tween.t += dt;
        const raw = REDUCED ? 1 : clamp(tween.t / tween.dur, 0, 1);
        const e = smoothstep(raw);
        player.y = lerp(tween.fromY, tween.phase === 'takeoff' ? tween.toY : 0, e);
        player.vx = 0; player.vz = 0; player.vy = 0; player.speed = 0;
        app.walking = false;
        if (raw >= 1) {
          if (tween.phase === 'landing') {
            player.y = 0;
            player.grounded = true;
            app.flying = false;
            app.flyTween = null;
            updateFlightUI();
            startHintTimer();
            showToast('已落地，继续漫游', 1500);
          } else {
            player.grounded = false;
            app.flyTween = null;
          }
        }
        updateAvatar(dt);
        return;
      }

      let ix = 0, iz = 0;
      if (!blockedUi) {
        if (keys.has('KeyW') || keys.has('ArrowUp')) iz += 1;
        if (keys.has('KeyS') || keys.has('ArrowDown')) iz -= 1;
        if (keys.has('KeyD') || keys.has('ArrowRight')) ix += 1;
        if (keys.has('KeyA') || keys.has('ArrowLeft')) ix -= 1;
        if (stickInput.active) {
          ix += stickInput.x;
          iz += -stickInput.y;
        }
      }
      let mag = Math.hypot(ix, iz);
      if (mag > 1) { ix /= mag; iz /= mag; mag = 1; }
      const running = keys.has('ShiftLeft') || keys.has('ShiftRight');
      const maxSpeed = app.flying
        ? (running ? MOVE.flyBoost : MOVE.flySpeed)
        : (running ? 8.3 : 5.15);
      const fx = -Math.sin(player.yaw), fz = -Math.cos(player.yaw);
      const rx = Math.cos(player.yaw), rz = -Math.sin(player.yaw);
      const tvx = (fx * iz + rx * ix) * maxSpeed;
      const tvz = (fz * iz + rz * ix) * maxSpeed;
      const smoothing = 1 - Math.exp(-(mag > 0.02 ? 11 : 7) * dt);
      player.vx = lerp(player.vx, tvx, smoothing);
      player.vz = lerp(player.vz, tvz, smoothing);
      if (Math.abs(player.vx) < 0.015) player.vx = 0;
      if (Math.abs(player.vz) < 0.015) player.vz = 0;

      const dx = player.vx * dt;
      const dz = player.vz * dt;
      const substeps = Math.max(1, Math.ceil(Math.hypot(dx, dz) / 0.25));
      for (let s = 0; s < substeps; s++) {
        const nx = player.x + dx / substeps;
        if (!(app.flying ? flightBlockedAt(nx, player.z, player.y) : playerBlockedAt(nx, player.z))) player.x = nx;
        else player.vx = 0;
        const nz = player.z + dz / substeps;
        if (!(app.flying ? flightBlockedAt(player.x, nz, player.y) : playerBlockedAt(player.x, nz))) player.z = nz;
        else player.vz = 0;
      }
      player.x = clamp(player.x, WALK_BOUNDS.minX, WALK_BOUNDS.maxX);
      player.z = clamp(player.z, WALK_BOUNDS.minZ, WALK_BOUNDS.maxZ);
      player.speed = Math.hypot(player.vx, player.vz);

      if (app.flying) {
        let vertical = 0;
        if (!blockedUi) {
          if (keys.has('Space')) vertical += 1;
          if (keys.has('KeyC')) vertical -= 1;
          if (flightInput.up) vertical += 1;
          if (flightInput.down) vertical -= 1;
        }
        const climbSpeed = running ? MOVE.climbBoost : MOVE.climbSpeed;
        const targetVy = clamp(vertical, -1, 1) * climbSpeed;
        player.vy = lerp(player.vy, targetVy, 1 - Math.exp(-8 * dt));
        if (Math.abs(player.vy) < 0.02) player.vy = 0;
        const ny = clamp(player.y + player.vy * dt, MOVE.minFly, MOVE.maxFly);
        if (!flightBlockedAt(player.x, player.z, ny)) player.y = ny;
        else player.vy = 0;
        player.grounded = false;
        app.walking = false;
      } else {
        if (!player.grounded) {
          player.vy -= MOVE.gravity * dt;
          player.y += player.vy * dt;
          if (player.y <= 0) {
            player.y = 0;
            player.vy = 0;
            player.grounded = true;
          }
        } else if (player.y !== 0) {
          player.y = 0;
          player.vy = 0;
        }
        app.walking = player.grounded && player.speed > 0.25 && !blockedUi;
      }

      if (player.speed > 0.35) {
        const targetFacing = Math.atan2(player.vx, player.vz);
        player.facing = lerpAngle(player.facing, targetFacing, 1 - Math.exp(-13 * dt));
      }
      if (app.walking) {
        player.walkPhase += dt * (player.speed * 1.7 + 2.6);
      } else {
        // settle limbs when idle or airborne
        player.walkPhase += dt * 0.7;
      }
      updateAvatar(dt);
    }

    function tryJump() {
      if (app.mode !== 'walk' || app.modal || app.flying || app.flyTween) return;
      if (!player.grounded) return;
      player.vy = MOVE.jumpSpeed;
      player.grounded = false;
      hideHints();
    }

    function updateFlightUI() {
      document.body.classList.toggle('is-flying', app.flying);
      if (dom.flightToggle) {
        dom.flightToggle.setAttribute('aria-pressed', app.flying ? 'true' : 'false');
        dom.flightToggle.setAttribute('aria-label', app.flying ? '结束飞行并落地' : '进入飞行模式');
        dom.flightToggle.title = app.flying ? '结束飞行并落地（F）' : '进入飞行模式（F）';
      }
      if (dom.flightLabel) dom.flightLabel.textContent = app.flying ? '落地' : '飞行';
      if (dom.jumpBtn) dom.jumpBtn.hidden = app.flying;
      if (dom.flyUpBtn) dom.flyUpBtn.hidden = !app.flying;
      if (dom.flyDownBtn) dom.flyDownBtn.hidden = !app.flying;
      if (dom.hintsWalk) dom.hintsWalk.hidden = app.flying;
      if (dom.hintsFly) dom.hintsFly.hidden = !app.flying;
      if (dom.locationAlt) dom.locationAlt.hidden = !app.flying;
    }

    function beginTakeoff() {
      if (app.mode !== 'walk' || app.flying || app.flyTween) return;
      clearInput();
      app.flying = true;
      player.grounded = false;
      player.vx = 0;
      player.vz = 0;
      player.vy = 0;
      player.speed = 0;
      app.flyTween = {
        phase: 'takeoff',
        t: 0,
        dur: REDUCED ? 0.2 : 0.9,
        fromY: player.y,
        toY: Math.max(player.y + 2.8, 4.3)
      };
      updateFlightUI();
      startHintTimer();
      showToast(COARSE ? '右侧按钮升降 · 摇杆平移' : '空格上升 · C 下降 · Shift 加速', 3200);
    }

    function requestLanding() {
      if (!app.flying || app.flyTween || app.mode !== 'walk') return;
      clearInput();
      if (playerBlockedAt(player.x, player.z)) {
        beginFlightFadeLanding();
        return;
      }
      player.vx = 0;
      player.vz = 0;
      player.vy = 0;
      app.flyTween = {
        phase: 'landing',
        t: 0,
        dur: REDUCED ? 0.2 : 0.8,
        fromY: player.y,
        toY: 0
      };
      showToast('正在降落', 900);
    }

    function beginFlightFadeLanding() {
      const spot = findLandingSpot(player.x, player.z);
      clearInput();
      app.mode = 'teleport';
      dom.fader.classList.add('is-on');
      window.setTimeout(() => {
        player.x = spot.x;
        player.z = spot.z;
        player.y = 0;
        player.vy = 0;
        player.vx = 0;
        player.vz = 0;
        player.speed = 0;
        player.grounded = true;
        app.flying = false;
        app.flyTween = null;
        updateFlightUI();
        applyPose(walkPose());
        updateHotspots(performance.now(), true);
        updateLocation(performance.now(), true);
        drawMiniMap(true);
        window.setTimeout(() => {
          dom.fader.classList.remove('is-on');
          window.setTimeout(() => {
            app.mode = 'walk';
            startHintTimer();
            showToast('已降落在就近空地', 1800);
          }, 280);
        }, 90);
      }, 260);
    }

    function endFlightInstant() {
      if (!app.flying && !app.flyTween && player.grounded && player.y === 0) return;
      clearInput();
      if (playerBlockedAt(player.x, player.z)) {
        const spot = findLandingSpot(player.x, player.z);
        player.x = spot.x;
        player.z = spot.z;
      }
      player.y = 0;
      player.vy = 0;
      player.vx = 0;
      player.vz = 0;
      player.speed = 0;
      player.grounded = true;
      app.flying = false;
      app.flyTween = null;
      updateFlightUI();
    }

    function toggleFlight() {
      if (app.mode !== 'walk') {
        if (app.mode === 'tour') showToast('请先退出自动导览', 1500);
        return;
      }
      if (app.flyTween) return;
      if (app.infoOpen) closeInfo();
      if (app.flying) requestLanding();
      else beginTakeoff();
    }

    function lerpAngle(a, b, t) {
      let d = ((b - a + PI) % TAU + TAU) % TAU - PI;
      return a + d * t;
    }

    function walkFovTarget() {
      const portrait = window.innerWidth / Math.max(1, window.innerHeight) < 0.8;
      return (app.firstPerson ? 60 : 56) + (app.flying ? 5 : 0) + (portrait ? 8 : 0);
    }

    function updateAvatar(dt) {
      if (!avatar.group) return;
      const visible = !app.firstPerson && !app.infoOpen && (app.mode === 'walk' || app.mode === 'teleport' || app.mode === 'intro');
      avatar.group.visible = visible;
      const time = performance.now() * 0.001;
      const hover = app.flying ? Math.sin(time * 2.2) * 0.035 : 0;
      avatar.group.position.set(player.x, player.y + hover, player.z);
      avatar.group.rotation.y = player.facing;
      const moving = app.mode === 'walk' && app.grounded && player.speed > 0.2;
      const airborne = !app.flying && !player.grounded && app.mode === 'walk';
      const amp = moving ? clamp(player.speed / 5.1, 0, 1) * 0.72 : 0;
      const swing = moving ? Math.sin(player.walkPhase) * amp : 0;
      const k = 1 - Math.exp(-14 * dt);

      let legL, legR, armL, armR;
      if (app.flying) {
        legL = 0.28;
        legR = 0.28;
        armL = -0.15;
        armR = -0.15;
      } else if (airborne) {
        legL = 0.36;
        legR = -0.28;
        armL = -0.36;
        armR = 0.36;
      } else {
        legL = swing;
        legR = -swing;
        armL = -swing * 0.72;
        armR = swing * 0.72;
      }
      avatar.legL.rotation.x = lerp(avatar.legL.rotation.x, legL, k);
      avatar.legR.rotation.x = lerp(avatar.legR.rotation.x, legR, k);
      avatar.armL.rotation.x = lerp(avatar.armL.rotation.x, armL, k);
      avatar.armR.rotation.x = lerp(avatar.armR.rotation.x, armR, k);
      const armZL = app.flying ? -0.55 : 0.06;
      const armZR = app.flying ? 0.55 : -0.06;
      avatar.armL.rotation.z = lerp(avatar.armL.rotation.z, armZL, k);
      avatar.armR.rotation.z = lerp(avatar.armR.rotation.z, armZR, k);
      avatar.body.position.y = lerp(avatar.body.position.y, moving ? Math.abs(Math.sin(player.walkPhase * 2)) * 0.025 : 0, k);

      if (avatar.flames && avatar.flames.length) {
        avatar.flames.forEach((flame, i) => {
          flame.visible = app.flying;
          if (app.flying) {
            const pulse = 0.86 + Math.sin(time * 16 + i * 1.9) * 0.16;
            flame.scale.set(0.9, pulse, 0.9);
            flame.material.opacity = 0.72 + Math.sin(time * 20 + i * 1.3) * 0.12;
          }
        });
      }
    }

    function updateHotspots(now, force) {
      if (!force && now - lastHotspot < 100) return;
      lastHotspot = now;
      if (app.mode !== 'walk' || !hotspotEls.size) {
        for (const el of hotspotEls.values()) el.classList.add('is-hidden');
        return;
      }
      const W = window.innerWidth, H = window.innerHeight;
      for (const poi of POIS) {
        const el = hotspotEls.get(poi.id);
        if (!el) continue;
        const anchor = new THREE.Vector3(...poi.anchor);
        const dist = camera.position.distanceTo(anchor);
        const projected = anchor.clone().project(camera);
        let visible = projected.z < 1 && projected.x > -1.06 && projected.x < 1.06 && projected.y > -1.06 && projected.y < 1.06 && dist < 115;
        if (visible) {
          // Simple occlusion test against buildings and large objects
          const cam = camera.position;
          const steps = 14;
          for (let i = 2; i < steps; i++) {
            const t = i / steps;
            const x = lerp(cam.x, anchor.x, t);
            const y = lerp(cam.y, anchor.y, t);
            const z = lerp(cam.z, anchor.z, t);
            if (cameraBlockedAt(x, y, z)) { visible = false; break; }
          }
        }
        if (visible && infoPoi && infoPoi.id === poi.id) visible = true;
        if (visible) {
          const x = (projected.x * 0.5 + 0.5) * W;
          const y = (-projected.y * 0.5 + 0.5) * H;
          el.style.left = `${x.toFixed(1)}px`;
          el.style.top = `${y.toFixed(1)}px`;
        }
        el.classList.toggle('is-hidden', !visible);
        el.style.opacity = visible ? String(clamp((118 - dist) / 52, 0.28, 1)) : '';
      }
    }

    function nearestPoi(maxDist) {
      let best = null, bd = Infinity;
      for (const p of POIS) {
        const d = Math.hypot(player.x - p.view.x, player.z - p.view.z);
        if (d < bd) { bd = d; best = p; }
      }
      if (best && bd <= (maxDist || 40)) return best;
      return null;
    }

    function updateLocation(now, force) {
      if (!force && now - lastLocation < 220) return;
      lastLocation = now;
      if (!dom.locationName) return;
      const p = nearestPoi(34);
      dom.locationName.textContent = p ? (p.id === 'gate' ? '南大门' : p.name) : '校园步道';
      if (dom.locationAlt) {
        dom.locationAlt.hidden = !app.flying;
        if (app.flying) dom.locationAlt.textContent = `${Math.max(0, Math.round(player.y))}m`;
      }
    }

    // -------------------------------------------------------------------------
    // Input
    // -------------------------------------------------------------------------
    function clearInput() {
      keys.clear();
      flightInput.up = false;
      flightInput.down = false;
      stickInput.active = false;
      stickInput.x = 0;
      stickInput.y = 0;
      stickInput.pointerId = null;
      if (dom.stickKnob) dom.stickKnob.style.transform = 'translate(-50%,-50%)';
      dragging = null;
    }

    function bindEvents() {
      window.addEventListener('resize', onResize);
      document.addEventListener('visibilitychange', () => { if (document.hidden) clearInput(); });
      window.addEventListener('blur', clearInput);

      $('enterBtn').addEventListener('click', () => startWalk());
      $('tourLandingBtn').addEventListener('click', () => startTour());
      $('aboutBtn').addEventListener('click', (e) => openModal(dom.aboutModal, e.currentTarget));

      $('tourBtn').addEventListener('click', () => {
        if (app.mode === 'tour') exitTour();
        else startTour();
      });
      $('mapBtn').addEventListener('click', openMap);
      dom.minimap.addEventListener('click', openMap);
      $('flightToggle').addEventListener('click', toggleFlight);
      if (dom.jumpBtn) {
        dom.jumpBtn.addEventListener('pointerdown', (e) => {
          e.preventDefault();
          tryJump();
        });
        dom.jumpBtn.addEventListener('click', (e) => {
          e.preventDefault();
          tryJump();
        });
      }
      const bindFlyHold = (btn, key) => {
        if (!btn) return;
        const start = (e) => {
          if (app.mode !== 'walk' || app.modal || !app.flying) return;
          e.preventDefault();
          flightInput[key] = true;
          try { btn.setPointerCapture(e.pointerId); } catch (err) {}
          hideHints();
        };
        const end = () => { flightInput[key] = false; };
        btn.addEventListener('pointerdown', start);
        btn.addEventListener('pointerup', end);
        btn.addEventListener('pointercancel', end);
        btn.addEventListener('lostpointercapture', end);
        btn.addEventListener('contextmenu', (e) => e.preventDefault());
      };
      bindFlyHold(dom.flyUpBtn, 'up');
      bindFlyHold(dom.flyDownBtn, 'down');
      $('viewToggle').addEventListener('click', toggleView);
      $('themeToggle').addEventListener('click', () => {
        applyTheme(app.theme === 'day' ? 'dusk' : 'day');
        showToast(app.theme === 'day' ? '已切换为日间' : '已切换为黄昏');
      });
      $('helpBtn').addEventListener('click', (e) => openModal(dom.helpModal, e.currentTarget));
      $('infoClose').addEventListener('click', closeInfo);
      $('tourPrev').addEventListener('click', () => stepTour(-1));
      $('tourNext').addEventListener('click', () => stepTour(1));
      $('tourPause').addEventListener('click', toggleTourPause);
      $('tourExit').addEventListener('click', () => exitTour());

      // Info action delegation
      dom.infoContent.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-go]');
        if (!btn) return;
        const poi = poiById(btn.getAttribute('data-go'));
        if (poi) travelTo(poi);
      });

      // Map list delegation
      dom.mapList.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-poi]');
        if (!btn) return;
        const poi = poiById(btn.getAttribute('data-poi'));
        const wasTour = app.mode === 'tour';
        closeModal(dom.mapModal);
        if (poi) {
          if (wasTour) exitTour(true);
          travelTo(poi);
        }
      });

      // Modal click-outside and close buttons
      for (const modal of document.querySelectorAll('.modal')) {
        modal.addEventListener('click', (e) => {
          if (e.target === modal) closeModal(modal);
        });
        modal.querySelectorAll('.modal__close').forEach((b) => {
          b.addEventListener('click', () => closeModal(modal));
        });
      }
      $('helpAboutBtn').addEventListener('click', () => {
        closeModal(dom.helpModal);
        openModal(dom.aboutModal, $('helpBtn'));
      });

      // Map click
      const bigMap = $('bigMap');
      bigMap.addEventListener('click', (e) => {
        if (!bigMapTransform) return;
        const rect = bigMap.getBoundingClientRect();
        const x = (e.clientX - rect.left) / rect.width * bigMap.width;
        const y = (e.clientY - rect.top) / rect.height * bigMap.height;
        const wx = (x - bigMapTransform.ox) / bigMapTransform.s;
        const wz = (y - bigMapTransform.oy) / bigMapTransform.s;
        let best = null, bd = Infinity;
        for (const p of POIS) {
          const d = Math.hypot(p.map[0] - wx, p.map[1] - wz);
          if (d < bd) { bd = d; best = p; }
        }
        if (best && bd < 8.5) {
          const wasTour = app.mode === 'tour';
          closeModal(dom.mapModal);
          if (wasTour) exitTour(true);
          travelTo(best);
        } else {
          showToast('请点击地图上的编号位置', 1500);
        }
      });

      // Canvas dragging to look
      const canvasEl = $('world');
      canvasEl.addEventListener('contextmenu', (e) => e.preventDefault());
      canvasEl.addEventListener('pointerdown', (e) => {
        if (app.mode !== 'walk' || app.modal) return;
        if (e.button !== undefined && e.button !== 0) return;
        dragging = { id: e.pointerId, x: e.clientX, y: e.clientY };
        try { canvasEl.setPointerCapture(e.pointerId); } catch (err) {}
        canvasEl.style.cursor = 'grabbing';
        hideHints();
        e.preventDefault();
      });
      canvasEl.addEventListener('pointermove', (e) => {
        if (!dragging || e.pointerId !== dragging.id) return;
        const dx = e.clientX - dragging.x;
        const dy = e.clientY - dragging.y;
        dragging.x = e.clientX;
        dragging.y = e.clientY;
        const sens = e.pointerType === 'touch' ? 0.0042 : 0.0027;
        player.yaw -= dx * sens;
        player.pitch = clamp(player.pitch - dy * sens, -0.98, 0.62);
        e.preventDefault();
      });
      const endDrag = (e) => {
        if (!dragging || (e && e.pointerId !== dragging.id)) return;
        dragging = null;
        canvasEl.style.cursor = 'grab';
      };
      canvasEl.addEventListener('pointerup', endDrag);
      canvasEl.addEventListener('pointercancel', endDrag);
      canvasEl.addEventListener('lostpointercapture', endDrag);

      canvasEl.addEventListener('wheel', (e) => {
        if (app.mode !== 'walk' || app.modal) return;
        e.preventDefault();
        if (app.firstPerson) return;
        player.camDist = clamp(player.camDist + e.deltaY * 0.0035, 3.3, 10.5);
      }, { passive: false });

      // Joystick
      const stick = dom.stick;
      const startStick = (e) => {
        if (app.mode !== 'walk' || app.modal) return;
        e.preventDefault();
        stickInput.active = true;
        stickInput.pointerId = e.pointerId;
        try { stick.setPointerCapture(e.pointerId); } catch (err) {}
        updateStickFromEvent(e);
        hideHints();
      };
      const moveStick = (e) => {
        if (!stickInput.active || e.pointerId !== stickInput.pointerId) return;
        e.preventDefault();
        updateStickFromEvent(e);
      };
      const endStick = (e) => {
        if (!stickInput.active || e.pointerId !== stickInput.pointerId) return;
        stickInput.active = false;
        stickInput.pointerId = null;
        stickInput.x = 0;
        stickInput.y = 0;
        if (dom.stickKnob) dom.stickKnob.style.transform = 'translate(-50%,-50%)';
      };
      stick.addEventListener('pointerdown', startStick);
      stick.addEventListener('pointermove', moveStick);
      stick.addEventListener('pointerup', endStick);
      stick.addEventListener('pointercancel', endStick);
      stick.addEventListener('lostpointercapture', endStick);

      // Keyboard
      window.addEventListener('keydown', (e) => {
        if (e.ctrlKey || e.metaKey || e.altKey) return;
        const code = e.code;
        if (code === 'Escape') {
          e.preventDefault();
          if (app.modal) closeModal();
          else if (app.infoOpen) closeInfo();
          else if (app.mode === 'tour') exitTour();
          else if (app.mode === 'walk' && app.flying && !app.flyTween) requestLanding();
          else if (app.mode === 'walk') clearInput();
          return;
        }
        if (app.modal) return;
        if (app.mode === 'tour') {
          if (code === 'Space') { e.preventDefault(); toggleTourPause(); }
          else if (code === 'ArrowRight') { e.preventDefault(); stepTour(1); }
          else if (code === 'ArrowLeft') { e.preventDefault(); stepTour(-1); }
          return;
        }
        if (app.mode === 'walk') {
          if (code === 'KeyM') { e.preventDefault(); openMap(); return; }
          if (code === 'KeyV') { e.preventDefault(); toggleView(); return; }
          if (code === 'KeyF') { e.preventDefault(); toggleFlight(); return; }
          if (code === 'KeyT') { e.preventDefault(); applyTheme(app.theme === 'day' ? 'dusk' : 'day'); return; }
          if (code === 'KeyH') { e.preventDefault(); openModal(dom.helpModal, null); return; }
          if (code === 'KeyE') { e.preventDefault(); interactNearest(); return; }
          if (code === 'Space') {
            e.preventDefault();
            if (app.flying) {
              keys.add('Space');
              hideHints();
            } else if (!e.repeat) {
              tryJump();
            }
            return;
          }
          if (code === 'KeyC' && app.flying) {
            e.preventDefault();
            keys.add('KeyC');
            hideHints();
            return;
          }
          if (/^(KeyW|KeyA|KeyS|KeyD|ArrowUp|ArrowDown|ArrowLeft|ArrowRight|ShiftLeft|ShiftRight)$/.test(code)) {
            keys.add(code);
            hideHints();
            if (code.startsWith('Arrow')) e.preventDefault();
          }
        }
      });
      window.addEventListener('keyup', (e) => {
        keys.delete(e.code);
      });
    }

    function updateStickFromEvent(e) {
      const base = dom.stick.querySelector('.stick__base').getBoundingClientRect();
      const cx = base.left + base.width / 2;
      const cy = base.top + base.height / 2;
      const maxR = base.width * 0.34;
      let dx = e.clientX - cx;
      let dy = e.clientY - cy;
      const len = Math.hypot(dx, dy);
      if (len > maxR) {
        dx = dx / len * maxR;
        dy = dy / len * maxR;
      }
      const nx = dx / maxR, ny = dy / maxR;
      const dead = 0.1;
      const mag = Math.hypot(nx, ny);
      if (mag < dead) {
        stickInput.x = 0; stickInput.y = 0;
      } else {
        const scaled = (mag - dead) / (1 - dead);
        stickInput.x = nx / mag * scaled;
        stickInput.y = ny / mag * scaled;
      }
      if (dom.stickKnob) {
        dom.stickKnob.style.transform = `translate(-50%,-50%) translate(${dx}px,${dy}px)`;
      }
    }

    function hideHints() {
      for (const h of [dom.hintsWalk, dom.hintsFly]) {
        if (h && !h.classList.contains('is-quiet')) h.classList.add('is-quiet');
      }
    }

    function interactNearest() {
      const p = nearestPoi(17);
      if (p) openInfo(p);
      else showToast('附近没有可查看的地点', 1400);
    }

    // -------------------------------------------------------------------------
    // Tour
    // -------------------------------------------------------------------------
    const tour = {
      active: false,
      index: 0,
      phase: 'enter',
      t: 0,
      duration: 2.8,
      hold: 0,
      holdDuration: 3.0,
      paused: false,
      from: null,
      to: null,
      nextIndex: 0,
      arc: 5,
      armed: true,
    };

    function keyPose(i) {
      const k = TOUR[(i + TOUR.length) % TOUR.length];
      return {
        pos: new THREE.Vector3(k.pos[0], k.pos[1], k.pos[2]),
        target: new THREE.Vector3(k.target[0], k.target[1], k.target[2])
      };
    }

    function cpFromPose(p) {
      return { pos: p.pos.clone(), target: p.target.clone() };
    }

    function clonePose(p) {
      return { pos: p.pos.clone(), target: p.target.clone() };
    }

    function setTourBar(i) {
      const k = TOUR[(i + TOUR.length) % TOUR.length];
      dom.tourIndex.textContent = `${String(i + 1).padStart(2, '0')} / ${String(TOUR.length).padStart(2, '0')}`;
      dom.tourName.textContent = k.name;
      dom.tourFill.style.width = `${((i + 1) / TOUR.length) * 100}%`;
    }

    function updateTourPause() {
      if (!dom.tourPauseLabel) return;
      dom.tourPauseLabel.textContent = tour.paused ? '继续' : '暂停';
      dom.tourPauseIcon.setAttribute('href', tour.paused ? '#i-play' : '#i-pause');
      const b = $('tourPause');
      if (b) b.setAttribute('aria-label', tour.paused ? '继续导览' : '暂停导览');
    }

    function startTour() {
      if (app.mode === 'tour') return;
      if (app.modal) closeModal();
      hideHints();
      closeInfo();
        if (app.mode === 'landing') {
          dom.landing.classList.add('is-leaving');
          dom.landing.hidden = true;
          dom.topbar.hidden = false;
        }
      if (app.mode === 'intro') {
        // Let the intro's start state be abandoned cleanly.
        app.mode = 'landing';
      }
      if (app.mode === 'walk') endFlightInstant();
      app.mode = 'tour';
      app.enteredOnce = true;
      document.body.classList.add('is-touring');
      document.body.classList.remove('is-walking', 'is-first-person', 'is-flying');
      dom.topbar.hidden = false;
      dom.tourBar.hidden = false;
      dom.hud.hidden = true;
      dom.tourBtn.setAttribute('aria-pressed', 'true');
      dom.tourBtnLabel.textContent = '结束导览';
      dom.tourIndex.textContent = `01 / ${String(TOUR.length).padStart(2, '0')}`;
      dom.tourName.textContent = TOUR[0].name;
      dom.tourFill.style.width = `${100 / TOUR.length}%`;
      tour.active = true;
      tour.index = 0;
      tour.phase = 'enter';
      tour.t = 0;
      tour.duration = REDUCED ? 0.8 : 2.7;
      tour.hold = 0;
      tour.paused = false;
      tour.nextIndex = 0;
      tour.arc = 8;
      tour.from = clonePose(currentPose);
      tour.to = keyPose(0);
      updateTourPause();
      if (avatar.group) avatar.group.visible = false;
      if (dom.infoPanel) dom.infoPanel.hidden = true;
    }

    function stepTour(dir) {
      if (!tour.active) return;
      let targetIdx;
      if (tour.phase === 'move') targetIdx = tour.nextIndex + dir;
      else targetIdx = tour.index + dir;
      targetIdx = ((targetIdx % TOUR.length) + TOUR.length) % TOUR.length;
      beginTourMove(targetIdx, 2.3);
    }

    function beginTourMove(idx, duration) {
      const from = clonePose(currentPose);
      const to = keyPose(idx);
      tour.from = from;
      tour.to = to;
      tour.nextIndex = idx;
      tour.phase = 'move';
      tour.t = 0;
      tour.duration = REDUCED ? 0.7 : duration;
      tour.paused = false;
      // arc based on the current key's arcNext
      tour.arc = TOUR[tour.index] ? TOUR[tour.index].arcNext : 10;
      updateTourPause();
    }

    function toggleTourPause() {
      if (!tour.active) return;
      tour.paused = !tour.paused;
      updateTourPause();
    }

    function exitTour(silent) {
      if (!tour.active) return;
      tour.active = false;
      tour.paused = false;
      app.mode = 'walk';
      app.enteredOnce = true;
      document.body.classList.remove('is-touring');
      document.body.classList.add('is-walking');
      if (app.firstPerson) dom.hud.classList.add('is-first-person');
      dom.tourBar.hidden = true;
      dom.hud.hidden = false;
      dom.topbar.hidden = false;
      dom.tourBtn.setAttribute('aria-pressed', 'false');
      dom.tourBtnLabel.textContent = '自动导览';
      dom.hotspots.querySelectorAll('.hotspot').forEach((el) => el.classList.add('is-hidden'));
      if (avatar.group) avatar.group.visible = !app.firstPerson;
      updateFlightUI();
      updateTourPause();
      updatePlayer(0);
      applyPose(walkPose());
      if (!silent) showToast('已退出自动导览，继续自由漫游');
      lastMiniDraw = 0;
      lastHotspot = 0;
      lastLocation = 0;
      hideHints();
      updateLocation(performance.now(), true);
      drawMiniMap(true);
      player.vx = 0;
      player.vz = 0;
      player.speed = 0;
    }

    function updateTour(dt) {
      if (!tour.active) return;
      if (!tour.paused) {
        tour.t += dt;
      }
      if (tour.phase === 'enter' || tour.phase === 'move') {
        const raw = REDUCED ? 1 : clamp(tour.t / tour.duration, 0, 1);
        const e = easeInOut(raw);
        const pos = tour.from.pos.clone().lerp(tour.to.pos, e);
        pos.y += Math.sin(PI * e) * (tour.phase === 'enter' ? 4 : tour.arc);
        const tgt = tour.from.target.clone().lerp(tour.to.target, e);
        applyPose({ pos, target: tgt });
        if (raw >= 1) {
          if (tour.phase === 'enter') {
            tour.index = 0;
            tour.phase = 'hold';
            tour.hold = 0;
            setTourBar(0);
          } else {
            tour.index = tour.nextIndex;
            tour.phase = 'hold';
            tour.hold = 0;
            setTourBar(tour.index);
          }
        }
      } else if (tour.phase === 'hold') {
        const k = keyPose(tour.index);
        applyPose(k);
        if (!tour.paused) tour.hold += dt;
        if (!tour.paused && tour.hold >= tour.holdDuration) {
          const next = (tour.index + 1) % TOUR.length;
          beginTourMove(next, 2.85);
        }
      }
    }

    // -------------------------------------------------------------------------
    // Start / transitions
    // -------------------------------------------------------------------------
    function startWalk() {
      if (app.mode !== 'landing') return;
      hideHints();
      dom.landing.classList.add('is-leaving');
      dom.topbar.hidden = false;
      app.enteredOnce = true;
      app.mode = 'intro';
      const from = clonePose(currentPose);
      const to = walkPose();
      app.intro = {
        t: 0,
        duration: REDUCED ? 0.8 : 3.25,
        from,
        to
      };
      if (avatar.group) avatar.group.visible = !app.firstPerson;
    }

    function startWalkInstant(poi) {
      dom.landing.classList.add('is-leaving');
      dom.landing.hidden = true;
      dom.topbar.hidden = false;
      app.enteredOnce = true;
      app.mode = 'walk';
      document.body.classList.remove('is-touring');
      document.body.classList.add('is-walking');
      dom.hud.hidden = false;
      dom.tourBar.hidden = true;
      app.flying = false;
      app.flyTween = null;
      if (avatar.group) avatar.group.visible = !app.firstPerson;
      app.walking = false;
      clearInput();
      updateFlightUI();
      if (poi) {
        placeAtPoi(poi, true);
      }
      applyPose(walkPose());
      updateHotspots(performance.now(), true);
      updateLocation(performance.now(), true);
      drawMiniMap(true);
      hideHints();
    }

    function finishIntro() {
      app.mode = 'walk';
      document.body.classList.remove('is-entering');
      document.body.classList.add('is-walking');
      dom.hud.hidden = false;
      app.walking = false;
      clearInput();
      applyPose(walkPose());
      updateHotspots(performance.now(), true);
      updateLocation(performance.now(), true);
      drawMiniMap(true);
      startHintTimer();
      updateFlightUI();
      showToast(COARSE ? '摇杆移动 · 拖动环顾 · 右下跳跃 · 右上可飞行' : '拖动画面环顾四周 · Space 跳跃 · F 飞行', 3200);
    }

    function toggleView() {
      if (app.mode !== 'walk' || app.flyTween) {
        if (app.mode === 'tour') showToast('请先退出自动导览', 1500);
        return;
      }
      app.firstPerson = !app.firstPerson;
      document.body.classList.toggle('is-first-person', app.firstPerson);
      player.pitch = app.firstPerson ? 0.01 : -0.12;
      dom.viewLabel.textContent = app.firstPerson ? '第一人称' : '第三人称';
      dom.viewIcon.setAttribute('href', app.firstPerson ? '#i-walk' : '#i-eye');
      if (avatar.group) avatar.group.visible = !app.firstPerson;
      showToast(app.firstPerson ? '已切换为第一人称' : '已切换为第三人称', 1500);
      hideHints();
    }

    function placeAtPoi(poi, snapInfo) {
      const v = poi.view;
      player.x = v.x;
      player.z = v.z;
      player.y = 0;
      player.vy = 0;
      player.grounded = true;
      player.yaw = yawTo(v.x, v.z, v.tx, v.tz);
      player.pitch = app.firstPerson ? (v.fp !== undefined ? v.fp : 0.01) : v.pitch;
      player.facing = player.yaw + PI;
      player.vx = 0;
      player.vz = 0;
      player.speed = 0;
      app.flying = false;
      app.flyTween = null;
      app.walking = false;
      if (avatar.group) {
        avatar.group.position.set(player.x, 0, player.z);
        avatar.group.rotation.y = player.facing;
      }
      updateFlightUI();
      if (snapInfo) {
        applyPose(walkPose());
      }
    }

    function travelTo(poi) {
      if (!poi) return;
      if (app.mode === 'tour') exitTour(true);
      if (app.mode !== 'walk') return;
      closeInfo();
      if (app.modal) closeModal();
      endFlightInstant();
      app.mode = 'teleport';
      clearInput();
      dom.fader.classList.add('is-on');
      travelTimer = window.setTimeout(() => {
        placeAtPoi(poi, false);
        applyPose(walkPose());
        updateHotspots(performance.now(), true);
        updateLocation(performance.now(), true);
        drawMiniMap(true);
        window.setTimeout(() => {
          dom.fader.classList.remove('is-on');
          window.setTimeout(() => {
            app.mode = 'walk';
            showToast(`已到达 · ${poi.name}`, 1800);
          }, 280);
        }, 90);
      }, 260);
    }

    // -------------------------------------------------------------------------
    // Interaction hints and ambience
    // -------------------------------------------------------------------------
    function startHintTimer() {
      clearTimeout(hintTimer);
      for (const h of [dom.hintsWalk, dom.hintsFly]) {
        if (h) h.classList.remove('is-quiet');
      }
      hintTimer = setTimeout(() => {
        for (const h of [dom.hintsWalk, dom.hintsFly]) {
          if (h) h.classList.add('is-quiet');
        }
      }, 16000);
    }

    // -------------------------------------------------------------------------
    // Loop
    // -------------------------------------------------------------------------
    let lastTime = performance.now();
    let elapsed = 0;
    function loop(now) {
      requestAnimationFrame(loop);
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;
      elapsed += dt;

      if (app.mode === 'landing') {
        app.landingT += dt;
        applyPose(landingPose(app.landingT));
        camera.fov = 46;
        camera.updateProjectionMatrix();
      } else if (app.mode === 'intro') {
        const i = app.intro;
        i.t += dt;
        const raw = REDUCED ? 1 : clamp(i.t / i.duration, 0, 1);
        const e = smootherstep(raw);
        const pos = i.from.pos.clone().lerp(i.to.pos, e);
        // gentle high arc on the approach
        pos.y += Math.sin(PI * e) * 5.2;
        const tgt = i.from.target.clone().lerp(i.to.target, e);
        applyPose({ pos, target: tgt });
        camera.fov = lerp(46, walkFovTarget(), e);
        camera.updateProjectionMatrix();
        if (raw >= 1) finishIntro();
      } else if (app.mode === 'walk') {
        updatePlayer(dt);
        applyPose(walkPose());
        const fovTarget = walkFovTarget();
        if (Math.abs(camera.fov - fovTarget) > 0.05) {
          camera.fov = lerp(camera.fov, fovTarget, 1 - Math.exp(-6 * dt));
          camera.updateProjectionMatrix();
        }
      } else if (app.mode === 'teleport') {
        applyPose(walkPose());
      } else if (app.mode === 'tour') {
        updateTour(dt);
        camera.fov = lerp(camera.fov, 50, 1 - Math.exp(-3 * dt));
        camera.updateProjectionMatrix();
      }

      // Ambient flag wave
      if (animated.flag) {
        const { geo, base } = animated.flag;
        const attr = geo.attributes.position;
        const t = now * 0.001;
        for (let i = 0; i < attr.count; i++) {
          const bx = base[i * 3];
          const by = base[i * 3 + 1];
          const k = clamp(bx / 4.8, 0, 1);
          attr.setZ(i, Math.sin(bx * 2.4 - t * 4.4) * 0.28 * (0.15 + k) + Math.sin(by * 2.4 + t * 2.5) * 0.05 * k);
          attr.setY(i, by + Math.sin(bx * 1.8 - t * 3.2) * 0.025 * k);
        }
        attr.needsUpdate = true;
        geo.computeVertexNormals();
      }

      // Cloud drift
      for (const c of cloudSprites) {
        c.sprite.position.x += c.speed * dt;
        if (c.sprite.position.x > 650) c.sprite.position.x = -650;
      }

      // Keep the live examination board current. The helper repaints only the
      // digit canvas when the local date changes, so this is cheap per frame.
      refreshCultureCountdown(new Date());

      // Map and overlays (walking only)
      if (app.mode === 'walk') {
        updateHotspots(now, false);
        updateLocation(now, false);
        drawMiniMap(false);
      }

      renderer.render(scene, camera);
      if (window.__campusMultiplayer) {
        try { window.__campusMultiplayer.tick(dt, now); } catch (_) {}
      }
    }

    function onResize() {
      const w = window.innerWidth, h = window.innerHeight;
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      lastMiniDraw = 0;
    }

    // -------------------------------------------------------------------------
    // Initialization
    // -------------------------------------------------------------------------
    buildMapBases();
    makeHotspots();
    bindEvents();
    updateFlightUI();
    setTourBar(0);

    // Landing camera base
    applyPose(landingPose(0));
    camera.fov = 46;
    camera.updateProjectionMatrix();

    applyTheme($params.get('theme') === 'dusk' || $params.has('dusk') ? 'dusk' : 'day');
    updateTourPause();

    // Debug / automation surface
    window.__campus = {
      app, player, tour, camera, scene, renderer,
      startWalk, startWalkInstant, startTour, exitTour, travelTo, openInfo, openMap,
      placeAtPoi, applyTheme, finishIntro, toggleFlight, toggleView, tryJump, endFlightInstant,
      gaokaoCountdown, daysToGaokao, refreshCultureCountdown, culture,
      playerBlockedAt, cameraBlockedAt, walkPose, keyPose,
      get POIS() { return POIS; },
      get TOUR() { return TOUR; },
      get colliders() { return colliders; },
      get circleColliders() { return circleColliders; },
      get mapBuildings() { return mapBuildings; }
    };

    lastTime = performance.now();
    requestAnimationFrame(loop);

    const started = performance.now();
    const minLoad = 950;
    const launch = () => {
      const hasQuery = $params.has('walk') || $params.has('tour') || $params.has('poi');
      if (hasQuery) {
        const poi = $params.get('poi') ? poiById($params.get('poi')) : null;
        if ($params.has('tour')) {
          // ensure topbar appears before the loader fades
          dom.landing.classList.add('is-leaving');
          dom.landing.hidden = true;
          startTour();
        } else {
          startWalkInstant(poi);
          if (poi) openInfo(poi);
        }
      }
      dom.loader.classList.add('is-hidden');
      setTimeout(() => { dom.loader.hidden = true; }, hasQuery ? 320 : 850);
      document.body.classList.remove('is-loading');
      app.ready = true;
      if (!hasQuery) {
        app.mode = 'landing';
        dom.landing.classList.remove('is-leaving');
        dom.landing.hidden = false;
        dom.topbar.hidden = true;
        dom.hud.hidden = true;
        dom.tourBar.hidden = true;
      }
      // Hint timer starts once free roam begins.
      if (app.mode === 'walk') startHintTimer();
    };
    const wait = Math.max(0, minLoad - (performance.now() - started));
    setTimeout(launch, wait);
  }
})();
