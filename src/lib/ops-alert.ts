import { resolveEnvString } from "@/db/d1";

export type OpsAlertSeverity = "error" | "warning";

export type OpsAlertChannel =
  | "feishu"
  | "wecom"
  | "dingtalk"
  | "discord"
  | "slack"
  | "bark"
  | "ntfy"
  | "telegram"
  | "generic";

export interface OpsAlertPayload {
  severity: OpsAlertSeverity;
  source: "cloudflare-watchdog" | "github-sync" | "product-submission";
  code: string;
  title: string;
  summary: string;
  dateKey?: string;
  details?: Record<string, string | number | boolean | null | undefined>;
  actionUrl?: string;
}

export interface OpsAlertResult {
  attempted: boolean;
  ok: boolean;
  channel?: OpsAlertChannel;
  status?: number;
  errorCode?: string;
}

const PRIVATE_IPV4_RE =
  /^(?:127\.|10\.|0\.|169\.254\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/;

export function isSafeAlertWebhookUrl(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return false;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }
  if (parsed.protocol !== "https:") return false;
  if (parsed.username || parsed.password) return false;

  const host = parsed.hostname.toLowerCase();
  if (
    !host ||
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host.includes(":") ||
    PRIVATE_IPV4_RE.test(host)
  ) {
    return false;
  }
  return true;
}

export function detectAlertChannel(webhookUrl: string): OpsAlertChannel {
  try {
    const host = new URL(webhookUrl).hostname.toLowerCase();
    if (host === "open.feishu.cn" || host === "open.larksuite.com") {
      return "feishu";
    }
    if (host === "qyapi.weixin.qq.com") {
      return "wecom";
    }
    if (host === "oapi.dingtalk.com") {
      return "dingtalk";
    }
    if (host === "discord.com" || host === "discordapp.com") {
      return "discord";
    }
    if (host === "hooks.slack.com") {
      return "slack";
    }
    if (host === "api.day.app") {
      return "bark";
    }
    if (host === "ntfy.sh") {
      return "ntfy";
    }
    if (host === "api.telegram.org") {
      return "telegram";
    }
  } catch {
    // fall through
  }
  return "generic";
}

function formatAlertText(payload: OpsAlertPayload): {
  fullTitle: string;
  bodyText: string;
  combinedText: string;
} {
  const prefix = payload.severity === "error" ? "[ALERT]" : "[WARN]";
  const fullTitle = `${prefix} AI Founder Radar · ${payload.title}`;
  const detailLines: string[] = [payload.summary];

  if (payload.dateKey) {
    detailLines.push(`Date: ${payload.dateKey}`);
  }
  detailLines.push(`Source: ${payload.source} (${payload.code})`);

  if (payload.details) {
    for (const [k, v] of Object.entries(payload.details)) {
      if (v === undefined || v === null || v === "") continue;
      detailLines.push(`${k}: ${String(v)}`);
    }
  }
  if (payload.actionUrl) {
    detailLines.push(`URL: ${payload.actionUrl}`);
  }

  const bodyText = detailLines.join("\n");
  return {
    fullTitle,
    bodyText,
    combinedText: `${fullTitle}\n${bodyText}`,
  };
}

export function buildAlertRequestInit(
  webhookUrl: string,
  payload: OpsAlertPayload
): {
  channel: OpsAlertChannel;
  headers: Record<string, string>;
  body: string;
} {
  const channel = detectAlertChannel(webhookUrl);
  const { fullTitle, bodyText, combinedText } = formatAlertText(payload);

  if (channel === "feishu") {
    return {
      channel,
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify({
        msg_type: "text",
        content: { text: combinedText },
      }),
    };
  }

  if (channel === "wecom" || channel === "dingtalk") {
    return {
      channel,
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify({
        msgtype: "text",
        text: { content: combinedText },
      }),
    };
  }

  if (channel === "discord") {
    return {
      channel,
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify({
        content: combinedText.slice(0, 1900),
        allowed_mentions: { parse: [] },
      }),
    };
  }

  if (channel === "slack") {
    const safeSlackText =
      payload.source === "product-submission"
        ? combinedText
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/@(everyone|here|channel)\b/gi, "@\u200b$1")
        : combinedText;
    return {
      channel,
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify({
        text: safeSlackText,
      }),
    };
  }

  if (channel === "bark") {
    return {
      channel,
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify({
        title: fullTitle,
        body: bodyText,
        group: "ai-founder-radar",
        level: payload.severity === "error" ? "timeSensitive" : "active",
        ...(payload.actionUrl ? { url: payload.actionUrl } : {}),
      }),
    };
  }

  if (channel === "ntfy") {
    const asciiTitle =
      fullTitle.replace(/[^\x20-\x7E]/g, "").trim() || "AI Founder Radar Alert";
    return {
      channel,
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        Title: asciiTitle,
        Priority: payload.severity === "error" ? "4" : "3",
        Tags: payload.severity === "error" ? "rotating_light" : "warning",
        ...(payload.actionUrl ? { Click: payload.actionUrl } : {}),
      },
      body: combinedText,
    };
  }

  if (channel === "telegram") {
    const parsed = new URL(webhookUrl);
    const chatId = parsed.searchParams.get("chat_id");
    return {
      channel,
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify({
        ...(chatId ? { chat_id: chatId } : {}),
        text: combinedText,
        disable_web_page_preview: true,
      }),
    };
  }

  return {
    channel,
    headers: { "Content-Type": "application/json; charset=utf-8" },
    body: JSON.stringify({
      title: fullTitle,
      severity: payload.severity,
      source: payload.source,
      code: payload.code,
      dateKey: payload.dateKey ?? null,
      summary: payload.summary,
      details: payload.details ?? {},
      actionUrl: payload.actionUrl ?? null,
      timestamp: new Date().toISOString(),
      text: combinedText,
      content: combinedText,
    }),
  };
}

export async function sendOpsAlert(
  payload: OpsAlertPayload,
  options?: {
    webhookUrl?: string | null;
    env?: Record<string, unknown> | null;
    fetchImpl?: typeof globalThis.fetch;
  }
): Promise<OpsAlertResult> {
  const rawUrl = (
    options?.webhookUrl ??
    resolveEnvString(options?.env, "OPS_ALERT_WEBHOOK_URL") ??
    ""
  ).trim();

  if (!rawUrl) {
    return { attempted: false, ok: true };
  }

  if (!isSafeAlertWebhookUrl(rawUrl)) {
    return {
      attempted: true,
      ok: false,
      errorCode: "INVALID_WEBHOOK_URL",
    };
  }

  const built = buildAlertRequestInit(rawUrl, payload);

  try {
    const fetchFn = options?.fetchImpl ?? globalThis.fetch;
    const res = await fetchFn(rawUrl, {
      method: "POST",
      headers: built.headers,
      body: built.body,
      signal: AbortSignal.timeout(5_000),
    });

    const status = res.status;
    await res.body?.cancel().catch(() => {});

    if (!res.ok) {
      return {
        attempted: true,
        ok: false,
        channel: built.channel,
        status,
        errorCode: `ALERT_HTTP_${status}`,
      };
    }

    return {
      attempted: true,
      ok: true,
      channel: built.channel,
      status,
    };
  } catch {
    return {
      attempted: true,
      ok: false,
      channel: built.channel,
      errorCode: "ALERT_NETWORK_ERROR",
    };
  }
}
