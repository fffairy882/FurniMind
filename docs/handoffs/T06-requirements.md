# T06 交接：需求理解与人体工学（`src/requirements.js`）

分支 `p3/T06-requirements`；仅新增 `src/requirements.js`、`tests/requirements.test.mjs`、本文档，未改动 1.0 文件。

## 导出接口

| 导出 | 说明 |
|---|---|
| `ITEM_CATALOG` | 10 类真实物品（笔记本电脑/台式主机/显示器/书籍/手办/收纳盒/打印机/绿植/文件盒/键盘）。`nominal` 保留原始规格（如 `360×250×25`）；`w/h/d` 为摆放后轴向尺寸（mm）：`w` 沿 x、`h` 沿 y（竖直高）、`d` 沿 z（进深），并附 `orientation`（含摆放方向）、`zone`（desk/floor/shelf）、`rotatable`、`unit`。例如书籍竖放 `w=25,h=210,d=150`，笔记本电脑平放 `w=360,h=25,d=250`。 |
| `STYLE_PRESETS` | `原木 / 现代 / 工业`，含 `material`（`bamboo/MDF/plywood`）、`finish`、`hardware`、`palette`、`description`。 |
| `computeErgonomics(userHeight)` | 身高 140–200 cm（越界抛 `RangeError`），返回 mm 且 10mm 取整：`deskHeight=0.44h`、`seatHeight=0.25h`、`eyeHeight=0.79h`、`comfortableShelfMin=0.40h`、`comfortableShelfMax=0.82h`、`reachMin=0.40h`、`reachMax=1.15h`。165cm → 桌面高 730mm。 |
| `parseRequirements(text, defaults={})` | 复用 `parseIntent`；遮蔽「身高…」短语避免 1.0 将 `身高165厘米` 误判为家具高度 1650mm，并补充「数字+米/厘米+宽/高/深」。额外识别身高、风格、物品（中文/阿拉伯数字量词，电脑默认笔记本、含「台式」判台式主机）。仅当命中身高/风格/物品任一项时设 `custom:true` 并附 `userHeight`、`style`、`items`、`ergonomics`、`parsedFacts`；否则与 `parseIntent` 完全等价。 |
| `planStorage(req, parts)` | 输入 `buildGeometry` 的真实 `parts`，返回 `{placements, requiredArea, providedArea, utilization, feasible, issues, shelfSpaces}`。 |
| `describeRequirements(req)` | 人类可读摘要数组（尺寸/预算/功能/人体工学/风格/物品清单/解析置信与未识别提示）。 |

## 装箱算法

1. 从竖板（侧板/竖隔板）x 坐标推导分格区间；从每格水平板（底板/顶板/层板/桌板）y 坐标推导可用层：净高 = 上层板下表面 − 下层板上表面，层板 `shelfY` = 下层板上表面，进深 = 板件 `d`。空间分 `desk`（桌面之上）、`legroom`（桌下）、`shelf`（普通层板）。
2. 按品类区域偏好（desk：桌面→层板→桌下；floor：桌下→层板→桌面；shelf：层板→桌面→桌下）与占地面积降序逐件放置；每件按真实 `w/h/d` 检查层高、进深与剩余宽度，必要时在水平面内旋转 90°（w↔d，高不变）。
3. 书籍等按单本厚度逐本累加宽度，不是面积比例估算；放不下的件数记录原因（`层高不足` / `宽度不足` / `深度不足` / `桌面被占用`）。`requiredArea` 与 `providedArea` 由真实 w×d / 层板宽×深 求和（m²），`utilization = requiredArea / providedArea`，`feasible = issues 为空且全部 assigned === total`。

## 测试

`node --test`：14 项全部通过（原有 4 项 + 新增 10 项），覆盖目录与预设、人体工学与越界、完整示例（width=1800/height=2400/budget=2000/165cm/原木/laptop=1/book=30/desk=true）、中文数字与单位换算、1.0 等价性、真实板件全部放得下 / 250 本书超限 / 层高不足 / 桌面被占用 / 零物品 / 空板件 / 未知物品。

## 对下游 Agent 的约束说明

- **Agent B（design-v3）**：调用 `parseRequirements` 获取 `req.custom/ergonomics/items`；生成方案时把 `design.deskHeight = req.ergonomics.deskHeight`，`verifySolution` 中直接调用 `planStorage(req, parts)` 并以 `feasible`、`issues` 作为收纳校验依据。
- **Agent C（manufacturing / geometry 扩展）**：当前 `buildGeometry` 桌板中心固定为 `740 - t/2`，未消费 `design.deskHeight`。custom 模式需按 `design.deskHeight` 生成桌板坐标（同时按该高度推导桌格层板起点），否则人体工学桌面高与板件坐标、装箱结果不一致；1.0 未传 `deskHeight` 时必须保持 740mm 与既有输出逐字节一致。
- **界面集成**：`describeRequirements(req)` 可直接逐行展示；`STYLE_PRESETS[name].finish/hardware` 可作主题色。契约第 1 节示例中的 `laptop w:360,h:250,d:25` 是物体规格写法，本模块统一采用轴向 w/h/d 并在 `orientation` 与 `nominal` 中说明，下游计算请读取 `item.w/h/d` 与 `orientation`，勿混用。
