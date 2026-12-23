# 面向真实定制需求的全流程智能家具设计系统 · FurniMind V3

FurniMind 以约束规则、人体工学、真实物品装箱、多目标遗传优化和参数化板件建模，完成从「真实使用条件」到「可制造工程交付」的全流程闭环。用户输入身高、空间尺寸、收纳物品、风格与预算，系统生成三种不同布局与外观的方案，按真实板件逐项校验尺寸、结构、舒适度、成本与材料利用率，并输出标准板排料图、连接件孔位、装配动画与完整工程文件。

[在线设计工作台](https://fffairy882.github.io/FurniMind/) · [离线单文件](离线设计工作台.html) · [V3 工程交付样例](examples/v3-demo/) · [V3 接口契约](docs/contracts/V3-contract.md) · [多 Agent 协作记录](docs/agent-collaboration.md) · [测试说明](docs/tests.md)

![V3 全流程工作台实拍](evidence/v3/01-v3-fullflow.png)

## 一个可复现的真实案例

> 我身高165厘米，想在1.8米宽的空间里设计一个带书桌、书架和储物柜的组合家具，能够放置电脑和30本书，喜欢原木色，预算2000元。

系统真实计算结果（全部由板件几何推算，无虚构数据）：

| 方案 | 布局基因 | 净料成本 | 全流程制造成本 | 标准板利用率 | 物品分配 | 桌面高 | 验证分 |
|---|---|---|---|---|---|---|---|
| 均衡工作型 | 2格 / 桌位第2格 / 21mm 多层板 / 背板 | ¥1548.28 | ¥2668.67 | 63.7% | 电脑 1/1、书籍 30/30 | 730mm | 75.9 |
| 开放展示型 | 2格 / 桌位第1格 / 18mm 竹集成板 | ¥1355.22 | ¥2074.10 | 70.6% | 电脑 1/1、书籍 30/30 | 730mm | 78.4 |
| 收纳强化型 | 2格 / 桌位第2格 / 21mm 多层板 / 背板 | ¥1485.71 | ¥2246.19 | 71.9% | 电脑 1/1、书籍 30/30 | 730mm | 80.1 |

## 核心功能

| 环节 | 实际实现 | 关键模块 |
|---|---|---|
| 01 需求理解 | 中文尺寸（宽/高/深、mm/cm/米）、身高 → 桌面高/坐高/舒适取物区/站立最大取物高、风格色板、10 类真实物品尺寸与自然数量解析 | `src/requirements.js` |
| 02 智能设计 | 以 1.0 Pareto 候选为种子，结合三形态模板与确定性局部搜索，生成「均衡工作型 / 开放展示型 / 收纳强化型」三种不同布局；目标融合真实物品落位、人体工学、预算、结构与排料利用率 | `src/design-v3.js`、`src/optimizer.js` |
| 03 方案验证 | 基于真实板件的逐层物品装箱；简支梁挠度 `δ=5qL⁴/(384EI)`、立板高厚比、跨度、桌板净宽/净深、层间净高、抗倾覆代理；分段列出通过/警告/错误与修复建议；无解时输出具体冲突诊断 | `src/requirements.js`、`src/design-v3.js` |
| 04 成果交付 | 2440×1220 标准板 MaxRects 排料（4mm 锯缝、按厚度/材料分组）、相邻板件 32mm 系统连接件与孔位、拓扑装配步骤与三维分步动画、整板/封边/五金/工时制造成本、10 类工程文件导出 | `src/manufacturing.js`、`src/geometry.js`、`src/app.js` |
| 1.0 兼容 | 顶部可切换「经典 1.0」模式；1.0 的 `parseIntent / evaluate / optimize / buildGeometry / exportSTL / exportBOM / exportSVG` 接口与默认输出逐字节不变 | `src/optimizer.js`、`src/geometry.js` |

三维视图采用 `src/renderer3d.js` 的软件光栅化管线（z-buffer 深度遮挡 + 方向光阴影贴图 + 半球环境光 + Blinn-Phong 高光 + 程序化木纹 + 板件倒角 + 自动取景），支持轴测 / 正视 / 爆炸图、三种饰面、人体尺度与舒适取物区参照、尺寸标注、旋转缩放，以及装配动画逐步高亮当前板件。`src/viewport.js` 按真实安装规范构建柜门（上下分段、宽开间对开、2.5mm 门缝、确定性铰链侧）、抽屉盒、35mm 液压铰链、Ø15 三合一偏心轮、Ø5 层板托销、沉头自攻螺丝、三节缓冲滑轨与拉手，均为带深度的真实 3D 图元并与板件统一遮挡，杜绝浮空与穿模。

三维视图支持**直接交互**：把鼠标移到柜门或抽屉上会出现对应光标与操作提示，按住并沿开合方向拖动即可 1:1 跟手开门 / 拉出抽屉（板件、拉手、铰链臂、滑轨同步运动），单击切换全开或关闭（缓动动画），拖动空白处旋转视角、滚轮缩放；「柜门开合」「抽屉拉出」滑块与三维状态、角度/百分比读数实时双向同步，正视 / 轴测均可开合，爆炸图与装配演示中自动锁定为闭合，无柜门或抽屉的方案会禁用对应控件。方向键旋转、`+`/`-` 缩放、`O` 开柜门、`D` 拉抽屉为键盘替代操作。

## 运行与复现

在线使用无需安装；需要本地运行时使用 Node.js 18+：

```bash
node server.mjs               # 打开 http://127.0.0.1:4173
node build-offline.mjs        # 由源码重建双击可运行的 离线设计工作台.html
node --test                   # 23 项单元与集成测试
node examples/generate.mjs    # 复现 1.0 五份默认样例
node examples/generate-v3.mjs # 复现 V3 十三份真实工程样例
node tests/browser-check.mjs  # Chrome headless 端到端 20 项检查与截图
```

1.0 默认需求为 1800 × 2400 × 500 mm、预算 1500 元、权重 40/30/30、种子 42，生成 6 个可行候选，推荐方案 ¥1377.34 / 65.76 分 / 18 块板件，与 `examples/` 和 `03_工程交付样例` 逐字节一致。

## 系统架构

```mermaid
flowchart LR
    U[真实需求输入] --> R[requirements.js<br/>尺寸·身高·物品·风格]
    R --> D[design-v3.js<br/>三布局生成·结构/人体工学验证]
    D --> G[geometry.js<br/>真实板件与 BOM]
    G --> M[manufacturing.js<br/>排料·连接件·装配·制造成本]
    M --> V[app.js + viewport.js + renderer3d.js<br/>三维建模·光影渲染·验证面板·动画·导出]
    V --> U
```

冻结契约见 [V3-contract.md](docs/contracts/V3-contract.md)，1.0 接口契约见 [docs/design/design.md](docs/design/design.md)。所有模块共用 mm / CNY / x向右·y向上·z朝用户的坐标与单位约定。

## 仓库结构与交付成果

| 路径 | 内容 |
|---|---|
| [`src/requirements.js`](src/requirements.js) | 物品目录、风格预设、人体工学、需求解析与真实板件装箱 |
| [`src/design-v3.js`](src/design-v3.js) | 三布局生成、真实面积成本评价、结构校验与四阶段验证 |
| [`src/manufacturing.js`](src/manufacturing.js) | MaxRects 排料、连接件与孔位、装配拓扑、制造成本与工程导出 |
| [`src/optimizer.js`](src/optimizer.js) | 1.0 约束解析与多目标 Pareto 遗传优化（V3 复用其种子） |
| [`src/geometry.js`](src/geometry.js) | 参数化板件、BOM 及 STL/CSV/SVG 输出（支持人体工学桌高与模块扩展） |
| [`src/app.js`](src/app.js) | 全流程工作台、交互绑定、装配动画、冲突诊断与 10 类下载 |
| [`src/viewport.js`](src/viewport.js) | 板件/物品/五金 3D 场景构建、柜门与抽屉开合、屏幕凸包拾取与拖动灵敏度、工程标注 |
| [`src/renderer3d.js`](src/renderer3d.js) | z-buffer 光栅化、方向光阴影贴图、环境与高光、程序化木纹与自动取景 |
| [`build-offline.mjs`](build-offline.mjs) | 模块作用域隔离打包为离线单文件 |
| [`tests/`](tests/) | 23 项 `node --test` + 20 项浏览器端到端检查（含真实截图） |
| [`examples/v3-demo/`](examples/v3-demo/) | V3 真实案例的 13 份工程交付样例 |
| [`evidence/v3/`](evidence/v3/) | 真实系统截图与浏览器检查报告 |

## 多 Agent 协作与评审

V3 升级在冻结契约后由三个独立开发 Agent 并行实现，分别使用独立工作树与分支：`p3/T06-requirements`（`ed43e34`）、`p3/T07-design-verification`（`61bc63e`）、`p3/T08-manufacturing`（`296856c`）；P0 完成跨模块评审合并（`f0ab54c`），修复 4 项真实集成缺陷。详见 [协作记录](docs/agent-collaboration.md)、[交接文档](docs/handoffs/)、[V3 跨模块评审](docs/review/V3-cross-review.md)。1.0 阶段三个人类组员及多 Agent 协作证据保留在 `docs/evidence/`、`docs/review/` 与 `04_协作证据/`，未作改写。

## 适用边界与后续改进

- 系统聚焦**单面墙的组合家具**（书桌 / 收纳 / 展示及其模块扩展），不包含房间多件家具布局、异形结构或柜内五金动力学仿真。
- 材料单价、简支梁挠度与跨度阈值、连接件密度、装配工时均为**课程概念设计代理模型**，用于方案比较与工程逻辑演示；实际制造前需结合板材抽检、连接构造、工艺公差、荷载与结构安全进行工程复核。
- 预算 ¥2000 在 1.0 口径下衡量板件净料 + 基础五金；全流程制造成本另含整板采购余料、封边、连接件与装配工时，界面以警告形式呈现两者的工程权衡。
- 后续可扩展：真实板材报价接口、多品类家具、CNC 加工路径与结构有限元校核。
