# 可复现的工程交付样例

## 1.0 默认设计（根目录 5 份文件）

执行 `node examples/generate.mjs`，使用 1.0 真实算法和几何模块重新生成默认需求的推荐方案：`design.json`、`optimization.json`、`parts.csv`、`model.stl`、`drawing.svg`。默认输入 1800 × 2400 × 500 mm、预算 1500 元、随机种子 42，与 `03_工程交付样例/` 逐字节一致。

## V3 真实定制需求（`v3-demo/`，13 份文件）

执行 `node examples/generate-v3.mjs`，从真实需求「身高165厘米、1.8米宽、电脑1台、书籍30本、原木色、预算2000元」生成三种方案并输出推荐方案的全流程工程文件：

| 文件 | 内容 |
|---|---|
| `requirement.json` | 原始输入、结构化需求与解析事实 |
| `layouts.json` | 三种布局的设计基因、指标与验证结果 |
| `design.json` | 推荐方案的完整板件坐标、BOM、物品装箱与验证 |
| `optimization.json` | 三方案得分与真实制造成本拆分 |
| `model.stl` / `parts.csv` / `cut-list.csv` / `drawing.svg` | 三维模型、BOM、切割清单（含封边工艺）、正侧视尺寸图 |
| `nesting.svg` / `hardware.csv` / `drilling.svg` | 标准板排料图、连接件与孔位清单、32mm 孔位图 |
| `assembly.json` / `manufacturing-report.html` | 分步装配数据与可打印制造说明书 |

成本、挠度、排料、连接件与工时均为课程概念设计代理模型，制造前需进行工程复核。
