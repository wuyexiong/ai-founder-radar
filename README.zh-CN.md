<div align="center">
  <h1>AI Founder Radar</h1>
  <p><strong>每天 5 分钟，一站式获取全球出海、AI、Micro-SaaS 与独立 App 的新品趋势、真实 MRR 营收拆解与海外用户痛点。</strong></p>

  <p>
    <a href="https://radar.aibuildon.com"><strong>在线访问看板</strong></a> ·
    <a href="https://radar.aibuildon.com/zh">简体中文</a> ·
    <a href="https://radar.aibuildon.com/zh-TW">繁體中文</a> ·
    <a href="https://radar.aibuildon.com/en">English</a> ·
    <a href="https://radar.aibuildon.com/ja">日本語</a>
  </p>

  <p>
    <a href="https://radar.aibuildon.com"><img src="https://img.shields.io/badge/Live-radar.aibuildon.com-F38020?style=flat-square&logo=cloudflare&logoColor=white" alt="在线预览" /></a>
    <a href="https://github.com/wuyexiong/ai-founder-radar/actions/workflows/radar-cron.yml"><img src="https://img.shields.io/github/actions/workflow/status/wuyexiong/ai-founder-radar/radar-cron.yml?branch=main&style=flat-square&label=Daily%20Sync" alt="每日自动同步状态" /></a>
    <img src="https://img.shields.io/badge/Astro-6%20Hybrid-BC52EE?style=flat-square&logo=astro&logoColor=white" alt="Astro 6 Hybrid" />
    <img src="https://img.shields.io/badge/Cloudflare-Workers%20%2B%20D1-F38020?style=flat-square&logo=cloudflareworkers&logoColor=white" alt="Cloudflare Workers + D1" />
    <a href="./LICENSE"><img src="https://img.shields.io/badge/License-MIT-64748B?style=flat-square" alt="MIT License" /></a>
  </p>

  <p>
    <a href="./README.md">English</a> | <strong>简体中文</strong>
  </p>
</div>

<br />

<a href="https://radar.aibuildon.com/zh">
  <img src="./.github/assets/preview-zh.webp" alt="AI Founder Radar — 中文实时看板预览" width="100%" />
</a>

---

## 为什么做 AI Founder Radar？

市面上的大多数 AI 早报充斥着大厂融资通稿与大模型跑分参数，对真正想做产品变现的开发者、互联网产品经理和一人公司创业者参考价值有限。**AI Founder Radar** 专为真实商业信号打造：

1. **拒绝参数水文，只筛真实商业信号** — 自动剔除大厂常青树 App、无商业模式的纯玩具 Demo 与社区水贴，聚焦单人/小团队可交付的 Micro-SaaS、高内购增长移动应用与高付费意愿甲方痛点。
2. **固定「商业三要素」3 秒扫读结构** — 每条海外一手动态均由大模型离线清洗去重，严格提炼为三行高密度情报：
   - `📌 是什么`：一句话讲清目标人群与解决的具体痛点场景；
   - `💵 怎么赚`：提取实名验证 `$MRR` / `$ARR`、定价策略、SEO/社媒获客渠道或挂牌估值倍数；
   - `💡 抄作业`：独立开发者与产品团队可切入的细分微创新切口、本地化机会或避坑提示。
3. **原生四语种 SEO 与 AI 检索友好归档** — 内置 `/en`、`/zh`、`/zh-TW`、`/ja` 对称路由、每日静态归档（`/[locale]/daily/YYYY-MM-DD`）、语义化详情页、Markdown 孪生页（`.md` 及 `Accept: text/markdown`）、`llms.txt` / `llms-full.txt`、四语种 RSS 2.0 订阅源与 IndexNow 自动推送。

---

## 8 大海外一手商业信源矩阵

每日一次美西收官全量同步（`23:30 PT` / `America/Los_Angeles` 自动适配夏冬令时，对应北京时间 `14:30` / `15:30`，在 Product Hunt `00:01 PT` 换榜前 31 分钟完成），采集管线并行扫描以下 8 大海外一手渠道，执行 URL 规范化、批内及近 3 日跨源同产品交叉验证合并、满 30 天营收/排名跃升增长里程碑重入榜、单源健康度审计（`sync_runs` 连续零产出自动告警）与商业参考价值打分（`1.0 ~ 10.0`，低于 `6.3` 自动淘汰）：

| 信源平台 | 信号类型 | 采集方式 | 核心商业看点 |
| :--- | :--- | :--- | :--- |
| **TrustMRR** | 实名验证营收 | 公开榜单与在售项目提取 | Stripe / Polar / RevenueCat 官方流水验证的真实 `$MRR` 与 SaaS 挂牌叫价倍数 |
| **App Store（美区 & 日区）** | 出海内购黑马 | Apple iTunes 六大畅销榜 JSON | 覆盖美/日区效率（`6007`）、工具（`6002`）、摄影录像（`6008`）、健康健美（`6013`）、教育（`6017`）与商务（`6000`）六大高内购畅销榜，自动剔除大厂与硬件配套 App |
| **Product Hunt** | 每日新品首发 | 官方 Atom / RSS 源 | 当日高票 SaaS 工具、自动化工作流与垂直场景 AI 新品 |
| **Hacker News (`Show` & `Ask HN`)** | 极客产品与 B2B 痛点 | HN Algolia + Firebase 接口 | 双轨抓取具备变现潜力的 `Show HN` 原创工具，以及 `Ask HN` 技术决策者求购/平替痛点帖与高赞回答 |
| **GitHub Trending + 7 日新锐** | 开源商业化切口 | 每日飙升榜 + Search API | 当日飙升仓库 + 近 7 天新诞生的高星宽松协议（MIT/Apache）AI 与效率工具 |
| **Indie Hackers** | 实战变现复盘 | 社区热门帖提取 | 独立开发者从 0 到 `$10k+ MRR` 的冷启动获客拆解、定价实验与踩坑复盘 |
| **Acquire.com** | 盈利项目估值 | 公开挂牌精选 | 已盈利微型 SaaS 的年化营收（ARR）、净利润率与出售估值倍数 |
| **Reddit（7 大创业与真甲方版块）** | 行业甲方痛点与变现 | `r/shopify`、`r/smallbusiness`、`r/Bookkeeping`、`r/SomebodyMakeThis`、`r/SaaS`、`r/microsaas`、`r/AppBusiness` | 海外跨境卖家、小微老板与财税从业者求插件/嫌贵吐槽的高意向甲方需求，叠加移动内购与 SaaS 复盘 |

---

## `$0` 成本全自动边缘系统架构

```mermaid
flowchart LR
  Cron["⏰ Cloudflare Cron 巡检 + GitHub Actions (每日 23:30 PT / 北京 14:30–15:30)"] --> Collectors["📡 8 大海外信源并行采集 + 跨源归并 + sync_runs 审计"]
  Collectors --> Distiller["🧠 离线 AI 商业透镜四语种提炼 (简/繁/英/日)"]
  Distiller --> D1[("🗄️ Cloudflare D1 (SQLite + FTS5 中日韩分词)")]
  D1 --> Build["🏗️ 拉取快照 → Astro 6 静态热页构建 + Wrangler 发布"]
  Build --> Edge["⚡ Cloudflare Workers Static Assets (0ms CPU) + Hono 边缘网关"]
  Build --> Post["🌍 全球 300+ 节点清缓存 · IndexNow · Resend 早报"]
```

### 技术栈与云服务清单（全链路 `$0` 免费配额）

- **Web 与边缘运行时**：[Astro 6](https://astro.build/)（Hybrid 混合渲染 + `@astrojs/cloudflare`）+ [Preact Islands](https://preactjs.com/)（`client:idle` 轻量孤岛，总计 `~65 KB` gzip）+ [Hono](https://hono.dev/) 边缘网关，托管于 **Cloudflare Workers & Static Assets**（首页/专题热页 `0ms` Worker CPU，动态详情/检索 `< 10ms` CPU）。
- **界面与交互**：[Tailwind CSS v4](https://tailwindcss.com/) + [Lucide Preact](https://lucide.dev/) — 编辑部极简风浅色/深色双主题、`tabular-nums` 等宽商业数字、`⌘K` 跨期 FTS5 全文搜索、X 分享卡片画布工坊、本地收藏夹（支持 Markdown / JSON 便携导出与备份恢复）。
- **数据库与全文检索**：[Cloudflare D1](https://developers.cloudflare.com/d1/)（原生边缘 SQLite + `WITHOUT ROWID` `signal_topics` + `rowid` 对齐 `signal_fts` FTS5 中日韩 Bigrams 分词 + 覆盖索引零回表）— 未配置 D1 时自动降级读取内置样本库 [`local-signals.json`](./src/data/local-signals.json)。
- **离线 AI 提炼引擎**：支持 [Google Gemini API](https://ai.google.dev/)（Flash-Lite / Flash 自动轮换）、OpenAI 兼容接口（DeepSeek / 硅基流动），或本机 Apple Silicon **Rapid-MLX / Ollama** 本地大模型 + `opencc-js` 台湾正体字词转换（仅离线运行，绝不进入 Worker 包体）。
- **安全与观测**：Cloudflare Turnstile 人机校验、Web Crypto 加盐 SHA-256 滑窗限流、严格 CSP/HSTS 响应头、Cloudflare Web Analytics，以及可选 PostHog / GA4 / Microsoft Clarity 埋点。
- **自动化与商业化基建**：[GitHub Actions](https://github.com/features/actions) 每日原子发刊流水线（`radar-cron.yml`）+ 零 LLM 消耗代码推送自动部署（`deploy-web.yml` + `--web-only` 缓存清理）+ Cloudflare Cron Watchdog 自愈巡检 + 创始人自助投稿与 Featured 置顶通道（`/[locale]/submit`）+ [Resend](https://resend.com/)（Double Opt-In 双重确认与 RFC 8058 一键退订）+ 飞书/Slack/Discord/Telegram/Bark 运维告警 Webhook。

---

## 5 分钟本地启动与部署

### 阶段 1：零配置开箱预览（无需申请任何数据库或 API Key）

```bash
git clone https://github.com/wuyexiong/ai-founder-radar.git
cd ai-founder-radar
npm install
npm run dev
```

浏览器打开 `http://localhost:4321` —— 当未同步本地 D1 数据时，系统会自动降级读取内置的四语种精选样本数据（[`src/data/local-signals.json`](./src/data/local-signals.json)）。

> **本地 `npm run dev` 双数据源说明**：首页、Topic/Source 专题页、RSS、Sitemap 与 `llms*.txt` 读取本地 `.cache/build-snapshot.json`（文件更新后会自动热重载，缺失时降级读 `local-signals.json`）；历史归档页（`/[locale]/daily/[date]`）、详情页（`/[locale]/signal/[id]`）与搜索接口读取 `.wrangler/state/` 下的本地模拟 D1 SQLite。开发态会自动跳过产线统计脚本，避免 `localhost` 产生 CORS 报错或污染线上数据。

### 阶段 2：一键同步产线 D1 数据到本地开发（只读、`$0` 成本）

如需让本地 `npm run dev` 与产线数据保持完全一致（同时避免首页与详情页不同步导致的 404，以及绕开 Cloudflare `wrangler d1 export --remote` 不支持 FTS5 虚表的限制）：

```bash
# 提前通过 `npx wrangler login` 登录一次（或在 .env.local 配置 CLOUDFLARE_ACCOUNT_ID + CLOUDFLARE_API_TOKEN）
npm run sync:local-from-prod       # 首次全量镜像同步
npm run sync:local-from-prod:inc   # 日常增量同步（按本地 MAX(date_key) 回溯 3 天，大幅降低 D1 读取）
```

`npm run sync:local-from-prod` 会按序完成：
- 自动补齐本地 Wrangler D1 Schema 迁移（`wrangler d1 migrations apply ai-founder-radar-db --local`）。
- 仅以**只读**主键游标分页（或 `--incremental` 3 天回溯窗口索引）从远端 D1 拉取公开业务表（`daily_stats`、`hub_stats`、`corpus_meta`、`signal_items`），**0 远端写入、0 Worker 请求**，且**绝不拉取** `newsletter_subscribers` / `user_feedback` / `product_submissions` 等隐私表。
- 在本地单个 SQLite 事务内原子写入并离线重建 `signal_topics` 与 `rowid` 1:1 对齐的 `signal_fts`（FTS5 中日韩分词表）。
- 直接基于同步后的本地 SQLite 重新生成 `.cache/build-snapshot.json`（**0 额外远端 D1 读取**）。

### 阶段 3：初始化 Cloudflare D1、运行采集与部署上线

```bash
# 推送 SQLite + FTS5 表结构迁移至本地或远端 Cloudflare D1
npx wrangler d1 migrations apply ai-founder-radar-db --local
# 生产库迁移：
npx wrangler d1 migrations apply ai-founder-radar-db --remote

# 在 .env.local 中配置 CLOUDFLARE_ACCOUNT_ID、CLOUDFLARE_API_TOKEN、CF_D1_DATABASE_ID 与 GEMINI_API_KEY
npm run radar:sync                 # 抓取 8 大信源、四语种提炼入库 D1 并记录 sync_runs 健康审计
npm run sync:d1-snapshot           # 拉取 D1 构建快照（加 `-- --remote` 可强制读远端 D1）
npm run build                      # 构建 Astro 6 Hybrid + Worker 产物
npm run preview                    # 启动本地 workerd 仿真预览 (wrangler dev)
npm run deploy                     # 发布至 Cloudflare Workers & Static Assets
```

### 工程校验命令

```bash
npm run cf-typegen          # 生成 Worker 运行时类型声明
npm run typecheck           # Astro + TypeScript 零报错零提示检查
npm test                    # 纯离线全量单测（内置 node:sqlite 真实 D1 仿真）
npm run test:e2e            # 离线 Playwright 真实浏览器冒烟门禁（UTC + Asia/Shanghai）
```

### 核心环境变量与 Secrets 速查表

| 变量名 | 部署位置 | 必填 | 用途说明 |
| :--- | :--- | :---: | :--- |
| `CLOUDFLARE_ACCOUNT_ID` | GitHub Actions / 本地 CLI | **是** | Cloudflare 账号 ID（用于 D1 HTTP API 与 Wrangler 部署） |
| `CLOUDFLARE_API_TOKEN` | GitHub Actions / 本地 CLI | **是** | 具备 Workers Scripts 与 D1 编辑权限的 API Token |
| `CF_D1_DATABASE_ID` | GitHub Actions / 本地 CLI | **是** | 生产 Cloudflare D1 数据库 ID（与 `wrangler.jsonc` 一致） |
| `GEMINI_API_KEY` | GitHub Actions / 本地 | **是*** | Google AI Studio 密钥（*也可改填 `LLM_API_KEY` 或走本机 MLX） |
| `LLM_API_KEY` / `LLM_BASE_URL` | GitHub Actions / 本地 | 否 | 兼容 OpenAI 格式的备选大模型（如 DeepSeek、SiliconFlow） |
| `CF_ZONE_ID` / `CF_CACHE_PURGE_TOKEN` | GitHub Actions | 推荐 | 部署后自动刷新全球 Cloudflare 边缘缓存 |
| `REVALIDATE_SECRET` | Worker Secret + Actions | 推荐 | 保护 `/api/revalidate` 与 `/api/cron/watchdog` 鉴权接口 |
| `GITHUB_DISPATCH_TOKEN` | Worker Secret | 推荐 | 供 Cloudflare Cron Watchdog 准点派发 `radar-cron.yml` |
| `TURNSTILE_SECRET_KEY` | Worker Secret | 推荐 | 订阅与反馈表单的服务端 Cloudflare Turnstile 校验密钥 |
| `RESEND_API_KEY` / `RESEND_FROM_EMAIL` | Worker Secret + Actions | 否 | 填入后自动开启 Double Opt-In 确认信与每日 23:30 PT 发刊后精选日报 |
| `OPS_ALERT_WEBHOOK_URL` | Worker Secret + Actions | 否 | 同步异常、部署失败、新投稿通知及单信源连续零产出时发送飞书/Slack/Telegram 告警 |
| `NEXT_PUBLIC_SITE_URL` | `wrangler.jsonc` / Actions | 推荐 | 正式站点根域名（如 `https://radar.aibuildon.com`），用于 Sitemap 与 Canonical |
| `NEXT_PUBLIC_SPONSOR_CHECKOUT_URL` | GitHub Actions / Env | 否 | 可选外部支付链接（Creem / Lemon Squeezy），用于 `/[locale]/submit` Featured 置顶位 |

---

## 开源协议 (License)

本项目基于 [MIT License](./LICENSE) 协议开源。
