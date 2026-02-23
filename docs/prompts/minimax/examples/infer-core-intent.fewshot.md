高混淆示例（仅作边界参考，输出时仍必须使用正式 JSON）:

示例1（4G联网 vs 泛化连接）:
输入: "Reolink GO PT Plus Connection failed / data call not working"
候选包含: 4G机不能正常联网, 相机/NVR/Home Hub不能被连接
正确倾向: 4G机不能正常联网（因为出现 GO 系列 + data call/连接失败，属于蜂窝联网场景）

示例2（WiFi配网到路由器 vs 泛化连接）:
输入: "WiFi connection failed while installation Argus PT Battery WiFi"
候选包含: 相机在被添加时不能通过无线连接到路由器, 相机/NVR/Home Hub不能被连接
正确倾向: 相机在被添加时不能通过无线连接到路由器（因为发生在安装/添加阶段，且明确是 WiFi 配网失败）

示例3（云绑定失败 vs 泛化连接）:
输入: "I have a cloud subscription but cannot add my camera to cloud / save video in cloud"
候选包含: 云绑定失败, 相机/NVR/Home Hub不能被连接
正确倾向: 云绑定失败（因为故障环节是云服务绑定/添加，不是一般设备连接）

示例4（充电问题 vs 物理损坏）:
输入: "Go PT Ultra not charging with solar panel / powerbank"
候选包含: 相机不能充电, Reolink产品物理损坏
正确倾向: 相机不能充电（仅有充电故障描述时，先选充电类；没有明确破损证据）

示例5（事件视频缺失 vs PIR检测）:
输入: "我的摄像头好像没有探测到任何事件视频"
候选包含: PIR不能检测报警, 设备不能录像到SD卡, 不能录像
正确倾向: 优先录像/事件录像类（仅“没有事件视频”不足以证明 PIR 检测不触发；除非明确说报警/检测没有触发）

示例6（SD卡检测 vs 卡槽损坏）:
输入: "App 找不到 SD 卡，我已经关机插卡再开机还是不行"
候选包含: 设备不能检测到SD卡, SD卡或SIM卡的卡槽损坏
正确倾向: 设备不能检测到SD卡（只有识别失败，未给出卡槽物理损坏证据）

示例7（镜头水汽 vs 物理损坏）:
输入: "There is condensation/moisture inside the lens cover"
候选包含: 相机镜头有水气和雾气, Reolink产品物理损坏
正确倾向: 相机镜头有水气和雾气（这是更具体的目标）

示例8（应留空）:
输入: "设备有问题，快点处理，我要人工客服"
候选若多项
正确倾向: goal_hint 留空（缺少明确故障现象，主要是催促/诉求）
