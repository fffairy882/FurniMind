# T07 交接记录 — 智能设计与方案验证

分支：`p3/T07-design-verification` · 契约：`docs/contracts/V3-contract.md`（冻结版）

## 1. 交付文件

| 文件 | 内容 |
|---|---|
| `src/design-v3.js` | `generateLayouts / evaluateCustom / structuralCheck / verifySolution / buildCustomGeometry / partsOverlap / approximateNesting` |
| `src/optimizer.js` | 末尾**仅新增导出** `export { MATERIALS }` 与 `export const MODULE_TYPES`；`parseIntent / evaluate / optimize` 一行未改 |
| `tests/design-v3.test.mjs` | 7 项 V3 测试（示例三方案、人体工学、物品规划、结构挠度、无可行解诊断、四阶段验证、1.0 回归） |
| `docs/handoffs/T07-design-verification.md` | 本交接文档 |

未修改 `src/geometry.js`、`src/requirements.js`、`src/app.js`、`index.html`、`style.css`、`README.md`，且不生成 `design.modules`（本阶段与 1.0 几何内核完全兼容）。

## 2. 核心算法与真实计算

- **种子与局部搜索**：`generateLayouts(req)` 先调用 `optimize(req)` 取 Pareto 候选作为种子，按 `balanced / studio / storage-wall` 三种形态模板构造起点，做确定性爬山邻域搜索（bays、deskBay、shelves、thickness、material、backPanel），并用基因多样性约束确保 3 个方案在分格、桌位、层板、板厚、材料、背板、饰面上明显不同。目标函数真实融合 `planStorage` 落位率、`computeErgonomics` 匹配、成本/预算、结构校验与标准板（2440×1220、kerf 4mm）排料利用率。
- **成本与面积**：`evaluateCustom` 仅从真实 `parts` 展开面积计算，单价 MDF 80 / plywood 115 / bamboo 150 元/m²，厚度系数 `t/18`，背板 0.45，五金 `(水平板数×5 + 立板数×4 + 桌板28)` 与 1.0 同口径；`manufacturingCost` 按封边长度 6 元/m + 裁切 15 元/m² + 18 元/板估算；`materialUtilization` 由降序层架首次适应排料近似得出。
- **结构公式**（`structuralCheck`）：简支梁均布载荷 `δ = 5·(q·b)·L⁴/(384·E·I)`，`I = b·t³/12`，`q = 0.0012 N/mm²`（≈120 kg/m² 教学假设），`E = 2000/3500/4500 MPa`（MDF/plywood/bamboo），限值 `L/200`；另校验立板高厚比 ≤150、板材教学跨度 `mat.span·t/18`、桌面净宽 ≥600 / 净深 ≥400、层间净高 ≥220、抗倾覆代理 `D/H + 背板0.06 + 固定点0.04 ≥ 0.24`。
- **验证与诊断**：`verifySolution` 汇总 structural / geometry(零重叠) / storage / ergonomics / budget 五类条目与 0–100 评分；无可行解时返回 `feasible:false` 的 3 个方案，附 `conflicts` 与由枚举最低可行成本反推的 `suggestions`（如「预算提高至 X 元」「宽度增加至 X mm」「板厚加至 21mm」）。

## 3. 示例需求的三方案关键指标

输入：「我身高165厘米，想在1.8米宽的空间里设计一个带书桌、书架和储物柜的组合家具，能够放置电脑和30本书，喜欢原木色，预算2000元。」（1800×2400×500 mm、165cm→730mm、预算 ¥2000）

| 方案 | 基因 (bays/deskBay/shelves/t/material/backPanel/finish) | 板件 | 成本 | 面积 m² | 收纳分 | 人体工学 | 稳定 | 结构 | 材料利用率 | 验证分 | 物品 |
|---|---|---|---|---|---|---|---|---|---|---|---|
| `balanced` 均衡工作型 | 2/1/[4,4]/21/plywood/true/#D2A96E | 18 | ¥1548.28 | 13.273 | 100 | 80.56 | 81.11 | 100 | 63.7% | 77.90 | 30/30 书 + 1/1 电脑 |
| `studio` 开放展示型 | 2/0/[1,5]/18/bamboo/false/#E6CFA8 | 14 | ¥1355.22 | 8.401 | 86.22 | 82.14 | 64.81 | 100 | 56.4% | 79.01 | 30/30 书 + 1/1 电脑 |
| `storage-wall` 收纳强化型 | 2/1/[2,5]/21/plywood/true/#B98C55 | 17 | ¥1485.71 | 12.844 | 95.34 | 84.38 | 81.11 | 100 | 61.6% | 81.11 | 30/30 书 + 1/1 电脑 |

三方案 parts 均零重叠，`materialArea` 与真实板件面积误差 <0.001 m²；180cm 身高时桌面高自动抬升至 790mm 且真实桌板 y 同步变化。

## 4. 集成约定（重要：deskHeight 与 geometry.js）

`src/design-v3.js` 提供 `buildCustomGeometry(req, design)`，返回与 `buildGeometry` 同结构的 `{parts, bom}`：

- `design.deskHeight` 缺省或等于 740 时**直接委托** `buildGeometry`，1.0 行为逐字节不变；
- `design.deskHeight` 存在且非 740 时，按 `dh = design.deskHeight` 设置桌板中心 `y = dh - t/2`、桌格层板起点 `shelfStart = dh`，并按 `(H - t - shelfStart)/(shelves[i]+1)` 重算该格层板分布，校验层间净高 > t+1，保证板件零重叠。

**主分支/T08 集成需补齐**：`src/geometry.js` 的 `buildGeometry` 应在 `design.deskHeight` 存在时采用上述同一逻辑（1.0 无该字段时保持 740 不变）；`exportSVG` 中桌面标注当前**硬编码 `'740 mm'`**，应改为读取 `desktop.y + desktop.h/2` 并按实际值显示。在此之前，T07 的 `generateLayouts / evaluateCustom / verifySolution` 已通过本地 `buildCustomGeometry` 返回真实一致的 `parts`，无需等待 geometry 扩展即可联动 `planStorage / nestPanels / planConnectors`。

## 5. 依赖与本地验证

`src/design-v3.js` 按契约静态 `import { computeErgonomics, planStorage, STYLE_PRESETS } from './requirements.js';`。T07 分支上 `src/requirements.js` 暂不存在，本地验证时临时从 `../T06/src/requirements.js` 复制用于 `node --test`，**未 add / 未提交**；主分支合并 T06 后 import 即可直接解析。

验证结果：`node --test` 全仓库 **11/11 通过**（含 1.0 原 4 项测试），`examples/generate.mjs` 五份样例与 main 分支内容一致（仅 CRLF 行尾差异，已还原）。
