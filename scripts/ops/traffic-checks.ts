import {
  FREE_TIER_LIMITS,
  calcDeltaPct,
  cfGraphQl,
  cfRestGet,
  formatPct,
  type D1HealthSnapshot,
  type TrafficSnapshot,
  type WranglerProjectMeta,
} from "./types-and-http";

export async function collectTrafficSnapshot(
  token: string,
  accountId: string,
  zoneId: string | null,
  meta: WranglerProjectMeta
): Promise<TrafficSnapshot> {
  const now = new Date();
  const nowIso = now.toISOString();
  const h24Iso = new Date(now.getTime() - 24 * 3600 * 1000).toISOString();
  const h48Iso = new Date(now.getTime() - 48 * 3600 * 1000).toISOString();
  const todayUtc = nowIso.slice(0, 10);

  interface AcctGqlData {
    viewer: {
      accounts: Array<{
        worker24h: Array<{ sum: { requests: number; errors: number } }>;
        workerPrev24h: Array<{ sum: { requests: number } }>;
        rum24hByBrowser: Array<{
          dimensions: { userAgentBrowser: string; bot: number };
          count: number;
          sum: { visits: number };
        }>;
        rumPrev24h: Array<{
          count: number;
          sum: { visits: number };
        }>;
        rum24hPaths: Array<{
          dimensions: { requestPath: string };
          count: number;
          sum: { visits: number };
        }>;
        rum24hReferers: Array<{
          dimensions: { refererHost: string };
          count: number;
          sum: { visits: number };
        }>;
        rum24hCountries: Array<{
          dimensions: { countryName: string };
          count: number;
          sum: { visits: number };
        }>;
      }>;
    };
  }

  const acctPromise = cfGraphQl<AcctGqlData>(
    token,
    `query($acct: String!, $h24: Time!, $h48: Time!, $now: Time!, $worker: String!, $host: String!) {
      viewer {
        accounts(filter: { accountTag: $acct }) {
          worker24h: workersInvocationsAdaptive(
            limit: 10,
            filter: { datetime_geq: $h24, datetime_leq: $now, scriptName: $worker }
          ) {
            sum { requests errors }
          }
          workerPrev24h: workersInvocationsAdaptive(
            limit: 10,
            filter: { datetime_geq: $h48, datetime_leq: $h24, scriptName: $worker }
          ) {
            sum { requests }
          }
          rum24hByBrowser: rumPageloadEventsAdaptiveGroups(
            limit: 50,
            filter: { datetime_geq: $h24, datetime_leq: $now, requestHost: $host }
          ) {
            dimensions { userAgentBrowser bot }
            count
            sum { visits }
          }
          rumPrev24h: rumPageloadEventsAdaptiveGroups(
            limit: 10,
            filter: { datetime_geq: $h48, datetime_leq: $h24, requestHost: $host, bot: 0 }
          ) {
            count
            sum { visits }
          }
          rum24hPaths: rumPageloadEventsAdaptiveGroups(
            limit: 8,
            filter: { datetime_geq: $h24, datetime_leq: $now, requestHost: $host },
            orderBy: [count_DESC]
          ) {
            dimensions { requestPath }
            count
            sum { visits }
          }
          rum24hReferers: rumPageloadEventsAdaptiveGroups(
            limit: 8,
            filter: { datetime_geq: $h24, datetime_leq: $now, requestHost: $host },
            orderBy: [count_DESC]
          ) {
            dimensions { refererHost }
            count
            sum { visits }
          }
          rum24hCountries: rumPageloadEventsAdaptiveGroups(
            limit: 8,
            filter: { datetime_geq: $h24, datetime_leq: $now, requestHost: $host },
            orderBy: [count_DESC]
          ) {
            dimensions { countryName }
            count
            sum { visits }
          }
        }
      }
    }`,
    {
      acct: accountId,
      h24: h24Iso,
      h48: h48Iso,
      now: nowIso,
      worker: meta.workerName,
      host: meta.siteHost,
    }
  );

  interface ZoneGqlData {
    viewer: {
      zones: Array<{
        hourly48: Array<{
          dimensions: { datetime: string };
          sum: {
            requests: number;
            cachedRequests: number;
            pageViews: number;
            bytes: number;
          };
        }>;
        today: Array<{
          uniq: { uniques: number };
        }>;
      }>;
    };
  }

  const zonePromise = zoneId
    ? cfGraphQl<ZoneGqlData>(
        token,
        `query($zone: String!, $h48: Time!, $now: Time!, $today: Date!) {
          viewer {
            zones(filter: { zoneTag: $zone }) {
              hourly48: httpRequests1hGroups(
                limit: 60,
                filter: { datetime_geq: $h48, datetime_leq: $now },
                orderBy: [datetime_ASC]
              ) {
                dimensions { datetime }
                sum { requests cachedRequests pageViews bytes }
              }
              today: httpRequests1dGroups(
                limit: 2,
                filter: { date_geq: $today, date_leq: $today }
              ) {
                uniq { uniques }
              }
            }
          }
        }`,
        { zone: zoneId, h48: h48Iso, now: nowIso, today: todayUtc }
      )
    : Promise.resolve(null);

  const [acctData, zoneData] = await Promise.all([acctPromise, zonePromise]);
  const acct = acctData.viewer.accounts[0];
  const zone = zoneData?.viewer?.zones?.[0];

  const h24Ms = now.getTime() - 24 * 3600 * 1000;
  const h48Ms = now.getTime() - 48 * 3600 * 1000;
  let zoneReq24 = 0;
  let zoneCached24 = 0;
  let zonePv24 = 0;
  let zoneBytes24 = 0;
  let zoneReqPrev = 0;
  let zonePvPrev = 0;

  for (const row of zone?.hourly48 ?? []) {
    const t = new Date(row.dimensions.datetime).getTime();
    if (t > h24Ms) {
      zoneReq24 += row.sum.requests;
      zoneCached24 += row.sum.cachedRequests;
      zonePv24 += row.sum.pageViews;
      zoneBytes24 += row.sum.bytes;
    } else if (t > h48Ms) {
      zoneReqPrev += row.sum.requests;
      zonePvPrev += row.sum.pageViews;
    }
  }

  const workerReq24 = (acct?.worker24h ?? []).reduce(
    (s, r) => s + r.sum.requests,
    0
  );
  const workerErr24 = (acct?.worker24h ?? []).reduce(
    (s, r) => s + r.sum.errors,
    0
  );
  const workerReqPrev = (acct?.workerPrev24h ?? []).reduce(
    (s, r) => s + r.sum.requests,
    0
  );

  let rumTotalPv = 0;
  let rumTotalVisits = 0;
  let rumSuspectedHeadlessPv = 0;
  let rumHumanPv = 0;
  let rumHumanVisits = 0;

  for (const row of acct?.rum24hByBrowser ?? []) {
    const browser = row.dimensions.userAgentBrowser || "Unknown";
    const isBot =
      row.dimensions.bot === 1 ||
      browser === "Unknown" ||
      /headless|bot|crawler|spider/i.test(browser);

    if (row.dimensions.bot === 0) {
      rumTotalPv += row.count;
      rumTotalVisits += row.sum.visits;
    }
    if (isBot) {
      rumSuspectedHeadlessPv += row.count;
    } else {
      rumHumanPv += row.count;
      rumHumanVisits += row.sum.visits;
    }
  }

  const rumPrevPv = (acct?.rumPrev24h ?? []).reduce((s, r) => s + r.count, 0);
  const rumPrevVisits = (acct?.rumPrev24h ?? []).reduce(
    (s, r) => s + r.sum.visits,
    0
  );

  return {
    zoneName: meta.zoneName,
    workerName: meta.workerName,
    siteHost: meta.siteHost,
    last24h: {
      zoneRequests: zoneReq24,
      zoneCachedRequests: zoneCached24,
      zoneCacheHitPct: formatPct(zoneCached24, Math.max(1, zoneReq24)),
      zonePageViews: zonePv24,
      zoneBytes: zoneBytes24,
      workerRequests: workerReq24,
      workerErrors: workerErr24,
      workerQuotaPct: formatPct(
        workerReq24,
        FREE_TIER_LIMITS.workerRequestsPerDay
      ),
      rumTotalPageviews: rumTotalPv,
      rumTotalVisits,
      rumSuspectedHeadlessPageviews: rumSuspectedHeadlessPv,
      rumHumanBrowserPageviews: rumHumanPv,
      rumHumanBrowserVisits: rumHumanVisits,
    },
    prev24h: {
      zoneRequests: zoneReqPrev,
      zonePageViews: zonePvPrev,
      workerRequests: workerReqPrev,
      rumTotalPageviews: rumPrevPv,
      rumTotalVisits: rumPrevVisits,
    },
    zoneRequestsDeltaPct: calcDeltaPct(zoneReq24, zoneReqPrev),
    workerRequestsDeltaPct: calcDeltaPct(workerReq24, workerReqPrev),
    todayUtcUniques: zone?.today?.[0]?.uniq?.uniques ?? null,
    topPaths24h: (acct?.rum24hPaths ?? []).map((r) => ({
      path: r.dimensions.requestPath,
      pageviews: r.count,
      visits: r.sum.visits,
    })),
    topReferers24h: (acct?.rum24hReferers ?? []).map((r) => ({
      referer: r.dimensions.refererHost || "(direct)",
      pageviews: r.count,
      visits: r.sum.visits,
    })),
    topCountries24h: (acct?.rum24hCountries ?? []).map((r) => ({
      country: r.dimensions.countryName || "??",
      pageviews: r.count,
      visits: r.sum.visits,
    })),
  };
}

export async function collectD1AnalyticsMetrics(
  token: string,
  accountId: string,
  databaseId: string
): Promise<{
  metrics24h: D1HealthSnapshot["metrics24h"];
  prev24h: D1HealthSnapshot["prev24h"];
  sizeBytes: number | null;
}> {
  const now = new Date();
  const h24Iso = new Date(now.getTime() - 24 * 3600 * 1000).toISOString();
  const h48Iso = new Date(now.getTime() - 48 * 3600 * 1000).toISOString();

  interface D1GqlData {
    viewer: {
      accounts: Array<{
        last24h: Array<{
          sum: {
            readQueries: number;
            writeQueries: number;
            rowsRead: number;
            rowsWritten: number;
          };
          quantiles: {
            queryBatchTimeMsP50: number | null;
            queryBatchTimeMsP90: number | null;
          };
        }>;
        prev24h: Array<{
          sum: {
            readQueries: number;
            rowsRead: number;
            rowsWritten: number;
          };
        }>;
      }>;
    };
  }

  const [gqlData, dbMeta] = await Promise.all([
    cfGraphQl<D1GqlData>(
      token,
      `query($acct: String!, $h24: Time!, $h48: Time!, $now: Time!, $dbId: String!) {
        viewer {
          accounts(filter: { accountTag: $acct }) {
            last24h: d1AnalyticsAdaptiveGroups(
              limit: 10,
              filter: { datetimeHour_geq: $h24, datetimeHour_leq: $now, databaseId: $dbId }
            ) {
              sum { readQueries writeQueries rowsRead rowsWritten }
              quantiles { queryBatchTimeMsP50 queryBatchTimeMsP90 }
            }
            prev24h: d1AnalyticsAdaptiveGroups(
              limit: 10,
              filter: { datetimeHour_geq: $h48, datetimeHour_leq: $h24, databaseId: $dbId }
            ) {
              sum { readQueries rowsRead rowsWritten }
            }
          }
        }
      }`,
      {
        acct: accountId,
        h24: h24Iso,
        h48: h48Iso,
        now: now.toISOString(),
        dbId: databaseId,
      }
    ),
    cfRestGet<{ file_size?: number }>(
      token,
      `/accounts/${accountId}/d1/database/${databaseId}`
    ).catch(() => ({ file_size: undefined })),
  ]);

  const acct = gqlData.viewer.accounts[0];
  const cur = acct?.last24h?.[0];
  const prev = acct?.prev24h?.[0];

  const metrics24h = cur
    ? {
        readQueries: cur.sum.readQueries,
        writeQueries: cur.sum.writeQueries,
        rowsRead: cur.sum.rowsRead,
        rowsWritten: cur.sum.rowsWritten,
        rowsReadQuotaPct: formatPct(
          cur.sum.rowsRead,
          FREE_TIER_LIMITS.d1RowsReadPerDay
        ),
        rowsWrittenQuotaPct: formatPct(
          cur.sum.rowsWritten,
          FREE_TIER_LIMITS.d1RowsWrittenPerDay
        ),
        p50Ms:
          cur.quantiles.queryBatchTimeMsP50 != null
            ? Number(cur.quantiles.queryBatchTimeMsP50.toFixed(2))
            : null,
        p90Ms:
          cur.quantiles.queryBatchTimeMsP90 != null
            ? Number(cur.quantiles.queryBatchTimeMsP90.toFixed(2))
            : null,
      }
    : null;

  const prev24h = prev
    ? {
        readQueries: prev.sum.readQueries,
        rowsRead: prev.sum.rowsRead,
        rowsWritten: prev.sum.rowsWritten,
      }
    : null;

  return {
    metrics24h,
    prev24h,
    sizeBytes: typeof dbMeta.file_size === "number" ? dbMeta.file_size : null,
  };
}
