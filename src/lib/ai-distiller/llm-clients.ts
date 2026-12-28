import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { extractJsonGeneric } from "./types-and-guards";

const execFileAsync = promisify(execFile);

interface LocalMlxEndpoint {
  baseUrl: string;
  modelId: string;
}

let retryDelayScale = 1;
let cachedRapidMlx: LocalMlxEndpoint | null | undefined = undefined;

export function setDistillerTimingScaleForTests(scale: number): void {
  retryDelayScale = scale;
  cachedRapidMlx = undefined;
}

const sleep = (ms: number) =>
  new Promise((resolve) =>
    setTimeout(resolve, Math.max(0, Math.round(ms * retryDelayScale)))
  );

// 本地 Rapid-MLX 默认探测端口列表：
// 8080: qwen35-27b (主模型)
// 8082: qwen36-35b (Qwen3.6-35B-A3B)
// 8083: qwen38-27b (Qwen3.8-27B)
// 8081: qwen35-9b  (Qwen3.5-9B 轻量级)
const DEFAULT_MLX_URLS = [
  "http://127.0.0.1:8080/v1",
  "http://127.0.0.1:8082/v1",
  "http://127.0.0.1:8083/v1",
  "http://127.0.0.1:8081/v1",
  "http://127.0.0.1:8000/v1",
];

async function detectLocalRapidMlx(
  customUrl?: string
): Promise<LocalMlxEndpoint | null> {
  if (cachedRapidMlx !== undefined) return cachedRapidMlx;

  // 在 CI / GitHub Actions 等云端构建环境中跳过本机端口扫描
  if (
    !customUrl &&
    (process.env.CI === "true" ||
      process.env.CI === "1" ||
      process.env.GITHUB_ACTIONS === "true")
  ) {
    cachedRapidMlx = null;
    return null;
  }

  const candidates = customUrl ? [customUrl] : DEFAULT_MLX_URLS;

  for (const baseUrl of candidates) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 500);
      const res = await fetch(`${baseUrl.replace(/\/$/, "")}/models`, {
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (!res.ok) continue;

      const data = (await res.json()) as { data?: Array<{ id: string }> };
      const modelId = data?.data?.[0]?.id;
      if (modelId) {
        console.log(
          `⚡ 自动连上本机 MLX 服务 (${baseUrl}) -> 模型: [${modelId}]`
        );
        cachedRapidMlx = { baseUrl, modelId };
        return cachedRapidMlx;
      }
    } catch {
      // 该端口未启动，继续检测下一个端口
    }
  }

  cachedRapidMlx = null;
  return null;
}

async function callGeminiPrompt<T>(
  systemPrompt: string,
  userPrompt: string,
  apiKey: string,
  preferredModels?: string[]
): Promise<T | null> {
  const customModel = process.env.GEMINI_MODEL?.trim();
  const defaultModels = [
    "gemini-3.5-flash-lite",
    "gemini-3.1-flash-lite",
    "gemini-3.5-flash",
  ];
  const candidateModels = customModel
    ? Array.from(new Set([customModel, ...(preferredModels ?? [])]))
    : (preferredModels ?? defaultModels);

  for (const modelName of candidateModels) {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelName)}:generateContent`;

    for (let attempt = 0; attempt < 2; attempt++) {
      let res: Response;
      try {
        res = await fetch(endpoint, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-goog-api-key": apiKey,
          },
          body: JSON.stringify({
            system_instruction: {
              parts: [{ text: systemPrompt }],
            },
            contents: [
              {
                parts: [{ text: userPrompt }],
              },
            ],
            generationConfig: {
              responseMimeType: "application/json",
              temperature: 0.25,
            },
          }),
          signal: AbortSignal.timeout(25_000),
        });
      } catch {
        if (attempt === 0) {
          await sleep(2000);
          continue;
        }
        break;
      }

      if ((res.status === 429 || res.status === 503) && attempt === 0) {
        await sleep(5000);
        continue;
      }

      if (!res.ok) break;
      const data = (await res.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
      if (text) {
        const parsed = extractJsonGeneric<T>(text);
        if (parsed) return parsed;
      }
    }
  }

  return null;
}

async function callOpenAICompatiblePrompt<T>(
  systemPrompt: string,
  userPrompt: string,
  apiKey: string,
  baseUrl: string,
  model: string,
  isLocalMlx = false,
  maxTokens = 2200
): Promise<T | null> {
  const bodyPayload: Record<string, unknown> = {
    model,
    temperature: 0.25,
    max_tokens: maxTokens,
    messages: [
      { role: "system", content: systemPrompt },
      { role: "user", content: userPrompt },
    ],
  };

  if (!isLocalMlx) {
    bodyPayload.response_format = { type: "json_object" };
  }

  const timeoutMs = isLocalMlx ? 60_000 : 25_000;
  const maxAttempts = isLocalMlx ? 1 : 2;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    let res: Response;
    try {
      res = await fetch(`${baseUrl.replace(/\/$/, "")}/chat/completions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify(bodyPayload),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch {
      if (attempt < maxAttempts - 1) {
        await sleep(2000);
        continue;
      }
      return null;
    }

    if ((res.status === 429 || res.status === 503) && attempt < maxAttempts - 1) {
      await sleep(5000);
      continue;
    }

    if (!res.ok) return null;
    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const text = data?.choices?.[0]?.message?.content;
    return text ? extractJsonGeneric<T>(text) : null;
  }

  return null;
}

async function callLocalAgyCliPrompt<T>(
  systemPrompt: string,
  userPrompt: string
): Promise<T | null> {
  const model = process.env.AGY_MODEL?.trim() || "gemini-4-hydrogen-low";
  const inferredEffort = model.endsWith("-xhigh")
    ? "xhigh"
    : model.endsWith("-high")
      ? "high"
      : model.endsWith("-medium")
        ? "medium"
        : "low";
  const effort = process.env.AGY_EFFORT?.trim() || inferredEffort;
  const combinedPrompt = [
    systemPrompt,
    "",
    "---",
    "",
    userPrompt,
    "",
    "Output ONLY the raw JSON object (no markdown fences, no commentary).",
  ].join("\n");

  try {
    const { stdout } = await execFileAsync(
      "agy",
      [
        "-p",
        combinedPrompt,
        "--output-format",
        "json",
        "--model",
        model,
        "--effort",
        effort,
        "--disable-slash-commands",
        "--print-timeout",
        "90s",
      ],
      {
        timeout: 95_000,
        maxBuffer: 4 * 1024 * 1024,
        env: process.env,
      }
    );

    const envelope = extractJsonGeneric<{
      status?: string;
      response?: string;
    }>(stdout);
    const rawBody =
      typeof envelope?.response === "string" ? envelope.response : stdout;
    return extractJsonGeneric<T>(rawBody);
  } catch (err) {
    console.warn(
      "[Distiller] Local agy CLI invocation failed:",
      err instanceof Error ? err.message : "Request failed"
    );
    return null;
  }
}

export async function invokeStructuredLlm<T>(
  systemPrompt: string,
  userPrompt: string,
  callIndex = 0,
  preferredGeminiModels?: string[],
  maxTokens = 2200
): Promise<T | null> {
  const isCiEnv =
    process.env.CI === "true" ||
    process.env.CI === "1" ||
    process.env.GITHUB_ACTIONS === "true";
  const useAgyCli =
    !isCiEnv &&
    (process.env.USE_AGY_CLI?.trim() === "1" ||
      process.env.USE_AGY_CLI?.trim().toLowerCase() === "true");
  const customMlxUrl = process.env.RAPID_MLX_URL?.trim() || undefined;
  const explicitRapidModel = process.env.RAPID_MLX_MODEL?.trim();
  const ollamaModel = process.env.OLLAMA_MODEL?.trim();
  const ollamaHost =
    process.env.OLLAMA_BASE_URL?.trim() || "http://127.0.0.1:11434/v1";
  const geminiKey = process.env.GEMINI_API_KEY?.trim();
  const llmKey = process.env.LLM_API_KEY?.trim();
  const llmBaseUrl =
    process.env.LLM_BASE_URL?.trim() || "https://api.deepseek.com/v1";
  const llmModel = process.env.LLM_MODEL?.trim() || "deepseek-chat";

  try {
    // 优先级 0（仅本地显式开启 USE_AGY_CLI=1 时）：调用已安装的本地 agy CLI 非交互模式
    if (useAgyCli) {
      const res = await callLocalAgyCliPrompt<T>(systemPrompt, userPrompt);
      if (res) return res;
    }

    // 优先级 1：自动探测本机 8080~8083 / 8000 端口的 Rapid-MLX 服务，在线即优先使用
    const detectedMlx = await detectLocalRapidMlx(customMlxUrl);
    if (detectedMlx) {
      const res = await callOpenAICompatiblePrompt<T>(
        systemPrompt,
        userPrompt,
        "not-needed",
        detectedMlx.baseUrl,
        explicitRapidModel || detectedMlx.modelId,
        true,
        maxTokens
      );
      if (res) return res;
    }

    if (ollamaModel) {
      const res = await callOpenAICompatiblePrompt<T>(
        systemPrompt,
        userPrompt,
        "ollama",
        ollamaHost,
        ollamaModel,
        true,
        maxTokens
      );
      if (res) return res;
    }

    if (geminiKey) {
      if (callIndex > 0) await sleep(4200);
      const res = await callGeminiPrompt<T>(
        systemPrompt,
        userPrompt,
        geminiKey,
        preferredGeminiModels
      );
      if (res) return res;
    }

    if (llmKey) {
      const res = await callOpenAICompatiblePrompt<T>(
        systemPrompt,
        userPrompt,
        llmKey,
        llmBaseUrl,
        llmModel,
        false,
        maxTokens
      );
      if (res) return res;
    }
  } catch (err) {
    console.warn(
      "[Distiller] Structured LLM call failed:",
      err instanceof Error ? err.message : "Request failed"
    );
  }

  return null;
}
