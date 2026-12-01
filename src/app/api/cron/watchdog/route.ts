import { NextResponse, type NextRequest } from "next/server";
import { isAuthorizedRevalidateToken } from "@/lib/revalidate";
import { executeWatchdogCheck } from "@/lib/watchdog";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" };

function resolveAuthorizedWatchdogRequest(authHeader: string | null): {
  configured: boolean;
  authorized: boolean;
} {
  const cronSecret = process.env.CRON_SECRET?.trim();
  const revalidateSecret = process.env.REVALIDATE_SECRET?.trim();

  if (!cronSecret && !revalidateSecret) {
    return { configured: false, authorized: false };
  }

  const authorized =
    (Boolean(cronSecret) &&
      isAuthorizedRevalidateToken(authHeader, cronSecret)) ||
    (Boolean(revalidateSecret) &&
      isAuthorizedRevalidateToken(authHeader, revalidateSecret));

  return { configured: true, authorized };
}

async function handleWatchdog(request: NextRequest) {
  const auth = resolveAuthorizedWatchdogRequest(
    request.headers.get("authorization")
  );

  if (!auth.configured) {
    return NextResponse.json(
      { ok: false, code: "WATCHDOG_NOT_CONFIGURED" },
      { status: 503, headers: NO_STORE_HEADERS }
    );
  }

  if (!auth.authorized) {
    return NextResponse.json(
      { ok: false, code: "UNAUTHORIZED" },
      { status: 401, headers: NO_STORE_HEADERS }
    );
  }

  const isDryRunDispatch =
    request.nextUrl.searchParams.get("dryRun") === "1" ||
    request.nextUrl.searchParams.get("dryRun") === "true";

  const outcome = await executeWatchdogCheck({ dryRun: isDryRunDispatch });
  return NextResponse.json(outcome.body, {
    status: outcome.httpStatus,
    headers: NO_STORE_HEADERS,
  });
}

export async function GET(request: NextRequest) {
  return handleWatchdog(request);
}

export async function POST(request: NextRequest) {
  return handleWatchdog(request);
}
