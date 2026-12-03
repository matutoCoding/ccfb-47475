# 卡丁车赛道行车线分析系统（Kart Line Analyzer）

面向卡丁车馆的**企业团建 + 青少年培训**教学系统：在浏览器中用 Three.js 呈现三维赛道，
自研车辆动力学与最优行车线优化，导入/生成学员 GPS 圈速并做回放与逐段对比，
胎痕随圈数累积变深，圈速与档案持久化到 IndexedDB。

> 技术栈：TypeScript + Vite + Three.js（无 React、无 UI 框架、无图表库，图表/胎痕/动力学均自研）。

## 运行

```bash
npm install
npm run dev        # 开发服务器 http://localhost:5173
npm run build      # 类型检查 + 生产构建到 dist/
npm run preview    # 预览生产构建
```

首次打开会从 `public/seed/seed-data.json`（2.67 MB，60 圈）把 4 名学员、60 圈 GPS 数据、
车型与赛道配置写入 IndexedDB（库名 `kart-line-analyzer`）；若该文件不可达，
应用会在浏览器内现场运行优化器并生成等价种子数据（约 10~20 秒，有启动屏进度）。

### 数据与校准工具（可选）

```bash
npm run calibrate      # 重新计算 3 赛道 × 4 车型最优线、校验“学员最好圈慢于最优线”，
                       # 重新生成 src/core/seed-reference.ts、public/seed/seed-data.json 与示例 GPS CSV
npx tsx scripts/geo-debug.ts      # 赛道几何/弯道检测诊断
npx tsx scripts/compare-check.ts # 用种子数据验证 compareLap 时间对齐与逐弯差值
node scripts/smoke.mjs           # 用系统 Chrome + playwright-core 做端到端冒烟（截图在 .smoke/）
```

`scripts/smoke.mjs` 依赖 `playwright-core`（已在 devDependencies），直接驱动本机
Chrome/Edge，无需下载浏览器。

## 六个页面

| 路由 | 页面 | 能力 |
| --- | --- | --- |
| `#/track` | 赛道管理 | 3 条内置赛道（中心线+宽度生成）、宽度 6–12m 滑块、逐弯路肩开关/宽度/双侧路肩、自动弯道表、3D 联动 |
| `#/vehicle` | 车型管理 | 功率 kW、整车质量 kg、轮胎抓地 μ、制动倍率、CdA、滚阻；实时预览极速/弯极限；可新增/删除自定义车型，持久化 |
| `#/line` | 最优线 | 双起点节点爬山优化圈速；3D 速度着色线带 + 刹车点（红环/旗/距离标签）+ 弯心（黄环）；速度剖面曲线与每弯刹车表；一键播放最优圈 |
| `#/replay` | 圈速回放 | 学员 GPS 圈/最优圈回放，时间戳严格驱动；播放/暂停/拖动/0.5–2×；第三人称/车载/环绕三视角；CSV/JSON/GPX 导入 + 3 个示例 GPS；叠加最优线；连续模拟 10 圈累积胎痕 |
| `#/students` | 学员档案 | 4 名内置学员（2 青少年 + 2 企业团建），可新增/删除；分赛道最好/平均/标准差；圈速表与回放/对比跳转；3D 显示各学员最好圈轨迹 |
| `#/compare` | 对比分析 | 学员圈 vs 最优线：核心结论（总差/百分比/慢弯数）、累计时间曲线、速度曲线、逐弯时间差/刹车偏差/入弯弯心速差表、四扇区表、柱状图；一键生成并导出 Markdown 训练建议 |

## 三条测试赛道（均为自研布局，圆角多边形 = 精确圆弧 + 切向直道）

| 赛道 | 长度 | 宽度 | 弯数 | 特点 |
| --- | ---: | ---: | ---: | --- |
| 月影弯 Moon Shadow | 405 m | 8.5 m | 7 | 青少年培训场：R6 右发夹 + 132° 左反弯 |
| 螺旋谷 Spiral Valley | 454 m | 7.5 m | 10 | 技术型：连续左弯群，半径 11–34 m 变化 |
| 疾风环 Gale Ring | 729 m | 9.0 m | 10 | 高速型：140 m 直道 + R70 大弧，尾速 ~92 km/h |

内置 4 台车型：培训车 5.2 kW/168 kg/μ0.82、青少年车 3.7 kW/118 kg/μ0.88、
竞速车 9.6 kW/178 kg/μ1.08、团建车 6.7 kW/175 kg/μ0.90。
4 名学员：林小宇（13 岁/青少年/青少年车，目标慢 ~10%）、陈一诺（15 岁/青少年/培训车，~7–8%）、
王强（36 岁/团建/团建车，~9–12%）、李婷（29 岁/资深会员/竞速车，~4–7%）。

## 最关键的验收数字（`npm run calibrate` 实测，2026-12）

最优线相对同车中心线圈速的收益：月影弯 **+9.5~11.0%**、螺旋谷 **+14.3~15.2%**、疾风环 **+4.9~6.6%**
（12 个“赛道×车型”组合全部为正）。每名学员每条赛道的 5 圈中，**最好圈都慢于同车型最优线**，
差距按人设分布在 **+4.4% ~ +11.8%**（例如李婷·月影弯最好圈 0:27.207 vs 竞速车最优 0:26.014，
慢 1.193 s / 4.6%；林小宇·疾风环最好圈 0:45.062 vs 青少年车最优 0:40.759，慢 10.6%）。
`scripts/compare-check.ts` 进一步验证对比模块的时间轴对齐：对齐后学生累计时间曲线末值与权威圈速
误差 < 0.1 s，逐弯差值全部有限且方向合理。

## 核心算法（`src/core/`，纯 TS 不依赖 three，可在 Node 下校准）

- `tracks.ts` / `layout.ts`：三条赛道的圆角多边形布局（圆弧+切向直道），起点线重定位到主直道中点。
- `track.ts` / `math.ts`：Catmull 之外的等弧长重采样、切向/右法向、**相邻段航向差曲率**
  （环形安全，无 2π 分支接缝伪影）、曲率阈值游程 + 平滑的弯道自动检测（方向/半径/类型/位置）。
- `dynamics.ts`：点质量圈速模型。侧向极限 `v=√(μg/|κ|)`；制动约束
  `v_i ≤ √(v_{i+1}²+2a_brake·ds)`；驱动约束受功率 `P/(mv)`、牵引极限与滚阻/风阻平衡；
  闭合环前后扫掠迭代松弛求速度剖面与圈速；刹车区扫描；按固定 Hz 把路径+速度重采样为
  时间戳严格对应的 GPS 采样。
- `optimizer.ts`：横向偏移用环形均匀节点 + Catmull-Rom 平滑表示（限幅在可用路宽内）；
  以圈速为目标的逐节点坐标爬山（步长 0.9/0.4/0.15 m），**启发式关键帧线与中心线双起点**取优；
  刹车点在弯心窄窗定位最低速站、扫描制动区且扫描距离受相邻弯间距约束。
- `gps.ts`：经纬度↔局部米坐标（锚点 ENU + 方位角）；任意来源轨迹到中心线的相似配准
  （质心 + 240 角度粗搜 + 局部精搜 + 迭代最近点）；CSV/JSON/GPX 解析；
  `alignTraceToStart` 按起点线穿越把每圈重定基准（区分“从起点开始的整圈记录”与“中途开始的录制”）。
- `compare.ts` / `report.ts`：统一到展开的中心线弧长轴，输出时间/速度/偏差曲线、
  逐弯 Δt、刹车点偏差（沿弧长，正=晚刹）、入弯/弯心速差、四扇区差值；规则引擎生成教练建议与训练 drill、Markdown 报告。
- `seed.ts`：学员线 = 最优线剖面 × 技能保真度 + 低频平滑随机误差，再叠加动力学极限利用系数；
  技能分经二分搜索校准到目标差距；每圈带进步趋势与随机波动，圈间标准差真实。
- `db.ts`：IndexedDB 五张 store（students/vehicles/trackConfigs/laps/meta），圈速按学员+赛道建索引。

## 3D 与渲染（`src/three/`）

- `SceneManager`：WebGLRenderer（ACES 色调映射、PCF 软阴影）、雾、天空穹顶、
  Hemisphere+方向光阴影、OrbitControls、ResizeObserver、rAF 更新链。
- `TrackView`：沥青/草地程序化 Canvas 纹理、带状路面与边线、红白路肩（按弯/配置）、
  棋盘起点线、龙门横幅、弯号圆牌、InstancedMesh 轮胎墙、散布树木、维修区与锥桶。
- `TireMarks`：**自研胎痕 shader**（顶点 alpha + 横跨胎宽边缘软化 + 沿轨迹进度裁剪），
  每条圈记录生成左右轮迹带状网格，多圈 alpha 叠加自然变深；回放时另有随播放进度生长的新鲜胎痕层。
- `KartMesh`：拼装卡丁车（车架/鼻锥/侧箱/座椅/车手躯干/头盔/面罩/方向盘），
  四轮带转向组与滚动自旋。
- `Viewport` + `ReplayPlayer`：UI 与 3D 的门面；回放按 GPS 时间戳二分插值位置/速度/航向，
  驱动车辆、胎痕、遥测；第三人称阻尼跟随 / 车载头盔视角 / 环绕三相机。

## 浏览器冒烟

`node scripts/smoke.mjs` 以无头 Chrome（SwiftShader WebGL）加载 dev server，
依次访问六个页面、计算最优线、回放并切换车载视角、打开报告、导入示例 GPS，
全程收集 `pageerror` 与 console error（当前结果：**0 page error / 0 console error**），
截图输出到 `.smoke/`。

## 目录

```
src/
  core/        纯 TS 引擎：类型/数学/赛道/动力学/优化器/GPS/对比/报告/种子/IndexedDB
  three/       three.js 场景、赛道、卡丁车、胎痕、覆盖层、回放播放器、视口门面
  ui/          DOM 工具、Canvas 图表、路由、六个页面
  state/       全局 store、跨页回放请求总线
  styles.css
  main.ts
public/seed/   seed-data.json（种子库）+ example-*.csv（可一键导入的示例 GPS）
scripts/       calibrate / geo-debug / runs-debug / compare-check / smoke
```
