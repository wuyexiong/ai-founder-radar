declare module "virtual:vite-rsc/assets-manifest" {
  interface ViteRscAssetsManifest {
    clientEntryUrl?: string;
    serverResources?: Record<string, { js?: string[]; css?: string[] }>;
  }
  const manifest: ViteRscAssetsManifest;
  export default manifest;
}
