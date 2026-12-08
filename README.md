# wormwhole — PROJECT WORMHOLE

A real-time, cinematic 3D wormhole-jump flight simulator in the browser: **Three.js + TypeScript + GLSL + Vite**.
Everything — ship, planets, nebulae, wormhole, tunnel, HUD, and even the sound — is generated procedurally in code. No external model, texture or audio files.

一个可以直接在浏览器里玩的电影级 3D 虫洞跃迁飞行模拟器。飞船、星球、星云、虫洞、仪表、音效全部由代码程序化生成。

---

## 快速开始 / Quick start

需要 Node.js **18.18+**（推荐 20 / 22 LTS）。

```bash
npm install
npm run dev        # 开发服务器 http://localhost:5173
npm run build      # 类型检查 + 生产构建到 dist/
npm run preview    # 本地预览 dist/
```

一键启动：Windows 双击 `start.bat`，macOS / Linux 运行 `./start.sh`（首次会自动 `npm install`，然后打开浏览器）。

推荐 **Windows + Chrome / Edge 最新版**，独显（例如 RTX 5060）目标 60 FPS。若帧率不够，在 Director 面板里把 **RENDER SCALE** 调到 75–85%。

## 操作 / Controls

| 按键 | 功能 |
| --- | --- |
| `W` / `S` | 推进 / 制动 |
| `A` / `D` | 横移 |
| `Q` / `E` | 横滚 |
| 鼠标 | 转向（点击画面锁定指针） |
| 右键拖动 | 自由环视飞船 |
| 滚轮 | 相机距离 |
| `Shift` | 加速 |
| `1` `2` `3` `4` | 推进档位：喷气 / 超音速 / 超级推进 / 曲率驱动 |
| `M` / 顶部 **星图** | 全屏星图（滚轮缩放、拖动平移、双击回到飞船） |
| `Space` | 启动跃迁（发现虫洞后） |
| `Esc` / `P` | 暂停 |
| `R` | 重置场景 |
| `T` / 顶部 **AUTO DEMO** | 自动演示整段跃迁 |
| `Tab` / 顶部 **DIRECTOR** | 导演模式面板 |
| `V` / `H` | 静音 / 隐藏 HUD |

### 推进档位 / Drive tiers

| 档位 | 速度 | 表现 |
| --- | --- | --- |
| **1 · 喷气 JET** | 最低（巡航 60，最高 260） | 橙色燃烧尾焰，有引擎轰鸣 |
| **2 · 超音速 SUPERSONIC** | 巡航 260，最高 720 | 无声推进，蓝色尾焰，带激波马赫环 |
| **3 · 超级推进 OVERDRIVE** | 巡航 800，最高 1900 | 机体变形：可变后掠翼收拢、鸭翼折叠、垂尾外倾、喷口鱼鳞片张开、背脊散热鳍片打开，紫蓝色长焰，消耗能量 |
| **4 · 曲率驱动 WARP DRIVE** | 巡航 2600，最高 6400 | 尾焰熄灭、喷口闭合，飞船（连同追尾镜头）被一个 Alcubierre 曲率泡包住：按度规的空间膨胀率 θ = v·(x/r)·df/dr 渲染——它只存在于泡壁上，前方为负（空间收缩：透过泡壁的星光被拉向航向轴，涟漪向飞船汇聚并越挤越密，蓝移），后方为正（空间膨胀：星光被推开，涟漪向后奔流、间距越拉越大，红移），正侧面为零；维持泡的奇异物质能量集中在泡的赤道环带（能量密度 ∝ −(ρ/r)²(df/dr)²），表现为一圈带色散的紫色微光；视线擦过泡壁处会亮起一道细边。尾后还有一道向外扩张的红移锥形尾迹；只剩低沉的场嗡鸣，小行星被推开，能量持续消耗，耗尽自动降档 |

## 天体 / Celestial bodies

- **深渊黑洞**（开普勒深空）：逐像素光线追踪的史瓦西黑洞，光子路径按零测地线轨道方程积分（光子球 1.5 rs、阴影约 2.6 rs），吸积盘从 ISCO（3 rs）开始，Shakura–Sunyaev 温度分布 + 开普勒轨道的相对论多普勒增亮与引力红移，盘的背面被引力透镜弯过黑洞顶部；靠近会有引力牵引和事件视界警告。
- **彗星**（两个宇宙各一颗）：亮彗发、指向恒星正背面的笔直蓝色离子尾（带流光丝），以及沿轨道滞后弯曲的宽阔黄白色尘埃尾。
- **小行星**：伸长的不规则碎石堆形状，带真实撞击坑（碗状 + 隆起的坑缘），暗色反照率（碳质 / 石质 / 少量金属质），顶点烘焙的明暗斑驳 + 片元着色器的细碎表面凹凸，尺寸服从幂律分布。

## 星图 / Navigation

右上角是航向朝上的雷达（随档位自动切换量程），按 `M` 打开全屏星图：恒星、行星、黑洞（含危险区）、彗星及尾迹方向、小行星带、虫洞、你的位置与航迹，每个天体标注中英文名、距离和相对高度（▲▼）。

## 跃迁流程 / The six phases

全过程是一个连续镜头，不切换背景图，飞船穿过虫洞喉口时真正切换到另一个宇宙：

| 阶段 | 内容 |
| --- | --- |
| **A · Cruise** | 深空巡航：小行星带、灰色卫星、带环气态巨行星、远处恒星 |
| **B · Discovery** | 发现引力异常：背景星光开始被弯曲，HUD 标出目标 |
| **C · Charge** | 跃迁充能：倒计时，曲率场环在机身周围逐道凝聚、闪烁成形，机身震动 |
| **D · Opening** | 时空撕裂：喉口张开、冲击波、透镜涟漪，飞船冲入 |
| **E · Transit** | 光速穿越：穿过喉口后直接在目标星系的真实空间里以光速飞行。相对论光行差把整片星空压缩向前方并汇成一团亮光，整个空间持续从光源中涌出、带着轻微涡旋和时空涟漪向后流动，星光沿流向拉出带色散的光迹；高速下空间紧贴着机头堆积成一层流线型的“空间鞘”，沿机身向后包裹：透过它的景象被推开、弯折，折射涟漪从机头向后流动，弯折的光沿流线形成飞驰的光丝和反光，光源扫过船体留下移动的反光；引擎周期性涌动时空间猛地向前一扑。行星等实体在穿越中隐去，结尾一道白闪脱离光速 |
| **F · Arrival** | 与穿越无缝衔接的长时间减速：被压缩的空间逐渐回弹展开，光丝缩短、融入真实星空，随后展开旋涡星系、双星、海洋行星的全景 |

自由飞行时飞向虫洞（距离 < 3000）就会进入 B，然后按 `Space` 开始跃迁。

## 导演模式 / Director mode

实时调节，自动保存到 `localStorage`：虫洞颜色（含预设）、跃迁速度、飞船速度、相机距离、特效强度、星云密度、渲染分辨率。另有 Demo / Warp / Reset / 恢复默认按钮。

## 技术要点 / How it works

- **相对论光行差（空间压缩）**：在同一个全屏着色器里，每个像素按 cosθ = (cosθ′ − β)/(1 − β·cosθ′) 求出静止系中的来光方向，并在一段速度区间内积分形成径向拖影，再叠加轻微的多普勒色移；屏幕外的方向从穿越路径上重新拍摄的 CubeMap 取样。
- **两层场景 + 屏幕空间引力透镜**：远景（天空、星体、星系）先渲染到 HDR 目标，再由全屏着色器按点质量透镜公式 β = θ − θE²/θ 弯曲背景光线；喉口内部采样**另一个宇宙**预先抓取的 CubeMap；屏幕外的光线回落到本宇宙的 CubeMap。近景（飞船、小行星、虫洞结构）随后带深度叠加。
- **后期链**：LensedScenePass → 高光软压缩（含 NaN/Inf 防护）→ UnrealBloom（自适应强度）→ 电影调色（Karis 加权径向模糊、轻微色差、降饱和冷色调、暗角、胶片颗粒、宽银幕遮幅）→ ACES 色调映射 / sRGB。
- **纯状态机** `PhaseTimeline`（无 Three.js 依赖，可单测）+ `WarpSequence` 把飞船姿态、镜头、虫洞与后期参数写成相位时间的连续函数。
- **CameraRig**：阻尼追随、轨道、震动、FOV 动画；`carry()` 让大位移不被阻尼拖拽。
- 连续的等离子尾流（逐帧采样、面向相机的条带，跃迁时锁定为稳定光束）、相机空间的光速星光拉丝（长度 = 速度 × 曝光时间；宽度与亮度按真实透视随距离变化，屏幕上短于数像素的光丝自动淡出）+ 后期曲率变形、Instanced 小行星；
- 分层深空：带颗粒感星云团与暗尘带的银河、银心隆起、幂律星等分布的数万颗恒星、带衍射星芒的亮星、深空背景星系、会真实遮挡星光的暗星云、平滑旋臂盘面的旋涡星系；
- 远景星体与星云绘制在远裁剪面，行星会正确遮挡星光；行星带临边昏暗、窄晨昏线、夜面天光补光与软环影；确定性随机数（mulberry32）保证每次宇宙一致。
- **Web Audio 程序化音效**：环境底噪、引擎、充能、虫洞开启、光速穿越呼啸、抵达冲击；音量与静音。浏览器要求首次点击后才能发声。
- **无卡顿的跃迁准备**：Three.js 编译时会跳过不可见物体，所以启动时先把所有隐藏的效果（曲率场环、另一个宇宙的近景等）临时设为可见，统一编译着色器并上传缓冲，再恢复；整段跃迁过程中不再产生新的着色器程序。
- **飞船**：硬表面科幻战舰。机身用“分棱放样”建模，截面在需要处打出锐利折边，折边之间与纵向保持光滑曲面；刀翼、背/腹镰刃、獠牙鸭翼和长条装甲板用“沿曲线扫掠”建模，六棱截面让每条棱线都有清晰的高光。表面分层：抛光香槟钛装甲（带轻微薄膜虹彩）叠在暗色细肋结构上，凹槽里排着成组的暖色舷窗灯，侧棱一条金色光边，蓝色能量线沿座舱、背脊、刀翼和引擎舱走。飞船有一套独立的柔光棚反射环境（只用于飞船材质），抛光金属在深空里也能读出金属感。三台主推进器（两侧 12 面切削引擎舱 + 机尾主引擎）带散热肋、深喉喷管、塞式中心锥和可动鱼鳞片；四档变形保留；预留武器挂点（机头双炮管、翼下 4 个、翼尖 2 个、背部炮塔座），以 `ship.hardpoints` 暴露给后续武器系统。
- **资源释放**：所有几何体、材质、渲染目标、CubeMap 都在 `dispose()` 中释放（冒烟测试验证 dispose 后 geometries / textures 归零）。

## 目录结构 / Project layout

```
src/
  main.ts                 入口
  App.ts                  组装、主循环、输入与阶段事件
  core/                   Engine（渲染器/相机/循环）、Input、CameraRig
  world/                  Universe、definitions（两个宇宙）、SkyDome、Starfield、Planet、
                          Sun、Nebula、DustClouds、Galaxy、Asteroids、SpaceDust
  ship/                   ShipModel、Ship、EngineFlame、EngineExhaust、
                          WarpRings（曲率场环）、FlightController（四档推进）
  world/ (v2)             BlackHole（光线追踪黑洞）、Comet（彗星）
  ui/ (v2)                NavMap（雷达 + 星图）
  wormhole/               Wormhole（环、喉口、粒子、冲击波）、WarpStreaks（光速星光）
  post/                   LensedScenePass（引力透镜 + 光行差空间压缩）、PostFX（后期链）
  sequence/               PhaseTimeline（状态机）、WarpSequence（编排）
  audio/                  AudioEngine（程序化音效）
  ui/                     HUD、FlightInstruments、Director、Menus、dom
  shaders/  utils/        GLSL 噪声、数学工具
tests/                    Vitest 单元测试
scripts/smoke.cjs         Playwright 无头冒烟测试
start.bat / start.sh      一键启动
```

## 测试 / Testing

```bash
npm run typecheck
npm test                  # Vitest：阶段状态机、数学工具
npm run build && npx vite preview --port 4173 &
npm run smoke             # 需要: npm i -D playwright && npx playwright install chromium
```

冒烟测试会在无头 Chromium 里跑完整个 A→F 流程、在每个阶段截图到 `smoke-shots/`，任何页面错误即失败，最后检查 `dispose()` 后 GPU 资源是否归零。

> **诚实说明**：开发环境里没有真实 GPU。所有自动化浏览器测试都跑在 **SwiftShader 软件渲染** 上（约 20 FPS @ 1280×720），它能验证逻辑、着色器编译和资源管理，但**不能代表** RTX 显卡上的真实画面与帧率。60 FPS 目标是按预算设计的（单次 Bloom、半精度渲染目标、实例化绘制、GPU 粒子积分、可调渲染分辨率），实际表现请在目标机器上确认。

界面中文字体使用 [得意黑 Smiley Sans](https://github.com/atelier-anchor/smiley-sans)（SIL OFL 1.1），仅作用于中文字符，英文仍使用 Orbitron / Rajdhani / Share Tech Mono。
