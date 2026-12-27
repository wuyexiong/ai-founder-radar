import type { SourceDefinition } from "./types";

export const MARKETPLACE_SOURCE_DEFINITIONS: Pick<
  Record<
    "empireflippers" | "apify" | "shopifyapps",
    SourceDefinition
  >,
  "empireflippers" | "apify" | "shopifyapps"
> = {
  empireflippers: {
    platform: "empireflippers",
    brandName: "Empire Flippers",
    copy: {
      en: {
        label: "Empire Flippers Audited Listings",
        shortLabel: "Empire Flippers",
        seoTitle:
          "Empire Flippers Audited Digital Businesses: Net Profit & Traffic Channel Breakdowns | AI Founder Radar",
        h1: "Empire Flippers Verified Net Profit & Traffic Channel Signals",
        description:
          "Audited SaaS, affiliate, content, and digital product businesses on Empire Flippers with verified monthly net profit and Google Analytics traffic source breakdowns.",
      },
      zh: {
        label: "Empire Flippers 审计标的",
        shortLabel: "Empire Flippers",
        seoTitle:
          "Empire Flippers 审计盈利项目拆解：真实月净利、变现模式与 GA 流量渠道占比 | AI Founder Radar",
        h1: "Empire Flippers 经审计互联网赚钱项目与真实流量来源拆解",
        description:
          "追踪经银行流水与 Google Analytics 后台双重审计的联盟营销站、广告流量站、数字商品与垂直 SaaS 挂牌案例，看清真实月净利与获客流量渠道构成。",
      },
      "zh-TW": {
        label: "Empire Flippers 審計標的",
        shortLabel: "Empire Flippers",
        seoTitle:
          "Empire Flippers 審計獲利專案拆解：真實月淨利、變現模式與 GA 流量管道佔比 | AI Founder Radar",
        h1: "Empire Flippers 經審計網路獲利專案與真實流量來源拆解",
        description:
          "追蹤經銀行流水與 Google Analytics 後台雙重審計的聯盟行銷站、廣告流量站、數位商品與垂直 SaaS 掛牌案例，看清真實月淨利與獲客流量管道構成。",
      },
      ja: {
        label: "Empire Flippers 監査済み案件",
        shortLabel: "Empire Flippers",
        seoTitle:
          "Empire Flippers監査済み収益案件分析：月間純利益・収益モデル・GA流入チャネル内訳 | AI Founder Radar",
        h1: "Empire Flippers 財務・GAトラフィック監査済みオンライン収益案件",
        description:
          "銀行明細とGoogle Analyticsで実収益・流入元比率（SEO・SNS・メルマガ等）が検証されたアフィリエイト・メディア・デジタル商品・SaaS案件を解剖。",
      },
    },
  },
  apify: {
    platform: "apify",
    brandName: "Apify Store",
    copy: {
      en: {
        label: "Apify Store Paid Actors",
        shortLabel: "Apify Store",
        seoTitle:
          "Apify Store Paid Scrapers & AI Actors: 30-Day Active Users & Usage Pricing | AI Founder Radar",
        h1: "Apify Store Monetized Scrapers, Agents & Pay-Per-Event Signals",
        description:
          "Independent developer scrapers and automation actors monetizing via pay-per-event or monthly rentals on Apify Store, ranked by real 30-day active paying users.",
      },
      zh: {
        label: "Apify 付费爬虫与 Agent",
        shortLabel: "Apify Store",
        seoTitle:
          "Apify Store 付费爬虫与 AI Agent 拆解：30 天真实月活客户与按量收租模式 | AI Founder Radar",
        h1: "Apify Store 独立开发者付费爬虫与按调用收租商业信号",
        description:
          "挖掘寄生在 Apify Store 自带精准 B2B 买家流量池里的第三方付费 Actor：公开 30 天活跃调用人数与按千条/按月定价，极易由开发者单点复刻。",
      },
      "zh-TW": {
        label: "Apify 付費爬蟲與 Agent",
        shortLabel: "Apify Store",
        seoTitle:
          "Apify Store 付費爬蟲與 AI Agent 拆解：30 天真實月活客戶與按量收租模式 | AI Founder Radar",
        h1: "Apify Store 獨立開發者付費爬蟲與按呼叫收租商業信號",
        description:
          "挖掘寄生在 Apify Store 自帶精準 B2B 買家流量池裡的第三方付費 Actor：公開 30 天活躍呼叫人數與按千筆/按月定價，極易由開發者單點復刻。",
      },
      ja: {
        label: "Apify 有料スクレイパー＆Agent",
        shortLabel: "Apify Store",
        seoTitle:
          "Apify Store有料Actor分析：30日間アクティブ利用者数と従量課金・月額モデル | AI Founder Radar",
        h1: "Apify Store 個人・サードパーティ製有料スクレイパー＆自動化シグナル",
        description:
          "Apify Storeの検索流入を活かして従量課金・月額レンタルで収益化するサードパーティ製スクレイパーやAIエージェントを実利用データ付きで厳選。",
      },
    },
  },
  shopifyapps: {
    platform: "shopifyapps",
    brandName: "Shopify App Store",
    copy: {
      en: {
        label: "Shopify Paid Merchant Apps",
        shortLabel: "Shopify Apps",
        seoTitle:
          "Shopify App Store Fast-Growing Paid Plugins, Merchant Reviews & Pricing Tiers | AI Founder Radar",
        h1: "Shopify App Store Paid Merchant Plugin & Subscription Signals",
        description:
          "Breakout independent Shopify apps with built-in merchant search distribution, transparent monthly subscription tiers, and verified store owner reviews.",
      },
      zh: {
        label: "Shopify 付费商家插件",
        shortLabel: "Shopify Apps",
        seoTitle:
          "Shopify App Store 新锐付费插件拆解：自带绑卡商家流量、订阅定价与口碑黑马 | AI Founder Radar",
        h1: "Shopify App Store 独立付费插件与高留存商家工具信号",
        description:
          "背靠全球已绑信用卡电商卖家生态捡钱：精选大厂之外近期崛起、明码标价月付订阅且收获真实商家高分评价的独立 Shopify 插件切口。",
      },
      "zh-TW": {
        label: "Shopify 付費商家外掛",
        shortLabel: "Shopify Apps",
        seoTitle:
          "Shopify App Store 新銳付費外掛拆解：自帶綁卡商家流量、訂閱定價與口碑黑馬 | AI Founder Radar",
        h1: "Shopify App Store 獨立付費外掛與高留存商家工具信號",
        description:
          "背靠全球已綁信用卡電商賣家生態變現：精選大廠之外近期崛起、明碼標價月付訂閱且收穫真實商家高分評價的獨立 Shopify 外掛切角。",
      },
      ja: {
        label: "Shopify 有料マーチャントアプリ",
        shortLabel: "Shopify Apps",
        seoTitle:
          "Shopify App Store注目有料アプリ分析：EC店舗向けサブスク価格設計と成長ニッチ | AI Founder Radar",
        h1: "Shopify App Store 個人・少人数開発の有料サブスクプラグイン分析",
        description:
          "決済手段登録済みのEC事業者が集まるShopifyエコシステムで、月額サブスク課金と高評価レビューを獲得している新興プラグインを厳選。",
      },
    },
  },
};
