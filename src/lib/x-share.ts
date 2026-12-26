export { getConfiguredXHandle, normalizeXHandle } from "@/lib/x-handle";
export {
  containsHttpUrl,
  formatXHashtags,
  getXCodePointWeight,
  measureXTextWeight,
  neutralizeBareDomainsForX,
  stripShareIcons,
  truncateToXWeight,
  X_FREE_CHAR_LIMIT,
  X_SHARE_MODES,
  X_URL_WEIGHT,
  type XShareMode,
  type XTextWeightMetrics,
} from "./x-share/types-and-weighting";
export {
  resolveSignalOriginInfo,
  type SignalOriginInfo,
} from "./x-share/extractors-and-context";
export {
  buildXIntentUrl,
  buildXShareBundle,
  type BuildXShareDraftsParams,
  type XShareBundle,
} from "./x-share/copy-builders";
