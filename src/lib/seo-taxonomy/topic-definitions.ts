import { TOPIC_COPY } from "./topic-copy";
import type { TopicDefinition, TopicSlug } from "./types";

export const TOPIC_DEFINITIONS: Record<TopicSlug, TopicDefinition> = {
  "chrome-extension": {
    slug: "chrome-extension",
    pattern:
      /chrome\s*(extension|web\s*store|插件|外掛|拡張)|browser\s*(extension|add-?on)|浏览器插件|瀏覽器外掛|ブラウザ拡張/i,
    copy: TOPIC_COPY["chrome-extension"],
  },
  shopify: {
    slug: "shopify",
    platforms: ["shopifyapps"],
    pattern:
      /\bshopify\b|跨境电商|跨境電商|独立站卖家|獨立站賣家|e-?commerce\s*(seller|store|merchant|product\s*photo|background)|ec(セラー|商品|ストア)/i,
    copy: TOPIC_COPY.shopify,
  },
  stripe: {
    slug: "stripe",
    pattern:
      /\bstripe\b|\bdunning\b|failed-payment|churn\s*recovery|防爽约|防爽約|扣款失败|扣款失敗|決済失敗/i,
    copy: TOPIC_COPY.stripe,
  },
  "micro-saas": {
    slug: "micro-saas",
    pattern:
      /micro-?saas|マイクロsaas|#b2bsaas\b|一人公司|单人开发|單人開發|solo\s*(founder|saas|consultant)|bootstrapped/i,
    copy: TOPIC_COPY["micro-saas"],
  },
  "ai-agents": {
    slug: "ai-agents",
    pattern:
      /\bai\s*agent|\bllm\b|\bmcp\b|\brag\b|multimodal|多模态|多模態|ai垂直|ai\s*垂直|#aiapps\b|ai\s*workflow|aiエージェント|agentic/i,
    copy: TOPIC_COPY["ai-agents"],
  },
  "open-source": {
    slug: "open-source",
    platforms: ["github"],
    pattern:
      /open-?source|#oss\b|mit\s*(开源|開源|license|ライセンス)|github\s*(trending|飙升|飆升|7日新锐)|开源|開源|オープンソース/i,
    copy: TOPIC_COPY["open-source"],
  },
  "ios-apps": {
    slug: "ios-apps",
    platforms: ["appstore"],
    pattern:
      /\bios\b|app\s*store|tiktok|reels|\biap\b|美区|日区|美區|日區|灵动岛|靈動島|モバイルアプリ/i,
    copy: TOPIC_COPY["ios-apps"],
  },
  "saas-alternatives": {
    slug: "saas-alternatives",
    pattern:
      /alternative|undercut|anti-subscription|lifetime\s*deal|\bltd\b|one-off|buyout|平替|买断|買斷|单次付费|單次付費|反订阅|反訂閱|買い切り|脱サブスク|代替ツール/i,
    copy: TOPIC_COPY["saas-alternatives"],
  },
  "seo-growth": {
    slug: "seo-growth",
    pattern:
      /\bseo\b|programmatic\s*seo|cold-?email|lead\s*alert|growth\s*hacking|build\s*in\s*public|organic\s*(traffic|store\s*search)|获客|獲客|自然流|卖铲子|賣鏟子|被动流量|被動流量|集客|グロース/i,
    copy: TOPIC_COPY["seo-growth"],
  },
  "creator-tools": {
    slug: "creator-tools",
    pattern:
      /youtube|podcast|affiliate|creator|shownotes|show\s*notes|video\s*automation|launch\s*videos|播客|创作者|創作者|带货|帶貨|返佣|返傭|视频自动化|影片自動化|クリエイター|アフィリエイト|ポッドキャスト/i,
    copy: TOPIC_COPY["creator-tools"],
  },
  "b2b-automation": {
    slug: "b2b-automation",
    pattern:
      /\bb2b\b|invoice|quickbooks|xero|\btax\b|tax-ready|contract|compliance|freelance|报销|報銷|税表|稅表|合同|合約|合规|合規|自由职业|自由職業|会計|税務|契約書/i,
    copy: TOPIC_COPY["b2b-automation"],
  },
  "local-ai": {
    slug: "local-ai",
    pattern:
      /webgpu|webassembly|\bwasm\b|zero-?server|local-?first|client-?side|纯浏览器|純瀏覽器|零算力成本|零伺服器|端侧|端側|サーバー代ゼロ|ブラウザ完結/i,
    copy: TOPIC_COPY["local-ai"],
  },
};
