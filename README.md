# 模块化家具智能设计系统 · FurniMind

面向小空间家具设计，以约束规则、多目标遗传优化和参数化建模实现从个性化需求到工程交付的闭环。用户输入空间尺寸、预算、学习/收纳/展示等功能需求，系统自动搜索多个可行候选，比较成本、收纳能力和结构合理性代理评分，并生成可交互查看的三维家具模型及工程文件。

[在线设计工作台](https://fffairy882.github.io/FurniMind/) · [工程交付样例](examples/) · [多 Agent 协作记录](docs/agent-collaboration.md) · [测试说明](docs/tests.md)

![实际运行界面](docs/evidence/T03-ui.png)

## 核心功能

| 功能 | 实际实现 |
|---|---|
| 需求解析与约束 | 读取中文尺寸、预算、功能和偏好；检查桌板净宽/净深、层间净高、跨度及预算等规则 |
| 多目标方案生成 | 默认 48 个初始候选、24 代演化，通过可行性优先、Pareto 等级与综合评分比较不同方案 |
| 交互三维预览 | 根据选中候选的实际板件尺寸与坐标在 Canvas 中绘制模型，支持旋转、缩放及视角切换 |
| 优化过程展示 | 候选指标、迭代最佳/平均得分曲线、四个规则驱动阶段的执行日志 |
| 工程文件交付 | 下载 JSON 设计档案、STL 三维模型、CSV 格式 BOM 板件清单和 SVG 尺寸图 |

系统运行时使用浏览器本地的规则与算法模块。改变预算、空间尺寸或评价偏好，可以重新生成候选并切换工程输出。

## 运行与复现

在线使用无需安装。需要本地运行时，在项目根目录使用 Node.js（测试环境 v24.24.0）：

```bash
node server.mjs
```

打开 `http://127.0.0.1:4173`。执行下列命令可复现测试和默认工程交付样例：

```bash
node --test
node examples/generate.mjs
```

默认需求为 1800 × 2400 × 500 mm、预算 1500 元、三种功能启用、权重 40/30/30、种子 42。实际生成 6 个可行候选，推荐方案估算成本 1377.34 元、综合得分 65.76（固定基准 55.66）、18 个板件。预算降低到 1000 元可以重算；300 元压力测试返回未找到可行方案的提示与冲突信息。

## 系统架构

```mermaid
flowchart LR
    UI[用户输入与交互] --> A[optimizer.js<br/>需求解析与多目标优化]
    A --> C[候选方案与迭代记录]
    C --> G[geometry.js<br/>参数化板件与 BOM]
    G --> V[app.js<br/>三维展示与文件下载]
    V --> UI
```

需求、候选和板件数据通过 [接口契约](docs/design/design.md) 统一。算法与几何采用一致的尺寸公式；模型、材料清单和工程文件由同一组选定参数计算。

## 仓库结构与交付成果

| 路径 | 内容 |
|---|---|
| [`src/optimizer.js`](src/optimizer.js) | 需求解析、约束评价、遗传优化与候选推荐 |
| [`src/geometry.js`](src/geometry.js) | 参数化家具板件、BOM 及 STL/CSV/SVG 输出 |
| [`src/app.js`](src/app.js) | 交互界面、三维投影、候选选择、曲线、日志及下载 |
| [`tests/`](tests/) | 几何与集成测试；4 项测试通过，包含 30 种几何组合及异常输入 |
| [`docs/`](docs/) | 需求规格、设计契约、规则库、任务、交接、独立评审及验收证据 |
| [`examples/`](examples/) | 默认需求的真实计算交付样例和可复现生成脚本 |

直接查看或下载默认设计成果：

- [设计档案（JSON）](examples/design.json)：需求、推荐候选、板件坐标和 BOM。
- [优化记录（JSON）](examples/optimization.json)：迭代历史、基准及候选列表。
- [三维模型（STL）](examples/model.stl)：由板件几何生成的三角面模型。
- [材料清单（CSV）](examples/parts.csv)：板件名称、尺寸、材料和数量。
- [尺寸图（SVG）](examples/drawing.svg)：正视及侧视概念尺寸图。
- [生成脚本](examples/generate.mjs)：调用真实算法和几何内核重建上述文件。

## 多人团队与多 Agent 开发协作

开发过程中，由 P0 统一接口及验收口径，三个开发 Agent 在同一工作区分工、交接和交叉评审，分别使用独立 Git 分支。飞书任务看板用于团队任务分解、技术验收状态同步及成员复核。

| 角色 | 主要成果 | 可核验记录 |
|---|---|---|
| A 算法 Agent | 意图解析、约束规则、Pareto 搜索 | [独立分支](https://github.com/fffairy882/FurniMind/tree/p1/T01-algorithm)、[T01 验收](docs/evidence/T01.md) |
| B 几何 Agent | 参数化板件、工程导出、交叉评审 | [独立分支](https://github.com/fffairy882/FurniMind/tree/p1/T02-geometry)、[T02 验收](docs/evidence/T02.md) |
| C 界面 Agent | 需求交互、三维显示、下载和浏览器回归 | [独立分支](https://github.com/fffairy882/FurniMind/tree/p2/T03-interface)、[T03 验收](docs/evidence/T03.md) |
| P0 集成协调 | 契约冻结、合并、集成测试与线上发布 | [集成验证](docs/evidence/T04.md)、[线上验证](docs/evidence/T05.md) |

实际交叉评审中，B 发现 400 mm 柜体在启用 6 mm 背板时，桌板实际净深为 394 mm，而算法仍判为可行；A 改为检查实际净深，B 重新执行定向断言，确认违规被正确识别。详见 [原始评审与复验记录](docs/review/T01-cross-review.md)。独立分支、评审后合并及发布过程可在 [实际提交历史](https://github.com/fffairy882/FurniMind/commits/main/) 中查看；任务分解见 [13 项模块任务](docs/tasks/module-workbreakdown.md)。

## 适用边界与后续改进

这是教学用途的概念设计系统。材料价格、跨度和稳定性评价均采用简化假设，制造前需要结合实际材料、连接结构、工艺公差、荷载及结构安全验证。STL、BOM、SVG 是由真实几何计算生成的设计交付样例。系统可进一步扩展更多家具类型、实际报价、工程仿真及人机协同设计能力。
