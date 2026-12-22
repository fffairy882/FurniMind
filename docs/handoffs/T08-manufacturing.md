# T08 交接：制造闭环与工程导出

分支 `p3/T08-manufacturing` · 契约 `docs/contracts/V3-contract.md`（冻结版）

## 1. 交付文件

| 文件 | 内容 |
|---|---|
| `src/geometry.js` | **增量扩展** `buildGeometry`（`deskHeight` 与 `modules`）、`exportSVG` 桌面高度动态标注；1.0 路径逐字节不变 |
| `src/manufacturing.js` | `nestPanels / planConnectors / planAssembly / manufacturingCost` 及 `exportNestingSVG / exportConnectorCSV / exportAssemblyJSON / exportManufacturingReportHTML`（另附 `exportCutList / exportHardware / exportDrillingSVG / exportReportHTML`） |
| `tests/manufacturing.test.mjs` | 5 组断言综合测试，覆盖排料硬校验、边界、相邻与孔位、装配依赖、成本联动、四种导出、deskHeight 与 6 类模块 |
| `docs/handoffs/T08-manufacturing.md` | 本交接文档 |

未修改 `src/requirements.js`、`src/design-v3.js`、`src/optimizer.js`、`src/app.js`、`index.html`、`style.css`、`README.md` 与 `examples/`。

## 2. 几何扩展要点

- `design.deskHeight` 存在时校验 700–780mm，桌板中心 `y = deskHeight - t/2`，桌格层板起点改为 `deskHeight` 并按 `(H - t - deskHeight)/(shelves+1)` 重算；无该字段时严格沿用 740mm。
- `exportSVG` 桌面标注由 `desktop.y + desktop.h/2` 计算，1.0 仍输出 `740 mm`。
- `design.modules`（长度等于 `bays`，`type ∈ open|desk|door|drawer|wardrobe|tv`）生成真实板件：半盖柜门（`柜门`）、抽屉面板/侧板/底板/背板、挂衣杆、电视背板；模块件位于柜体前方或空腔内，三维零重叠；`bom` 自动聚合。板件展开面积口径与 T07 `evaluateCustom` 完全一致（最大两面之积），跨模块实测 51 块板件面积 27.537 m²，T07 `evaluateCustom.materialArea = 27.537`、`partsOverlap = null`。

## 3. 制造算法与口径

1. **排料**：按 `(板厚, 材料)` 分组，同厚度同材料不混张；每板取最大面展开，确定性 MaxRects BSSF（面积/边长降序 + id 排序），含 4mm 锯缝预留（矩形占用 `w+kerf × h+kerf`），默认允许 90° 旋转，`options.grain='horizontal'` 或 `allowRotate:false` 锁定木纹方向。超尺寸单件进 `unplaced` 并附原因；末尾硬校验板内、含锯缝互不重叠、面积守恒、利用率 ∈(0,1]。
2. **连接件**：AABB 三轴扫描，一轴接触/间隙 ≤8mm 且另两轴投影重叠 >1mm 判为相邻；布孔要求间隙 ≤4mm 以保证孔位落在双方包围盒 ±2mm 内。按板件名称选 `三合一连接件 / 木榫 / 自攻螺丝 / 铰链 / 滑轨 / 挂衣杆托`；沿接触边按 128–256mm 间距布点，孔距为 32mm 整数倍、距前边 37mm（32mm 系统孔）。数量完全来自真实相邻对数与接触边长。
3. **装配**：7 级结构依赖拓扑（立板→底顶板→层板→背板→桌板→门/抽屉/挂衣杆/电视背板→五金紧固），每块板件出现且仅出现一次；每步 `2 + 0.6×板数 + 0.15×连接件数` 分钟。
4. **成本口径**：整张板计价 `2440×1220/1e6 × 材料单价(MDF80/plywood115/bamboo150 元/m²) × 厚度系数(t/18，6mm 背板取 0.45)` × 真实张数；封边按非背板板件最大面周长 2.5 元/m；连接件按六类单价累加；装配人工 0.6 元/分钟。

## 4. 实测结果

1.0 默认设计（`parseIntent('')` + `optimize`，`bays=2, deskBay=0, shelves=[2,6], 18mm plywood, backPanel=true`）：18 块板件 → **7 张标准板、利用率 64.0%**；**132 个连接件 / 39 组相邻**（三合一 52 + 自攻螺丝 80）；**6 步 / 42.6 分钟**；制造成本 **¥2383.67**（板材 2019.75 + 封边 132.36 + 连接件 206.00 + 人工 25.56）。

契约示例（165cm/1800×2400×500/预算 2000，经 T06+T07 三方案）：

| 方案 | 板件 | 张数 | 排料利用率 | 连接件 | 装配步/分钟 | 制造成本 |
|---|---|---|---|---|---|---|
| balanced | 18 | 7 | 63.7% | 132 | 6 / 42.6 | ¥2668.67 |
| studio | 14 | 4 | 70.6% | 44 | 5 / 25.0 | ¥2074.10 |
| storage-wall | 17 | 6 | 71.9% | 124 | 6 / 40.8 | ¥2246.19 |

> 制造成本按整张板采购、真实五金与工时计算，高于 T07 `evaluateCustom` 的板材面积估算（¥1548.28 / ¥1355.22 / ¥1485.71），属正常口径差异。

6 模块联测（3000mm 宽、desk/open/door/drawer/wardrobe/tv）：51 块板件、14 张板、利用率 66.1%、436 个连接件、7 步 / 110 分钟、¥7300.52，零重叠且全部孔位在包围盒内。

## 5. 测试与 1.0 回归

- `node --test`：5/5 测试文件全部通过（原 4 项 + 新增 1 项含 7 大类断言）。
- `node examples/generate.mjs`：5 份样例与 `git HEAD` 一致（本仓库 `core.autocrlf=true`，`parts.csv` 工作区为 CRLF、Git 规范化后零差异，`git diff --exit-code -- examples/` 通过）。

## 6. 主分支集成提示

- T07 `buildCustomGeometry` 在 `deskHeight ≠ 740` 时自建板件；主分支合并后可改为委托 `buildGeometry`，以同时消费 `design.modules`。
- T07 `design-v3.js` 静态导入 `MATERIALS` 需 T07 分支对 `src/optimizer.js` 的新增导出一并合并。
