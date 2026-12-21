# 协作规范
A（算法）负责 src/optimizer.js 与规则库，B（几何）负责 src/geometry.js，C（界面）负责 index.html、style.css 与 src/app.js。P0 管理接口与合并，测试采用交叉评审。所有 Agent 通过 design.md、tasks.json、证据与交接记录实现协调。
状态流转 pending → in_progress → review → done。阻塞写入 blocked_by。Git 提交按任务号、模块、动作标注。成员姓名与账号由真人确认后归档，AI 代码贡献以 Agent 标识记录。
