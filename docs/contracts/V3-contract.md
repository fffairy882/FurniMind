# FurniMind V3 接口契约（冻结版）

> 三个开发 Agent 并行开发的唯一契约。所有新功能必须**真实计算**，不得写死结果或使用虚构数据；1.0 公开接口 `parseIntent / evaluate / optimize / buildGeometry / exportSTL / exportBOM / exportSVG` 与默认输出必须保持逐字节一致。

## 0. 坐标与单位约定

- 长度单位统一 **mm**，货币 **CNY（元）**，时间 **分钟**。
- 坐标沿用 `geometry.js`：**x** 向右、**y** 向上、**z** 朝向用户（STL 导出时转换为 z-up）。
- 每块板件 `{id, name, x, y, z, w, h, d, material}`，`x/y/z` 为几何中心，`w/h/d` 为轴向尺寸。
- 标准板材：`2440 × 1220 mm`，锯缝 `kerf = 4 mm`；板厚取 `15 / 18 / 21 mm`；背板 `6 mm`。

## 1. 需求对象 `req`

```js
{
  // 1.0 字段（保持兼容）
  width: 1800, height: 2400, depth: 500, budget: 1500, seed: 42,
  weights: { storage: 0.4, cost: 0.3, stability: 0.3 },
  needs:   { desk: true, storage: true, display: true },
  // V3 新增字段
  custom: true,                 // 是否启用真实定制需求流程
  userHeight: 165,              // 身高 cm，范围 140–200，默认 170
  style: '原木',                 // '原木' | '现代' | '工业'
  items: [                      // 需要收纳/摆放的真实物品
    { kind:'laptop', label:'笔记本电脑', count:1, w:360, h:250, d:25, unit:'台' }
  ]
}
```

## 2. 设计基因 `design`

```js
{
  // 1.0 基因
  bays: 3, deskBay: 0, shelves: [2,3,2], thickness: 18,
  material: 'plywood', backPanel: false,
  // V3 可选扩展（moduleLibrary 模式下使用）
  modules: [
    { type:'desk', shelves:0 }, { type:'open', shelves:2 }, { type:'door', shelves:1 }
  ],
  layout: 'balanced',           // 'balanced' | 'studio' | 'storage-wall'
  finish: '原木',
  deskHeight: 720               // 由身高计算，仅在 custom 模式使用；1.0 固定 740
}
```

合法模块类型：`open | desk | door | drawer | wardrobe | tv`。

## 3. Agent A — 需求理解与人体工学（`src/requirements.js`）

| 导出 | 签名与返回 |
|---|---|
| `ITEM_CATALOG` | 真实物品尺寸字典，至少包含：笔记本电脑、台式主机、显示器、书籍、手办、收纳盒、打印机、绿植、文件盒、键盘 |
| `STYLE_PRESETS` | 三种风格对应的推荐材料、饰面色板与五金色 |
| `computeErgonomics(userHeight)` | 返回 `{deskHeight, seatHeight, reachMax, reachMin, eyeHeight, comfortableShelfMin, comfortableShelfMax}`（mm）。基准公式：桌面高 = 身高×0.44 取 10mm 整（165cm→730mm，允许 700–780）；坐姿眼高 = 身高×0.79；舒适取物区 = 身高×0.40 ~ 身高×0.82；站立最大取物高 = 身高×1.15 |
| `parseRequirements(text, defaults={})` | 复用 `parseIntent` 解析 1.0 字段；额外解析身高（`165厘米/165cm/身高165`）、风格（`原木色/原木/木质/现代/极简/工业风`）、物品（数量+品类，如`30本书`、`一台电脑`、`2个收纳盒`）。返回 `req`（含 `custom:true`、`items`、`ergonomics`、`parsedFacts: string[]`）。无定制信息时不设置 `custom`（保持 1.0 行为） |
| `planStorage(req, parts)` | 基于**实际生成的板件 `parts`** 计算各格可用层板空间，把 `req.items` 按真实尺寸做逐层/逐格装箱分配，返回 `{placements:[{kind,label,assigned,total,ok,reason,bay,shelfY}], requiredArea, providedArea, utilization, feasible, issues:string[]}`。必须按件数计算占用面积/长度，不得用比例估算 |
| `describeRequirements(req)` | 返回人类可读解析摘要数组，供界面展示 |

## 4. Agent B — 智能设计与方案验证（`src/design-v3.js` + `src/optimizer.js` 增量）

**约束**：`src/optimizer.js` 中 1.0 的 `parseIntent / evaluate / optimize` 不得改变输出结果；仅可**新增导出**（例如 `MATERIALS`、`MODULE_TYPES`）。

| 导出 | 签名与返回 |
|---|---|
| `generateLayouts(req)` | 输入真实需求 `req`，调用 `optimize` 与形态模板 + 局部搜索，生成 **3 个布局/外观明显不同** 的可行方案；返回 `[ {id, name, layout, design, metrics, verification, parts, storagePlan, ergonomics, description} ]`。若无可行解，返回包含冲突诊断的对象数组，`feasible:false` 且给出具体修复建议 |
| `evaluateCustom(req, design, context={})` | 调用 `buildGeometry(req, design)` 得到真实 `parts`；综合成本、收纳、结构、人体工学、材料利用率、制造成本，返回 `{cost, storage, stability, ergonomics, comfort, materialUtilization, manufacturingCost, structuralScore, materialArea, violations, warnings}`。成本与面积必须由真实板件计算 |
| `structuralCheck(req, design, parts)` | 校验：层板挠度代理（简支梁均布载荷 `δ=5qL⁴/(384EI)`，E 按材料取值，厚度 t 影响 I=bt³/12）、立板高厚比、跨度、桌板净深、层间净高、重心/抗倾覆代理。返回 `{pass, checks:[{name, value, limit, ok, unit, advice}]}` |
| `verifySolution(req, design, context={})` | 汇总 `structuralCheck` + `planStorage` + 人体工学检查 + 预算检查，返回 `{pass, items:[{stage, name, ok, detail, severity}], score}` |

## 5. Agent C — 制造闭环与工程导出（`src/manufacturing.js` + `src/geometry.js` 增量）

**约束**：`src/geometry.js` 中 1.0 的 `buildGeometry / exportSTL / exportBOM / exportSVG` 对 1.0 设计必须逐字节一致；当 `design.modules` 存在时可扩展生成柜门/抽屉/挂衣杆/电视背板等板件。可新增导出，不得破坏旧导出。

| 导出 | 签名与返回 |
|---|---|
| `nestPanels(parts, req, options={})` | 2440×1220 标准板 2D 排料（MaxRects /  Guillotine 最佳适合递减，含 4mm 锯缝、可选旋转、纹理方向约束），返回 `{sheet:{w:2440,h:1220}, sheets:[{id,placements:[{partId,name,x,y,w,h,rotated}],usedArea,utilization}], totalArea, sheetArea, utilization, wastePercent, sheetCount, unplaced:[], kerf:4}`。所有排料矩形必须在板内且互不重叠 |
| `planConnectors(parts, design, req)` | 依据板件**真实相邻关系**生成三合一连接件、木榫、自攻螺丝、铰链、滑轨的位置与数量（32mm 系统孔位），返回 `{connectors:[{id,type,partA,partB,x,y,z,spec}], summary:{...}, total}`。坐标必须落在所涉及板件范围内 |
| `planAssembly(parts, connectors, design)` | 按结构依赖（立板→底顶板→层板→背板→桌板→门/抽屉/五金）拓扑排序，返回 `{steps:[{step,title,parts:[id],connectors:[id],instruction,tool,durationMin}], totalSteps, totalMinutes, order}`。每块板件必须且仅出现一次，依赖顺序不得倒置 |
| `manufacturingCost(req, design, parts, nesting, connectors, assembly)` | 依据真实用板张数、封边总长、连接件数量、装配工时计算 `{sheetCost, edgeBandingCost, connectorCost, laborCost, total, breakdown}` |
| `exportNestingSVG(nesting, req)` | 排料图 SVG，含每张板编号、板件轮廓、尺寸标注、利用率 |
| `exportConnectorCSV(connectors)` | 连接件与孔位清单 CSV（UTF-8 BOM） |
| `exportAssemblyJSON(assembly)` | 分步装配数据 JSON |
| `exportManufacturingReportHTML(req, design, context)` | 可打印制造说明书 HTML（含排料/五金/装配/成本） |

## 6. 集成与验收红线

1. `node --test` 全部通过；1.0 的 4 项原测试与 `examples/generate.mjs` 五份样例与 main 分支逐字节一致。
2. 三个 Agent 各自独立分支、独立测试、真实提交与交接文档；主分支合并时做跨模块评审并记录真实问题与修复。
3. 示例输入「我身高165厘米，想在1.8米宽的空间里设计一个带书桌、书架和储物柜的组合家具，能够放置电脑和30本书，喜欢原木色，预算2000元。」必须能解析出 165cm、1800mm、2000元、原木色、电脑与 30 本书，生成 3 个不同方案，桌面高度按身高计算，物品规划与排料/装配/成本全部由真实板件联动计算。
4. 正常 / 边界 / 失败场景均需测试：预算过低、身高越界、深度不足、无可行解、未知物品、非法输入。
