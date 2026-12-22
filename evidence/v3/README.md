# V3 真实系统截图与验证证据

本目录由 `node tests/browser-check.mjs` 在真实 Chrome headless 中打开 `离线设计工作台.html` 自动生成，截图与检查报告均为真实运行产物，未做手工修饰。

| 文件 | 内容 | 对应答辩要点 |
|---|---|---|
| `01-v3-fullflow.png` | 标准案例首屏：三布局卡片、165cm→730mm 解析事实、物品 30/30 落位、结构/预算验证、标准板排料图与 63.7% 利用率 | 需求理解 → 智能设计 → 方案验证 → 成果交付闭环 |
| `02-assembly-step.png` | 装配动画第 1 步：三维场景仅显示立板并高亮本步 3 块板件，右侧步骤清单显示真实板件/连接件/工时 | 装配顺序规划与三维分步动画 |
| `03-explode-view.png` | 收纳强化型 + 爆炸图视图 | 多方案对比与结构可解释性 |
| `04-conflict-diagnosis.png` | 300 元低预算冲突诊断与最低可行预算建议 | 失败场景与约束冲突处理 |
| `05-scene-detail.png` | 均衡工作型三维近景：书桌区 730mm 标注、深木色桌面、笔记本电脑、30 本书与座椅 | 真实功能分区与物品落位可视化 |
| `06-scene-studio.png` / `07-scene-storage.png` | 开放展示型 / 收纳强化型的三维近景对照 | 三布局功能分区差异 |
| `browser-check.json` / `browser-check-online.json` | 19 项端到端检查逐项结果与 JS 异常记录（none），分别对应离线与在线系统 | 可复现的自动化验收证据 |

对应的真实案例工程交付文件位于 `examples/v3-demo/`（13 份），跨模块评审记录位于 `docs/review/V3-cross-review.md`。
