<div align="center">
  <h1>AI Founder Radar</h1>
  <p><strong>每天 5 分钟，一站式获取全球出海、AI、Micro-SaaS 与独立 App 的新品趋势、实名 MRR 营收拆解、并购估值倍数与海外甲方痛点。</strong></p>

  <p>
    <a href="https://radar.aibuildon.com/zh"><strong>在线访问看板</strong></a> ·
    <a href="https://radar.aibuildon.com/zh/reports/weekly-revenue"><strong>每周实名营收榜</strong></a> ·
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
  <img src="./.github/assets/preview-zh.webp" alt="AI Founder Radar — 浅色编辑部风中文实时看板预览" width="100%" />
</a>

---

## 为什么做 AI Founder Radar？

市面上的大多数 AI 早报充斥着大厂融资通稿与大模型跑分参数，对真正想做产品变现的开发者、互联网产品经理和一人公司创业者参考价值有限。**AI Founder Radar** 专为真实商业信号打造：

1. **拒绝参数水文，只筛 10 大渠道真实商业信号** — 自动剔除大厂常青树 App、无商业模式的纯套壳玩具 Demo 与社区水贴，聚焦单人/小团队可交付的 Micro-SaaS、高内购增长移动应用与高付费意愿甲方痛点。
2. **「商业三要素」3 秒扫读 + 高价值深度拆解档案（Deep Dossiers）** — 每条海外一手动态提炼为三行高密度卡片，高分商业案例额外生成完整深度档案（定价阶梯、获客漏斗、技术栈架构、护城河评估与 1–2 周单人 MVP 复刻路径）：
   - `📌 是什么`：一句话讲清目标买家与解决的具体业务场景；
   - `💵 怎么赚`：提取实名验证 `$MRR` / `$ARR`、订阅定价、SEO/社媒获客切口或并购挂牌估值倍数；
   - `💡 抄作业`：独立开发者与产品团队可切入的垂直微创新切口、分拆平替机会或本地化避坑建议。
3. **每周实名验证营收周报 & M&A 并购估值基准** — 每个完整 ISO 自然周自动汇总标准化营收榜单（`/[locale]/reports/weekly-revenue` 及永久历史周归档），分层统计独立开发组（`<$50K/mo`）、规模化与并购组（`>=$50K/mo`）及 App Store 畅销榜黑马，输出 `要价 / ARR` 估值倍数中位数、已披露 SaaS 净利率基准及 `CC-BY 4.0` Dataset JSON-LD。
4. **原生四语种 SEO 与 AI 检索（GEO）友好归档** — 内置 `/en`、`/zh`、`/zh-TW`、`/ja` 对称路由、每日归档（`/[locale]/daily/YYYY-MM-DD`）、Topic/Source 赛道专题页、Markdown 孪生页（`.md` 及 `Accept: text/markdown` 内容协商）、`llms.txt` / `llms-full.txt`、四语种 RSS 2.0 订阅源、覆盖索引分片 Sitemap 与 IndexNow 自动推送。

---

## 10 大海外一手商业信源矩阵

每日一次美西收官全量同步（`23:30 PT` / `America/Los_Angeles` 自动适配夏冬令时，对应北京时间 `14:30` / `15:30`，在 Product Hunt `00:01 PT` 换榜前 31 分钟完成），离线采集管线并行扫描以下 10 大海外一手渠道，执行 URL 规范化、批内及近 3 日跨源同产品交叉验证合并、满 30 天营收/排名跃升里程碑重入榜、单源健康度审计（`sync_runs` 连续零产出自动告警）与商业参考价值打分（`1.0 ~ 10.0`）：

| 信源平台 | 信号类型 | 采集方式 | 核心商业看点 |
| :--- | :--- | :--- | :--- |
| **TrustMRR** | 实名验证营收 | 公开榜单与在售项目提取 | Stripe / Polar / RevenueCat 官方流水验证的真实 `$MRR` 与 SaaS 挂牌叫价倍数 |
| **Acquire.com** | 盈利 SaaS 估值 | 公开并购市场挂牌提取 | 经损益表核验的微型 SaaS 年化营收（ARR/TTM）、净利润率与 `Ask / ARR` 估值倍数 |
| **Microns.io** | 微型 SaaS 并购 | 零佣金精选并购挂牌流 | 聚焦 `$1k–$50k/mo` 一人公司体量的 Micro-SaaS 真实 ARR、净利倍数与可收购标的 |
| **Skool** | 付费订阅社群 | 公开社群榜与定价元数据 | 高留存 AI 与垂直行业付费社群（直接按 `付费成员数 × 月费` 核算真实 `$MRR`） |
| **App Store（美区 & 日区）** | 出海内购黑马 | iTunes 六大畅销榜 + Lookup API | 覆盖效率/工具/摄影/健康/教育/商务六大畅销榜，联动 Lookup API 识别独立开发者并提取真实内购价格档位 |
| **Product Hunt** | 每日新品首发 | 官方 Atom / RSS 源 | 当日高票 SaaS 工具、自动化工作流与垂直场景 AI 新品（自动过滤纯玩具套壳） |
| **Hacker News (`Show` & `Ask HN`)** | 极客产品与 B2B 痛点 | HN Algolia + Firebase 接口 | 双轨抓取具备变现潜力的 `Show HN` 原创工具，以及 `Ask HN` 技术决策者求购/平替痛点帖与高赞回答 |
| **GitHub Trending + 7 日新锐** | 开源商业化切口 | 每日飙升榜 + Search API | 当日飙升仓库 + 近 7 天新诞生的高星宽松协议（MIT/Apache）AI 与开发者工具 |
| **Indie Hackers** | 实战变现复盘 | 社区热门帖提取 | 独立开发者从 0 到 `$10k+ MRR` 的冷启动获客拆解、定价实验与踩坑复盘 |
| **Reddit（7 大创业与真甲方版块）** | 行业甲方痛点与变现 | `r/shopify`、`r/smallbusiness`、`r/Bookkeeping`、`r/SomebodyMakeThis`、`r/SaaS`、`r/microsaas`、`r/AppBusiness` | 海外跨境卖家、小微老板与财税从业者求插件/嫌贵吐槽的高意向甲方需求，叠加移动内购与 SaaS 复盘 |

---

## `$0` 成本全自动边缘系统架构

本项目严格遵循 **「离线后厂（重计算批处理） × 在线前店（动静分层边缘运行时）」** 双平面隔离原则，使四语种全站长期稳定运行在 Cloudflare Workers Free（`10ms CPU / 128 MB`）、Cloudflare D1 Free（`500 万行读取/日`）、Resend Free 与 GitHub Actions 免费额度之内：

```mermaid
flowchart TB
  subgraph BackFactory["🏭 离线计算后厂 (GitHub Actions · Node.js 24)"]
    Cron["⏰ 每日 23:30 PT (radar-cron.yml)"] --> Collectors["📡 10 大信源并行采集 + 跨源交叉归并"]
    Collectors --> Distiller["🧠 四语种商业透镜 · 深度档案 · 每周实名营收榜"]
    CodePush["🚀 代码推送 (deploy-web.yml · 0 采集 / 0 LLM)"] --> Snapshot["📦 只读拉取 D1 构建快照"]
    Snapshot --> Build["🏗️ Astro 6 混合构建 + Wrangler 发布"]
    Build --> Publish["🌍 全球 300+ 节点清缓存 · IndexNow · Resend 周报与早报"]
  end

  D1[("🗄️ Cloudflare D1 (SQLite + WITHOUT ROWID + FTS5 中日韩分词)")]
  Distiller -->|"保 rowid 原子 Upsert"| D1
  D1 -->|"游标与专题统计快照"| Snapshot

  subgraph FrontStore["⚡ 在线边缘前店 (Cloudflare Edge · 300+ PoPs)"]
    Client["🌐 读者与 AI 检索爬虫 (HTML · .md · Accept: text/markdown)"]
    Client -->|"高频热页 · 订阅源 · Sitemaps"| Static["⚡ Workers Static Assets (0ms CPU · 0 配额 · < 200 文件)"]
    Client -->|"长尾归档 · 搜索 · 写接口"| Gateway["🛡️ Hono 边缘网关 (< 0.05ms 扫描拦截 & 308 规范化)"]
    Gateway -->|"30天 / 12小时 / 60秒"| EdgeCache["🗄️ Workers Cache API (caches.default · 零 KV 依赖)"]
    EdgeCache -->|"缓存未命中"| SSR["🧩 动态 SSR & 两阶段 FTS5 (5合1 D1.batch)"]
    Gateway -->|"Turnstile + IPv6 /64 限流"| WriteAPI["✍️ 订阅 · 投稿 · 反馈写接口"]
    Watchdog["🩺 Cron 自愈巡检 (20分钟幂等租约)"]
  end

  Build -.->|"部署静态产物与 Worker"| FrontStore
  SSR --> D1
  WriteAPI --> D1
  Watchdog -->|"审计正交状态时间戳"| D1
  Watchdog -.->|"漏跑自动派发自愈"| Cron
```

### 动静分层渲染与边缘缓存矩阵（零 Workers KV 依赖）

| 分层 | 路由范围 | 运行时与缓存策略 | 免费配额消耗 |
| :--- | :--- | :--- | :--- |
| **1. 静态热页直出层** | `/[locale]`、最新 `/[locale]/reports/weekly-revenue`、非空 Topic/Source 专题页、`/about`、`/privacy`、`/submit`、`/sitemap*.xml`、`/llms*.txt`、`/[locale]/feed.xml`、`/_astro/*` | 构建期预渲染为 Workers Static Assets（总文件数恒定 `< 200`；空专题回落至网关 `< 0.05ms` 直返 `404`） | **`0ms` Worker CPU · `0` 动态请求 · `0` D1 读取** |
| **2. 30 天归档 SSR 与 `.md` 孪生层** | `/[locale]/signal/[slug]`、`/[locale]/daily/[date]`、`/[locale]/reports/weekly-revenue/[week]`、显式 `.md` 与 `/md/...` Twins、`/og/*` | `caches.default`（`s-maxage=2592000, stale-while-revalidate=2592000`）；SSR 前单键 PK 快速 `308`；D1 瞬时故障返回 `503 no-store` 防缓存投毒 | **命中时 `~0.15ms`**；未命中仅 **1 次合并 `D1.batch` RTT** |
| **3. 内容协商 Markdown 层** | `/[locale]/signal/*`、专题页与周报携带 `Accept: text/markdown` | 内部隔离存储于 `?__afr_rep=md`；对外返回 `private, no-cache` + `CDN-Cache-Control: no-store` + `Vary: Accept, Accept-Encoding` | 彻底杜绝外层免费 CDN 将 HTML 与 Markdown 串毒 |
| **4. 两阶段 FTS5 全文搜索层** | `/api/signals/search`（`X-Robots-Tag: noindex`） | 归一化参数 `60s` `caches.default`；内层先对窄 `rowid` 过滤排序，外层仅对最终 `<= 30` 条结果执行单语种 `json_extract` | 未命中时 **`~1.2ms` CPU · `30–160` 行 D1 读取** |
| **5. 受保护写接口与运维层** | `/api/newsletter/*`、`/api/submissions`、`/api/feedback`、`/api/revalidate`、`/api/cron/watchdog` | 严格 `no-store`；服务端 Fail-Closed Turnstile + 加盐 SHA-256 IPv6 `/64` 滑窗限流 + `GET/HEAD` 零写库退订/确认防护 | 写入行数严格受控，免疫邮件网关预取误退订 |

### 技术栈与云服务清单（全链路 `$0` 免费配额）

- **Web 与边缘运行时**：[Astro 6](https://astro.build/)（Hybrid 混合渲染 + `@astrojs/cloudflare`）+ [Preact Islands](https://preactjs.com/)（`client:idle` / `client:visible` 单语种裁剪轻量孤岛）+ [Hono](https://hono.dev/) 边缘网关，托管于 **Cloudflare Workers & Static Assets**。
- **界面与交互**：[Tailwind CSS v4](https://tailwindcss.com/) + [Lucide Preact](https://lucide.dev/) — 编辑部极简风浅色/深色双主题、`tabular-nums` 等宽商业数字、`⌘K` 两阶段 FTS5 全文搜索（支持**产品域名 / URL 精准反查**）、交互式每周营收筛选榜、X 分享卡片画布工坊、本地收藏夹（Markdown / JSON 导出与恢复）。
- **数据库与全文检索**：[Cloudflare D1](https://developers.cloudflare.com/d1/)（边缘 SQLite + `WITHOUT ROWID` `signal_topics` + `rowid` 对齐 `signal_fts` FTS5 中日韩分词 + `weekly_revenue_reports` + `signal_dossiers` + 单行 `corpus_meta` + 覆盖索引零回表）— 未配置 D1 时自动降级读取内置样本库 [`local-signals.json`](./src/data/local-signals.json)。
- **离线 AI 提炼引擎**：支持 [Google Gemini API](https://ai.google.dev/)（Flash-Lite / Flash 自动轮换）、OpenAI 兼容接口（DeepSeek / 硅基流动），或本机 Apple Silicon **Rapid-MLX / Ollama** 本地大模型 + `opencc-js` 台湾正体字词转换（严格离线运行，`dist/server/` 零禁用重模块）。
- **安全与观测**：生产环境默认 Fail-Closed 的服务端 Cloudflare Turnstile 校验（覆盖订阅/反馈/投稿三大写接口）、Web Crypto 加盐 SHA-256 IPv6 `/64` 滑窗限流、无 `Cache-Control` 冲突的双层 CSP/HSTS 安全头、SSRF/DNS 重绑定拦截、Cloudflare Web Analytics，以及可选 PostHog / GA4 / Microsoft Clarity 埋点（支持 `?afr_owner=1` 站长免统计开关）。
- **自动化与增长闭环**：[GitHub Actions](https://github.com/features/actions) 每日原子发刊流水线（`radar-cron.yml`，维护正交状态时间戳 `updated_at` / `us_night_checked_at` / `static_deployed_at`）+ 零 LLM 消耗代码推送部署（`deploy-web.yml` + `--web-only` 缓存清理）+ Cloudflare Cron Watchdog（20 分钟幂等派发租约）+ 创始人自助投稿（`/[locale]/submit`，支持 **Badge Fast-Track** 徽章反链免排期快审与 Featured 置顶）+ [Resend](https://resend.com/)（**每周营收周报 & 每日精选早报**双频段 Double Opt-In 确认与 RFC 8058 一键退订）+ 飞书/Slack/Discord/Telegram/Bark 运维告警。

### 核心目录结构

```text
├── migrations/              # D1 SQLite + WITHOUT ROWID + FTS5 中日韩分词迁移脚本 (0001..0010)
├── public/                  # 预渲染品牌 OG 分享卡、Featured 徽章、robots.txt 与双层安全头 _headers
├── scripts/                 # 离线后厂 CLI (sync-radar 采集蒸馏、快照拉取、发布清缓存、产线只读镜像)
├── src/
│   ├── components/
│   │   ├── astro/           # 零客户端 JS 的服务端看板、详情页与每周实名营收周报布局
│   │   └── islands/         # 单语种瘦身 Preact 交互孤岛 (筛选栏、搜索、弹窗、Turnstile、X 卡片工坊)
│   ├── db/                  # Cloudflare D1 运行时/HTTP/本地 SQLite 执行器与 Sessions API 只读副本路由
│   ├── i18n/                # 四语种对称字典 (en, zh, zh-TW, ja)，严格保障英文零 CJK 字符泄漏
│   ├── lib/
│   │   ├── collectors/      # 10 大一手商业信源采集器、iTunes Lookup 独立黑马识别与深度档案上下文抓取
│   │   └── *.ts             # D1 合并批次查询、边缘缓存策略、离线 AI 蒸馏、SEO/GEO 与 Turnstile 校验
│   ├── pages/               # Astro 6 混合渲染静态高频热页与 30 天边缘缓存动态 SSR 路由
│   └── worker/              # Hono 边缘网关 (< 0.05ms 快速拦截/308 重定向)、API、RSS、.md 与 OG 路由
├── tests/                   # 230+ 项纯离线单测与网关集成测试 (内置 node:sqlite 真实 D1 + Cache API 仿真)
└── e2e/                     # Playwright 真实浏览器 + 本地 workerd 端到端功能验收门禁
```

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

> **本地 `npm run dev` 双数据源说明**：首页、最新一期 `/[locale]/reports/weekly-revenue`、Topic/Source 专题页、`/[locale]/submit`、RSS、Sitemap 与 `llms*.txt` 读取本地 `.cache/build-snapshot.json`（文件更新后自动热重载，缺失时降级读 `local-signals.json`）；历史日报归档（`/[locale]/daily/[date]`）、信号详情页（`/[locale]/signal/[id]`）、历史营收周报归档（`/[locale]/reports/weekly-revenue/[week]`）与搜索接口读取 `.wrangler/state/` 下的本地 D1 SQLite。开发态会自动跳过产线统计脚本。

### 阶段 2：一键同步产线 D1 数据到本地开发（只读、`$0` 成本）

如需让本地 `npm run dev` 与产线数据保持完全一致（避免首页与详情页不同步导致的 404，并绕开 Cloudflare `wrangler d1 export --remote` 不支持 FTS5 虚表的限制）：

```bash
# 提前通过 `npx wrangler login` 登录一次（或在 .env.local 配置 CLOUDFLARE_ACCOUNT_ID + CLOUDFLARE_API_TOKEN）
npm run sync:local-from-prod       # 首次全量镜像同步
npm run sync:local-from-prod:inc   # 日常增量同步（按本地 MAX(date_key) 回溯 3 天，大幅降低 D1 读取）
```

`npm run sync:local-from-prod` 会按序完成：
- 自动补齐本地 Wrangler D1 Schema 迁移（`wrangler d1 migrations apply ai-founder-radar-db --local`）。
- 仅以**只读**主键游标分页（或 `--incremental` 3 天回溯窗口索引）从远端 D1 拉取公开业务表（`daily_stats`、`hub_stats`、`corpus_meta`、`signal_items`、`weekly_revenue_reports`、`signal_dossiers`），**0 远端写入、0 Worker 请求**，且**绝不拉取** `newsletter_subscribers` / `user_feedback` / `product_submissions` 等隐私表。
- 在本地单个 SQLite 事务内原子写入并离线重建 `signal_topics` 与 `rowid` 1:1 对齐的 `signal_fts`（FTS5 中日韩分词 + 域名索引）。
- 直接基于同步后的本地 SQLite 重新生成 `.cache/build-snapshot.json`（**0 额外远端 D1 读取**）。

### 阶段 3：初始化 Cloudflare D1、运行采集与部署上线

```bash
# 推送 SQLite + FTS5 表结构迁移至本地或远端 Cloudflare D1
npx wrangler d1 migrations apply ai-founder-radar-db --local
npx wrangler d1 migrations apply ai-founder-radar-db --remote

# 在 .env.local 中配置 CLOUDFLARE_ACCOUNT_ID、CLOUDFLARE_API_TOKEN、CF_D1_DATABASE_ID 与 GEMINI_API_KEY
npm run radar:sync                 # 抓取 10 大信源、四语种提炼入库 D1 并记录 sync_runs 健康审计
npm run radar:backfill-dossier     # 为高分商业案例离线生成深度商业拆解档案 (signal_dossiers)
npm run radar:weekly-reports       # 汇总并同步已完成 ISO 自然周的实名营收周报
npm run submissions:review         # 审核并入库创始人自助提交的产品信号
npm run sync:d1-snapshot           # 拉取 D1 构建快照（加 `-- --remote` 可强制读远端 D1）
npm run build                      # 构建 Astro 6 Hybrid + Worker 产物 (< 200 个静态文件)
npm run preview                    # 启动本地 workerd 仿真预览 (wrangler dev)
npm run deploy                     # 发布至 Cloudflare Workers & Static Assets
```

### 工程校验命令

```bash
npm run cf-typegen          # 生成 Worker 运行时类型声明
npm run typecheck           # Astro + TypeScript 零报错零提示检查
npm test                    # 离线全量单测与网关集成测试（node:sqlite 真实 D1 + Cache API 仿真）
npm run test:e2e            # 离线 Playwright 真实浏览器 + workerd 端到端门禁（UTC + Asia/Shanghai）
```

### 核心环境变量与 Secrets 速查表

| 变量名 | 部署位置 | 必填 | 用途说明 |
| :--- | :--- | :---: | :--- |
| `CLOUDFLARE_ACCOUNT_ID` | GitHub Actions / 本地 CLI | **是** | Cloudflare 账号 ID（用于 D1 HTTP API 与 Wrangler 部署） |
| `CLOUDFLARE_API_TOKEN` | GitHub Actions / 本地 CLI | **是** | 具备 Workers Scripts 与 D1 编辑权限的 API Token |
| `CF_D1_DATABASE_ID` | GitHub Actions / 本地 CLI | **是** | 生产 Cloudflare D1 数据库 ID（与 `wrangler.jsonc` 一致） |
| `GEMINI_API_KEY` | GitHub Actions / 本地 | **是*** | Google AI Studio 密钥（*也可改填 `LLM_API_KEY` 或走本机 MLX） |
| `LLM_API_KEY` / `LLM_BASE_URL` | GitHub Actions / 本地 | 否 | 兼容 OpenAI 格式的备选大模型（如 DeepSeek、SiliconFlow） |
| `TURNSTILE_SECRET_KEY` | Worker Secret | **是（生产）** | 生产环境默认 Fail-Closed 的服务端 Turnstile 密钥（保护订阅/反馈/投稿接口） |
| `CF_ZONE_ID` / `CF_CACHE_PURGE_TOKEN` | GitHub Actions | 推荐 | 部署后自动刷新全球 Cloudflare 边缘缓存（内置 `429 Retry-After` 退避） |
| `REVALIDATE_SECRET` | Worker Secret + Actions | 推荐 | 保护 `/api/revalidate` 与 `/api/cron/watchdog` 鉴权接口 |
| `GITHUB_DISPATCH_TOKEN` | Worker Secret | 推荐 | 供 Cloudflare Cron Watchdog 准点派发 `radar-cron.yml` |
| `RESEND_API_KEY` / `RESEND_FROM_EMAIL` | Worker Secret + Actions | 否 | 开启 Double Opt-In 确认信，以及每周营收周报（周一）与每日精选早报发送 |
| `OPS_ALERT_WEBHOOK_URL` | Worker Secret + Actions | 否 | 同步异常、部署失败、新投稿及单信源连续零产出时发送飞书/Slack/Discord/Telegram/Bark 告警 |
| `NEXT_PUBLIC_SITE_URL` | `wrangler.jsonc` / Actions | 推荐 | 正式站点根域名（如 `https://radar.aibuildon.com`），用于 Sitemap 与 Canonical |
| `NEXT_PUBLIC_SPONSOR_CHECKOUT_URL` | GitHub Actions / Env | 否 | 可选外部支付链接（Creem / Lemon Squeezy），用于 `/[locale]/submit` Featured 置顶位 |

---

## 开源协议 (License)

本项目基于 [MIT License](./LICENSE) 协议开源。
