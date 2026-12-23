# FurniMind 多 Agent 协作记录

三个开发 Agent 在同一工作区并行实现项目，P0 协调接口、验证和合并。应用运行时另有规则驱动的需求解析、生成、评价、优化与导出阶段。开发 Agent 执行代码开发和评审，运行时阶段执行确定性设计计算。

## 分工与交付

|角色|工作范围|交付|验收证据|
|---|---|---|---|
|A 算法 Agent|意图解析、约束建模、遗传优化、Pareto 排序|`src/optimizer.js`|[T01](evidence/T01.md)|
|B 几何 Agent|板件构造、材料统计、STL/CSV/SVG 导出|`src/geometry.js`、`tests/geometry.test.mjs`|[T02](evidence/T02.md)|
|C 界面 Agent|输入、交互三维投影、候选比较、曲线和下载|`index.html`、`style.css`、`src/app.js`|[T03](evidence/T03.md)|
|P0 集成协调|契约冻结、分支合并、系统复验、发布|`docs/`、`tests/integration.test.js`|[T04](evidence/T04.md)、[T05](evidence/T05.md)|

## 实际 Git 迭代

|提交|阶段|内容|
|---|---|---|
|[`32cd2a8`](https://github.com/fffairy882/FurniMind/commit/32cd2a8)|T00|锁定范围与数据接口|
|[`acc8170`](https://github.com/fffairy882/FurniMind/commit/acc8170)|T02|参数化板件内核与工程导出|
|[`4f471cb`](https://github.com/fffairy882/FurniMind/commit/4f471cb)|T02|独立测试后合并几何分支|
|[`7862dfc`](https://github.com/fffairy882/FurniMind/commit/7862dfc)|T01|约束多目标优化与交叉评审后的实现|
|[`f1fa5c1`](https://github.com/fffairy882/FurniMind/commit/f1fa5c1)|T01|算法分支合并|
|[`1360491`](https://github.com/fffairy882/FurniMind/commit/1360491)|T03|交互工作流及回归修订|
|[`d03d78d`](https://github.com/fffairy882/FurniMind/commit/d03d78d)|T03|浏览器回归后合并前端|
|[`cd23a5b`](https://github.com/fffairy882/FurniMind/commit/cd23a5b)|T04|集成测试及独立复验证据|
|[`8455d30`](https://github.com/fffairy882/FurniMind/commit/8455d30)|T04|离线单文件浏览器验证|
|[`79c0025`](https://github.com/fffairy882/FurniMind/commit/79c0025)|T05|线上部署确认|

合并前的局部修订已经包含在各模块首次提交中，详细的缺陷发现与复验结果保存在评审文档；未把合并前的工作伪造成额外历史提交。

## 真实交接与缺陷闭环

1. A 与 B 协商板厚、背板、净宽、展开面积和材料枚举；几何与算法统一 mm、相同面积公式。
2. A 与 C 协商候选字段、指标单位、错误提示和不可行方案的展示；C 通过冻结接口调用实际实现。
3. B 对 A 的算法实施独立评审，发现非法权重名、实际桌板净深问题，以及种群参数、种子 0 等边界问题。A 修订，B 定向复验通过。[评审详情](review/T01-cross-review.md)
4. P0 发现界面权重回填比例和重复 CSV BOM 问题，C 修订并用 Chromium 回归候选、预算变化、移动布局、下载和异常输入。[界面回归](evidence/T03.md)
5. P0 合并三条分支，运行集成测试和离线、线上实测。[集成测试](evidence/T04.md) · [线上验收](evidence/T05.md)

## V3 全流程升级：三个开发 Agent 的真实协作

V3 在 1.0 冻结契约之上启动三个独立开发 Agent，各自使用独立 Git worktree 与分支并行开发，先冻结接口契约再实现，最后跨模块评审并合并。以上是三个人类组员在 1.0 阶段的协作记录；下面记录的是本次 V3 升级真实执行的三个开发 Agent 及其提交，不把开发 Agent 的工作记为组员操作。

| Agent | 分支 | 工作范围 | 提交 | 交接记录 |
|---|---|---|---|---|
| T06 需求理解与人体工学 | `p3/T06-requirements` | `src/requirements.js`：真实物品目录、风格预设、身高→桌面高/舒适取物区、自然语言解析、基于真实板件的逐层装箱 | `ed43e34` | [T06](handoffs/T06-requirements.md) |
| T07 智能设计与方案验证 | `p3/T07-design-verification` | `src/design-v3.js`：三布局生成、局部搜索、真实面积成本评价、挠度/跨度/抗倾覆结构校验、四阶段验证汇总 | `61bc63e` | [T07](handoffs/T07-design-verification.md) |
| T08 制造闭环与工程导出 | `p3/T08-manufacturing` | `src/manufacturing.js`、`src/geometry.js`：MaxRects 排料、真实相邻连接件与 32mm 孔位、装配拓扑、制造成本与工程导出 | `296856c` | [T08](handoffs/T08-manufacturing.md) |
| P0 集成与评审 | `p3/V3.0-custom-fullflow` | 冻结契约、合并三分支、跨模块评审修复、工作台界面、离线打包与浏览器回归 | `ca9f27a`、`f0ab54c` 及后续提交 | [跨模块评审](review/V3-cross-review.md) |

跨模块评审发现并修复 4 项真实问题（几何双实现漂移、制造成本估算与真实排料不一致、180cm 身高桌高 790mm 超出几何上限 780mm、局部变量遮蔽导入函数），详见 [V3 跨模块评审记录](review/V3-cross-review.md)。合并后运行 `node --test`（23/23）、`node examples/generate.mjs`（1.0 五份样例零差异）、`node examples/generate-v3.mjs`（13 份 V3 样例）与 `node tests/browser-check.mjs`（35 项浏览器交互与导出检查，无 JS 异常），截图与检查报告保存在 `evidence/v3/`。

## 上线后的迭代与回归（P0 集成）

V3 上线后根据用户反馈持续迭代，均由 P0 在同一 `main` 分支完成，未改动三个 Agent 的冻结接口契约：

| 提交 | 内容 | 回归证据 |
|---|---|---|
| `92b603b` | V3 三布局真实启用柜门/抽屉模块、修复排料锯缝误判、三维五金与物品场景 | 23/23 单元、20/20 浏览器 |
| `d7b89ae` | 新增 `src/renderer3d.js` z-buffer + 阴影贴图渲染器、`src/viewport.js` 真实五金 3D 图元、修复超长柜门与门缝 | 23/23 单元、20/20 浏览器 |
| `df9c237` | 三维视图中直接拖动柜门/抽屉、悬停光标与提示、单击缓动切换、滑块与角度/百分比双向同步、正视/爆炸图状态约束；`tests/browser-check.mjs` 改用 CDP 真实鼠标事件并严格判定断言 | 23/23 单元、35/35 浏览器（离线与在线） |
| `02ce13c` | 需求驱动款式信号（`parseFeatures`）、`zone`/`stack` 模块分区生成玻璃门/百叶门/框线门/平板门、抽屉塔、衣柜挂衣杆与电视背板；`state.openMap` 逐件独立开合（上下柜门互不联动）；踢脚板/檐口/桌面加厚前缘/层板封边等精细造型；完整坐姿尺寸链、四级取物分区与 `ergoPanel`；新增玻璃展示柜/百叶衣柜示例 | 24/24 单元、52/52 浏览器（离线与在线） |

在 `df9c237` 的回归中发现并修复两处测试自身缺陷：断言值用 `!!value` 判定，导致失败诊断字符串被误记为通过；Chrome headless 视口高度仅 924px，画布上门板中心 y≈974 落在视口外，真实鼠标事件根本未送达画布。分别改为严格 `value === true` 判定与 1500px 窗口高度后，真实鼠标拖动门/抽屉、悬停光标、单击动画与滑块同步全部通过。

在 `02ce13c` 的迭代中另外修复：替换开合逻辑时误删 `openActive` 导致 `ReferenceError`；新增 `stack`/`zone` 抽屉盒后标准案例制造成本超预算（抽屉深度收敛到约 74% 柜深、上柜门不再按层板过度拆分、抽屉内板按 12mm 薄板因子 0.65 计价，并同步成本断言）；人体工学数值文本在画布左侧堆叠（改为画布只留刻度与分区线，数值集中在右侧面板）；在线验收报告覆盖离线报告（按 `FURNIMIND_URL` 分流 `browser-check.json` / `browser-check-online.json`）。端到端新增 17 项断言，专门验证逐件开合、款式/形状差异与人体工学面板，全部通过且无 JS 异常。

## 飞书协作镜像

主看板包含 13 项任务，将算法、几何和交互拆分到具体模块及验收条件；两个成员均已获得编辑权限。看板验收状态表示技术成果状态。组员的个人实际参与及确认由各成员本人负责。团队私有链接与联系方式保留在内部。
