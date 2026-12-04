/// <reference path="../.astro/types.d.ts" />

declare module "virtual:afr-build-snapshot" {
  import type { BuildSnapshotData } from "@/lib/build-snapshot";
  const snapshot: BuildSnapshotData | null;
  export default snapshot;
}
