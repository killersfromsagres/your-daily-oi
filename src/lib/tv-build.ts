/** TV-only deployment compatibility contract. Keep the runtime stable for compatible hosted UI updates; native 2.9.1 checks this exact value. */
export const TV_APP_BUILD = "2.9.1";
/** Native APK release distributed by the site, independent of the legacy compatibility marker. */
export const TV_APK_RELEASE = "2.9.3";
export const TV_APP_PROTOCOL = 3;


/** Hosted cinema UI revision, independent of the native compatibility version. */
export const TV_UI_REVISION = "panorama-3";


// Injected at build time by Vite, identically in the hosted UI and API.
// Direct source/test execution has no deployed revision and must not auto-reload.
declare const __ZF_TV_DEPLOYMENT__: string;
export const TV_DEPLOYMENT_ID = typeof __ZF_TV_DEPLOYMENT__ === "string" ? __ZF_TV_DEPLOYMENT__ : "";
