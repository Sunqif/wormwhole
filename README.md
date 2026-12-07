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
| `Space` | 启动跃迁（发现虫洞后） |
| `Esc` / `P` | 暂停 |
| `R` | 重置场景 |
| `T` / 顶部 **AUTO DEMO** | 自动演示整段跃迁 |
| `Tab` / 顶部 **DIRECTOR** | 导演模式面板 |
| `M` / `H` | 静音 / 隐藏 HUD |

## 跃迁流程 / The six phases

全过程是一个连续镜头，不切换背景图，飞船穿过虫洞喉口时真正切换到另一个宇宙：

| 阶段 | 内容 |
| --- | --- |
| **A · Cruise** | 深空巡航：小行星带、灰色卫星、带环气态巨行星、远处恒星 |
| **B · Discovery** | 发现引力异常：背景星光开始被弯曲，HUD 标出目标 |
| **C · Charge** | 跃迁充能：倒计时、能量粒子汇聚、机身震动 |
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
- **资源释放**：所有几何体、材质、渲染目标、CubeMap 都在 `dispose()` 中释放（冒烟测试验证 dispose 后 geometries / textures 归零）。

## 目录结构 / Project layout

```
src/
  main.ts                 入口
  App.ts                  组装、主循环、输入与阶段事件
  core/                   Engine（渲染器/相机/循环）、Input、CameraRig
  world/                  Universe、definitions（两个宇宙）、SkyDome、Starfield、Planet、
                          Sun、Nebula、DustClouds、Galaxy、Asteroids、SpaceDust
  ship/                   ShipModel、hullTextures、Ship、EngineFlame、EngineExhaust、
                          ChargeField、FlightController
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
