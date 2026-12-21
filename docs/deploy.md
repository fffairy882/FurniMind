# 部署说明
使用 Node.js 18+ 在项目目录运行 node server.mjs，然后访问 http://127.0.0.1:4173。所有静态资源均可在 GitHub Pages 根目录发布。GitHub 仓库 Settings → Pages → Deploy from a branch → main / (root) → Save；等待实际上线并访问验证。运行 node --test tests/*.test.js 验证单元测试。无运行时外部服务依赖，无密钥。
