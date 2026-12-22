# V3 跨模块评审与修复记录（真实执行记录）

> 评审时间：2026-12-23。对象：T06（需求/人体工学）、T07（智能设计/方案验证）、T08（制造闭环/工程导出）三条独立分支合并结果。

## 评审方法

1. 将 `p3/T06-requirements`、`p3/T07-design-verification`、`p3/T08-manufacturing` 以 `--no-ff` 合并到 `p3/V3.0-custom-fullflow`；
2. 运行 `node --test`（22 项）与 `node examples/generate.mjs`（1.0 回归）；
3. 以契约示例输入执行端到端诊断，交叉比对 `design-v3.js`、`geometry.js`、`manufacturing.js` 的真实计算输出。

## 发现并修复的真实问题

| 编号 | 问题 | 证据 | 修复 |
|---|---|---|---|
| V3-CR-01 | T07 的 `buildCustomGeometry` 与 T08 扩展后的 `buildGeometry` 出现两套几何实现，存在漂移风险 | 示例 3 方案逐板件比对虽一致，但维护成本与冲突风险高 | `buildCustomGeometry` 统一委托 `buildGeometry`，保持单一几何内核 |
| V3-CR-02 | T07 `evaluateCustom` 使用近似排料与经验公式估算 `manufacturingCost`，与 T08 的真实 MaxRects 排料/连接件/装配成本不一致（差额可达千元） | 示例 balanced 方案：近似值与真实制造成本 ¥2668.67 不符；材料净料 ¥1548.28 与整板采购成本差异未向用户解释 | `evaluateCustom` 直接调用 `nestPanels / planConnectors / planAssembly / manufacturingCost`，`materialUtilization` 与 `manufacturingCost` 全部取自真实制造计算；`verifySolution` 增加「全流程制造成本」检查项，说明净料与整板采购口径差异 |
| V3-CR-03 | 人体工学与几何的桌高上限冲突：身高 180cm 推荐桌面高 790mm，T08 的 `buildGeometry` 仅允许 ≤780mm，导致 `generateLayouts` 抛出「无法生成家具设计方案」 | `node --test` 中「人体工学：165cm/180cm」用例失败 | 将 `geometry.js` 的 `deskHeight` 合法上限放宽至 800mm（仍满足 H−2t 约束），22/22 测试通过 |
| V3-CR-04 | 修复 V3-CR-02 时局部变量 `manufacturingCost` 遮蔽同名导入函数，触发 TDZ `ReferenceError` | 5 项测试失败 | 局部变量改名 `mfgTotal`，保持导入函数可见 |

## 回归与一致性核验

- `node --test`：**22/22 通过**（含 1.0 原 4 项与 T06/T07/T08 新增 18 项）。
- `node examples/generate.mjs`：生成 5 份默认交付文件，`git diff --stat examples/` 为空，与 main 分支逐字节一致。
- 示例输入「我身高165厘米，想在1.8米宽的空间里设计一个带书桌、书架和储物柜的组合家具，能够放置电脑和30本书，喜欢原木色，预算2000元。」的 3 方案核验：

| 方案 | 净料成本 | 全流程制造成本（与制造报告一致） | 标准板利用率 | 物品分配 | 桌板高 | 验证 |
|---|---|---|---|---|---|---|
| balanced 均衡工作型 | ¥1548.28 | ¥2668.67 | 63.7% | 电脑 1/1、书籍 30/30 | 730mm | 通过 |
| studio 开放展示型 | ¥1355.22 | ¥2074.10 | 70.6% | 电脑 1/1、书籍 30/30 | 730mm | 通过 |
| storage-wall 收纳强化型 | ¥1485.71 | ¥2246.19 | 71.9% | 电脑 1/1、书籍 30/30 | 730mm | 通过 |

## 已知边界（诚实声明）

- 预算 ¥2000 对应 1.0 口径的板件净料 + 基础五金成本；全流程制造成本另含整张标准板采购余料、封边、连接件与装配工时，可能高于预算，界面以警告而非硬失败呈现，便于演示「材料利用率影响制造成本」的工程权衡。
- 挠度、承重、工时与材料单价均为教学代理模型，制造前需按实际工艺与荷载复核。
