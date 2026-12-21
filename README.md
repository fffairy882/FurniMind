# FurniMind 家具智能设计
[在线设计工作台](https://fffairy882.github.io/FurniMind/) | [项目仓库](https://github.com/fffairy882/FurniMind)

本系统以需求解析、约束优化、三维参数化与工程清单输出构成完整智能设计闭环。运行 node server.mjs，访问 http://127.0.0.1:4173。也可直接使用线上地址。运行 node --test 复现单元及集成测试。

默认需求：1800×2400×500 mm、预算 1500 元、固定种子 42。线上实测生成 6 个可行候选，推荐综合得分 65.76。预算变更为 1000 元后重新计算并通过约束校验。可导出设计档案、STL、BOM 与 SVG。

详情见 docs/，包括规格、设计契约、规则、任务清单、各 Agent 的独立验收证据和交叉评审。估算采用简化设计模型，需在真实制造前核查结构、材料及工艺。

## 三个开发 Agent 与协作证据

从 [协作总览](docs/agent-collaboration.md) 可以追踪独立分支、交接、缺陷修订和验收。各 Agent 在真实开发中分别负责算法、几何、交互；统一通过冻结契约与 P0 集成协调。

- [算法 Agent A](docs/evidence/T01.md) · [独立代码分支](https://github.com/fffairy882/FurniMind/tree/p1/T01-algorithm)
- [几何 Agent B](docs/evidence/T02.md) · [独立代码分支](https://github.com/fffairy882/FurniMind/tree/p1/T02-geometry)
- [界面 Agent C](docs/evidence/T03.md) · [独立代码分支](https://github.com/fffairy882/FurniMind/tree/p2/T03-interface)
- [独立交叉评审与修复复验](docs/review/T01-cross-review.md) · [Git 历史](https://github.com/fffairy882/FurniMind/commits/main/)
- [任务分解](docs/tasks/module-workbreakdown.md) · [可复现交付样例](examples/README.md)
