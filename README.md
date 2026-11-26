# Exam Tracker

Exam Tracker is a general-purpose exam review console for score tracking, mistake review, image-based notes, and cross-device sync. The project has been upgraded into a Vue3 console application designed for long-term extensibility.

## 使用

```powershell
npm ci
npm run dev
```

本地访问 `http://127.0.0.1:5173/`。

生产构建：

```powershell
npm run build
```

## 当前功能

- Vue3 + Vite + Pinia + Vue Router 控制台架构
- 成绩记录、筛选、分页、详情页与 ECharts 统计图
- 错题记录、按科目和到期日筛选、看原图重做、展开解析和安排下次复习
- 科目管理，支持默认科目排序与自定义科目扩展
- 错题图片多图上传，图片 Blob 本地保存到 IndexedDB
- 备份中心，支持导出、合并导入、覆盖恢复和清空确认
- Supabase Auth/Postgres 多设备同步入口
- Cloudflare R2 预签名上传，图片压缩后存对象存储
- AI 错题图片解析，自动生成标题、知识点和复盘内容
- 数据导入导出，导出时会把图片转为可迁移 Data URL
- PWA 基础缓存，保留移动端使用能力
- 旧静态版本已从仓库移除（原 `public/legacy/` 会进入构建产物，且其 `reset.html` 会注销 Service Worker 并清空预缓存）；需要查阅时见 git 历史

## 数据策略

默认使用 IndexedDB 本地优先存储：

- `subjects`：科目、满分、颜色
- `records`：考试/练习成绩
- `mistakes`：错题、知识点、解析复盘
- `images`：错题图片 Blob

云端同步方案：

- Supabase Auth：账号登录/注册
- Supabase Postgres：科目、成绩、错题、图片元数据
- Cloudflare R2：错题图片本体
- IndexedDB：本地缓存和未登录离线模式

每道错题保留最近 50 次复习明细。同一账号在不同设备上离线重做，联网后会合并历史。复习明细和图片用途也随 JSON 备份导出。旧版历史在升级时自动迁入 IndexedDB。

成绩和错题草稿按账号保存在当前设备，包含所选图片的原文件。重新打开首页或相应的卷子，点「继续上次录入」即可恢复。错题可为图片标记「题面」「我的作答」或「解析」，重做时按需展开后两类。成绩详情的「按题改分」按差额更新卷面、关联成绩和 Excel 汇总。

需要先在 Supabase SQL Editor 执行 `supabase/schema.sql`，然后在 Vercel 配置 `.env.example` 中列出的环境变量。

## AI 解析配置

错题表单的“AI 解析图片”通过 Vercel API `/api/ai-review` 调用 OpenAI 兼容的视觉模型接口。需要在 Vercel 环境变量中配置：

- `OPENAI_API_KEY`：服务端 OpenAI API Key
- `OPENAI_MODEL`：可选，默认 `qwen-vl-plus`
- `OPENAI_BASE_URL`：可选，默认 OpenAI 官方接口；使用 OpenAI 兼容服务时填写

百炼 / 通义千问推荐配置：

```txt
OPENAI_BASE_URL=https://dashscope.aliyuncs.com/compatible-mode/v1
OPENAI_MODEL=qwen-vl-plus
```

AI 解析只会回填表单内容，不会自动保存错题；请检查后再点击保存。

## 部署

Vercel 使用根目录部署：

- Build Command: `npm run build`
- Output Directory: `dist`
- API 位于 `api/state.js`
- 如启用云同步，设置环境变量 `APP_PIN` 并连接 Vercel Blob

当前云同步 API 已兼容 `mistakes` 字段；图片云同步仍建议单独实现上传接口。

## iPad 主屏幕与独立 App 工程

- 主屏幕、启动画面和侧栏共用 `public/icon.svg` 的翻页图标。修改图稿后运行 `npm run gen:icons` 和 `npm run gen:splash`，即可生成各平台图标及 25 种尺寸的深浅两套 iOS 启动图。
- 首页可逐日点选近 7 天的成绩和新增错题，科目筛选对图表也生效。在桌面或连接键盘的 iPad 上按 ⌘K 或 Ctrl+K 可搜索，使用方向键选结果、回车打开、Esc 收起。
- 网页 App 冷启动时，iPadOS 先显示静态启动图，随后网页播放 Score Record 入场动画。通过 `npm run build` 和 `npm run check:pwa` 验证构建产物。真机验收时，联网打开主屏幕图标一次，再从 App 切换器关闭并重开。
- Vue 在首路由和本机档案渲染完成，或档案读取错误界面出现后，向 `document` 发送一次 `score-record:launch-ready`。后续的 iOS 容器可以在页面初始化前监听这个事件，用它交接启动画面，并保留超时退场。
- iPad / iPhone 原生工程由独立仓库维护。[ScoreRecordApp](https://github.com/7Qiii/ScoreRecordApp)

## 在另一台电脑接着开发

用 Codex 打开本仓库。已有检出先运行 `git pull --ff-only`，再用 `git log -4 --oneline` 查看最近提交。每轮面向用户的改动记录在 [更新记录](docs/REDESIGN.md)。

使用 Node.js 22.12 或更高版本。安装依赖后，`npm run check:review` 可单独验证旧档案升级、复习安排和备份往返。错题列表与详情共用 `src/utils/mistakeQueue.js` 的筛选规则，保存复习及同步回执由 `src/stores/tracker.js` 处理。

完整验证可在项目根目录运行：

```sh
npm ci
npm run build
npx playwright install chromium
npm run check
```
