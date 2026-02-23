export type GoalDisambiguationHint = {
  goal: string;
  positiveCues: string[];
  negativeCues: string[];
};

const GOAL_DISAMBIGUATION_HINTS: GoalDisambiguationHint[] = [
  {
    goal: '不能开机',
    positiveCues: ['按电源键无反应', '无法启动', 'no power', "won't power on", '无提示音/无灯'],
    negativeCues: ['能开机但离线', '能启动但连不上', '仅网络连接失败'],
  },
  {
    goal: '相机/NVR/Home Hub不能被连接',
    positiveCues: ['离线', '无法连接', '无法添加设备', '网络不可达', 'cannot connect'],
    negativeCues: [
      '按电源键无反应',
      '不通电',
      '不能开机',
      '4G/LTE/SIM/data call 故障（更像4G联网问题）',
      'Cloud订阅/无法添加到云（更像云绑定失败）',
      '安装时WiFi连接路由器失败（更像WiFi配网到路由器）',
    ],
  },
  {
    goal: '4G机不能正常联网',
    positiveCues: ['4G', 'LTE', 'SIM卡', 'data call not working', '蜂窝网络无法连接', 'Reolink Go/Go PT'],
    negativeCues: ['仅局域网连接失败', '非4G设备的普通连接失败'],
  },
  {
    goal: '相机在被添加时不能通过无线连接到路由器',
    positiveCues: ['安装时WiFi connection failed', '添加设备时无法连接路由器', '配网失败', 'cannot connect router during setup'],
    negativeCues: ['已添加成功后离线', '仅远程访问失败'],
  },
  {
    goal: '云绑定失败',
    positiveCues: ['Cloud订阅', '无法添加到云', '无法保存到云', 'cloud plan', 'cannot add camera to cloud'],
    negativeCues: ['仅设备离线但未提云', '仅局域网/互联网连接失败'],
  },
  {
    goal: '相机不能充电',
    positiveCues: ['not charging', '无法充电', 'solar panel 不充电', 'powerbank 不充电', '电池不充电'],
    negativeCues: ['机身破裂', '配件断裂', '物理破损'],
  },
  {
    goal: '固件无法升级',
    positiveCues: ["can't update firmware", 'firmware update failed', '固件无法升级', '更新固件失败'],
    negativeCues: ['仅连接失败', '仅物理损坏'],
  },
  {
    goal: '无法重置设备',
    positiveCues: ['factory reset', 'reset后无语音提示', '无法重置', '重置没有反应', 'no voice prompt during reset'],
    negativeCues: ['仅开机失败', '仅连接失败'],
  },
  {
    goal: '设备不能检测到SD卡',
    positiveCues: ['找不到SD卡', 'SD card not detected', '无法识别SD卡', 'App 找不到 SD 卡'],
    negativeCues: ['卡槽断裂', '针脚损坏', '插槽松动（更像卡槽损坏）'],
  },
  {
    goal: 'SD卡或SIM卡的卡槽损坏',
    positiveCues: ['卡槽损坏', 'slot broken', '针脚损坏', '插槽物理损坏', '卡槽松动'],
    negativeCues: ['仅识别不到SD卡但无物理损坏证据'],
  },
  {
    goal: '相机镜头有水气和雾气',
    positiveCues: ['condensation', 'moisture inside lens', '镜头内有雾气', '镜头水汽', '玻璃内侧起雾'],
    negativeCues: ['外壳破裂/断裂（更像物理损坏）'],
  },
  {
    goal: 'Push功能不能打开/不能完成Push Test',
    positiveCues: ['push notification', 'Push Test', 'Operation failed error', '推送失败', 'Push功能无法开启'],
    negativeCues: ['仅录像失败', '仅连接失败'],
  },
  {
    goal: '设备丢失全部设置信息',
    positiveCues: ['每天重置', '反复初始化', '丢失设置', '重复要求初始化', 'password reset every day'],
    negativeCues: ['仅单次重置失败', '仅连接失败'],
  },
  {
    goal: '设备不能录像到SD卡',
    positiveCues: ['没有事件视频', 'stopped recording', 'SD卡有空间但没有新视频', '不录像到SD卡'],
    negativeCues: ['明确PIR/报警检测不触发（更像PIR检测）'],
  },
  {
    goal: 'PIR不能检测报警',
    positiveCues: ['PIR detection not working', '报警不触发', '运动检测不触发', '人形检测不触发', 'no PIR trigger'],
    negativeCues: ['仅说没有事件视频/没有录像，未提检测不触发'],
  },
  {
    goal: '相机不能添加到NVR',
    positiveCues: ['无法添加摄像头到NVR', 'add camera to NVR failed', 'NVR 添加相机失败'],
    negativeCues: ['添加到手机App失败', '普通网络连接失败'],
  },
  {
    goal: '相机无法添加到NVR上',
    positiveCues: ['无法添加摄像头到NVR', 'add camera to NVR failed', 'NVR 添加相机失败'],
    negativeCues: ['添加到手机App失败', '普通网络连接失败'],
  },
  {
    goal: '不能录像',
    positiveCues: ['无法录像', '没有录像', 'recording failed', '无法保存录像'],
    negativeCues: ['仅无法预览', '仅离线', '仅不能开机'],
  },
  {
    goal: '无回放',
    positiveCues: ['无回放', '回放找不到', 'playback unavailable', 'cannot playback'],
    negativeCues: ['仅无法录像前端预览', '仅连接失败'],
  },
  {
    goal: '无画面',
    positiveCues: ['黑屏', '无画面', '看不到画面', 'no video', 'preview black screen'],
    negativeCues: ['仅离线连接失败', '仅无法录像'],
  },
];

export function selectGoalDisambiguationHints(goals: string[]): GoalDisambiguationHint[] {
  if (!Array.isArray(goals) || goals.length === 0) {
    return [];
  }
  const goalSet = new Set(goals);
  return GOAL_DISAMBIGUATION_HINTS.filter((item) => goalSet.has(item.goal));
}
