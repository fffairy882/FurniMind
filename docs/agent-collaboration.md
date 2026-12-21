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

## 飞书协作镜像

主看板包含 13 项任务，将算法、几何和交互拆分到具体模块及验收条件；两个成员均已获得编辑权限。看板验收状态表示技术成果状态。组员的个人实际参与及确认由各成员本人负责。团队私有链接与联系方式保留在内部。
