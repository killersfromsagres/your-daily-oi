"use client";
import { useEffect, useState } from "react";
import { Download, Smartphone, TvMinimal as Tv, Info, X } from "lucide-react";
import { detectInstalledZangFlixRuntime } from "@/lib/app-runtime";
import { TV_APK_RELEASE } from "@/lib/tv-build";

// Keep the install button downloading the real Android APK; the APK itself
// opens https://zangflix.lovable.app/ while Vercel hosting is paused.
// GitHub Releases supplies the APK binary independently of either host.
export const ANDROID_APK_URL =
  "https://github.com/killersfromsagres/your-daily-oi/releases/download/android-latest/ZANG-FLIX-Android.apk";
export const TV_APK_URL =
  "https://github.com/killersfromsagres/your-daily-oi/releases/download/tv-latest/ZANG-FLIX-TV.apk";

/**
 * Install CTA for real Android APK, NOT beforeinstallprompt/PWA shortcut.
 * Android controls user confirmation of side-loaded APK installation.
 */
export function InstallAppButton() {
  const [platform, setPlatform] = useState<"checking" | "installed" | "android" | "ios" | "other" | "tv">("checking");
  const [help, setHelp] = useState(false);

  useEffect(() => {
    // Check the CURRENT browsing context, not just whether the same phone has
    // installed the app. Browsing in Chrome must still offer the APK download.
    const synchronize = () => {
      if (detectInstalledZangFlixRuntime()) {
        setPlatform("installed");
        return;
      }

      const agent = navigator.userAgent;
      if (/smart.?tv|tizen|webos|web0s|android.?tv|googletv|aft[a-z0-9]+/i.test(agent)) {
        setPlatform("tv");
      } else if (/iPad|iPhone|iPod/i.test(agent)) {
        setPlatform("ios");
      } else if (/Android/i.test(agent)) {
        setPlatform("android");
      } else {
        setPlatform("other");
      }
    };

    // PWA launch modes can change after installation or when returning to a
    // previously open tab. Re-evaluate on resume and display-mode changes.
    const displayQueries = ["standalone", "minimal-ui"]
      .map(mode => window.matchMedia?.(`(display-mode: ${mode})`))
      .filter((query): query is MediaQueryList => Boolean(query));
    const onVisibilityChange = () => { if (!document.hidden) synchronize(); };

    synchronize();
    window.addEventListener("pageshow", synchronize);
    document.addEventListener("visibilitychange", onVisibilityChange);
    displayQueries.forEach(query => query.addEventListener?.("change", synchronize));
    return () => {
      window.removeEventListener("pageshow", synchronize);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      displayQueries.forEach(query => query.removeEventListener?.("change", synchronize));
    };
  }, []);

  // No CTA flash while hydration identifies the app, and no redundant
  // download/installation prompts in the native APK or an installed PWA.
  if (platform === "checking" || platform === "installed") return null;

  return (
    <div className="zf-install-header">
      {platform === "tv" ? <a href="/tv-app" className="zf-header-apk"><Tv size={17}/><span>Aplicativo para TV</span></a> : platform === "ios" ? (
        <button
          type="button" className="zf-header-apk"
          aria-label="Como adicionar ZANG FLIX ao iPhone"
          aria-expanded={help}
          onClick={() => setHelp(value => !value)}
        >
          <Download size={17} strokeWidth={1.9} aria-hidden="true" />
          <span className="zf-install-desktop-label">Instalar no iPhone</span>
          <span className="zf-install-mobile-label">Baixar app</span>
        </button>
      ) : (
        <a
          className="zf-header-apk"
          href={ANDROID_APK_URL}
          aria-label="Baixar aplicativo ZANG FLIX para Android em APK"
          title="Instalar ZANG FLIX Android (versão Lovable)"
        >
          <Download size={17} strokeWidth={1.9} aria-hidden="true" />
          <span className="zf-install-desktop-label">Baixar aplicativo</span>
          <span className="zf-install-mobile-label">Baixar app</span>
        </a>
      )}
      {platform !== "tv" && <>
        <a
          className="zf-header-apk zf-tv-apk-download"
          href={TV_APK_URL}
          aria-label="Baixar aplicativo ZANG FLIX para Android TV e Google TV em APK"
          title={`Baixar o APK ${TV_APK_RELEASE} para Android TV e Google TV`}
        >
          <Tv size={17} strokeWidth={1.9} aria-hidden="true" />
          <span>Baixar TV</span>
        </a>
        <a href="/tv-app" className="zf-install-tv-link" aria-label="Ver instruções de instalação para outras TVs" title="Compatibilidade e instalação na TV"><Info size={16} aria-hidden="true"/></a>
      </>}
      {help && platform === "ios" && (
        <div className="zf-install-help" role="dialog" aria-label="Adicionar ao iPhone">
          <div className="zf-install-help-head">
            <Smartphone size={18} aria-hidden="true" />
            <strong>ZANG FLIX no iPhone</strong>
            <button type="button" onClick={() => setHelp(false)} aria-label="Fechar instruções"><X size={17} /></button>
          </div>
          <p>Abra o site no Safari, toque em Compartilhar e escolha Adicionar à Tela de Início.</p>
          <small>Arquivos APK são exclusivos do Android. O Safari não instala APK.</small>
        </div>
      )}
    </div>
  );
}
