import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  Outlet,
  Link,
  createRootRouteWithContext,
  useRouter,
  useRouterState,
  useNavigate,
  HeadContent,
  Scripts,
} from "@tanstack/react-router";
import { useEffect, useState, type ReactNode } from "react";
import tvExperienceCss from "../styles/tv-experience.css?url";
import tvAppPremiumCss from "../styles/tv-app-premium.css?url";
import tvHomeCss from "../styles/tv-home.css?url";
import friday13Css from "../styles/friday13-edition.css?url";
import { Friday13EditionProvider } from "@/components/catalog/Friday13Edition";
import mobileCatalogCss from "../styles/mobile-catalog-filters.css?url";
import playerFullscreenCss from "../styles/player-fullscreen.css?url";
import iconographyCss from "../styles/iconography.css?url";
import appCss from "../styles.css?url";
import brandCss from "../styles/zang-brand.css?url";
import headerCss from "../styles/header.css?url";
import cardsCss from "../styles/cards.css?url";
import heroCss from "../styles/hero.css?url";
import homeCss from "../styles/home.css?url";
import playerCss from "../styles/player.css?url";
import tvCss from "../styles/tv.css?url";
import tvStudioCss from "../styles/tv-studio.css?url";
import tvGlassCss from "../styles/tv-glass.css?url";
import footballCss from "../styles/football-center.css?url";
import adaptiveCss from "../styles/adaptive-navigation.css?url";
import mobileAppCss from "../styles/mobile-app.css?url";
import navPremiumCss from "../styles/navigation-premium.css?url";
import liquidGlassNavCss from "../styles/liquid-glass-nav.css?url";
import appleGlassNavCss from "../styles/apple-glass-nav.css?url";
import referenceGlassDockCss from "../styles/reference-glass-dock.css?url";
import searchAutocompleteCss from "../styles/search-autocomplete.css?url";
import minimalLiveControlsCss from "../styles/live-controls-minimal.css?url";
import serverSelectorCss from "../styles/server-selector.css?url";
import { reportLovableError } from "../lib/lovable-error-reporting";
import tvCinemaFocusCss from "../styles/tv-cinema-focus.css?url";
import { installTvRemoteNavigation } from "@/lib/tv-remote";
import { TV_APP_BUILD, TV_DEPLOYMENT_ID } from "@/lib/tv-build";
import { Header } from "@/components/layout";
import { TvAccessGate } from "@/components/tv/TvAccessGate";
import tvAccessCss from "../styles/tv-access.css?url";

function NotFoundComponent() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-[#090909] px-4 text-white">
      <div className="max-w-md text-center">
        <h1 className="text-7xl font-black text-[#ff525b]">404</h1>
        <h2 className="mt-4 text-2xl font-bold">Página não encontrada</h2>
        <p className="mt-2 text-sm text-white/60">Este endereço não existe ou foi movido.</p>
        <Link to="/" className="ydo-btn-primary mt-6 inline-flex">Voltar ao Zang Flix</Link>
      </div>
    </div>
  );
}

function ErrorComponent({ error, reset }: { error: unknown; reset: () => void }) {
  const router = useRouter();
  useEffect(() => { reportLovableError(error, { boundary: "tanstack_root_error_component" }); }, [error]);
  return (
    <div className="flex min-h-screen items-center justify-center bg-[#090909] px-4 text-white">
      <div className="max-w-md text-center">
        <h1 className="text-2xl font-bold text-white">Erro ao carregar o Zang Flix</h1>
        <p className="mt-2 text-sm text-white/60">Tente novamente ou volte para o catálogo.</p>
        <div className="mt-6 flex justify-center gap-3">
          <button onClick={() => { router.invalidate(); reset(); }} className="ydo-btn-primary">Tentar novamente</button>
          <a href="/" className="ydo-btn-secondary">Ir para o início</a>
        </div>
      </div>
    </div>
  );
}

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1, viewport-fit=cover" },
      { name: "theme-color", content: "#090909" },
      { name: "zf-tv-deployment", content: TV_DEPLOYMENT_ID },
      { name: "application-name", content: "ZANG FLIX" },
      { name: "apple-mobile-web-app-title", content: "ZANG FLIX" },
      { name: "apple-mobile-web-app-capable", content: "yes" },
      { httpEquiv: "Cache-Control", content: "no-cache, no-store, must-revalidate" },
      { httpEquiv: "Pragma", content: "no-cache" },
      { httpEquiv: "Expires", content: "0" },
      { httpEquiv: "Content-Security-Policy", content: "upgrade-insecure-requests" },
      { title: "Zang Flix — Filmes e Séries em Alta Definição" },
      { name: "description", content: "Zang Flix reúne filmes e séries em uma experiência cinematográfica completa e fluida." },
      { property: "og:title", content: "Zang Flix — Seu próximo play começa aqui" },
      { property: "og:description", content: "Filmes, séries, animes e doramas com visual premium e player customizado." },
      { property: "og:type", content: "website" },
    ],
    links: [
      { rel: "stylesheet", href: appCss },
      { rel: "stylesheet", href: headerCss },
      { rel: "stylesheet", href: cardsCss },
      { rel: "stylesheet", href: heroCss },
      { rel: "stylesheet", href: homeCss },
      { rel: "stylesheet", href: playerCss },
      { rel: "stylesheet", href: tvCss },
        { rel: "stylesheet", href: tvStudioCss },
      { rel: "stylesheet", href: tvGlassCss },
      { rel: "stylesheet", href: footballCss },
      { rel: "stylesheet", href: adaptiveCss },
      { rel: "stylesheet", href: mobileAppCss },
      { rel: "stylesheet", href: searchAutocompleteCss },
      { rel: "stylesheet", href: minimalLiveControlsCss },
      { rel: "stylesheet", href: serverSelectorCss },
      { rel: "stylesheet", href: navPremiumCss },
      { rel: "stylesheet", href: liquidGlassNavCss },
      { rel: "stylesheet", href: appleGlassNavCss },
      { rel: "stylesheet", href: referenceGlassDockCss },
      { rel: "stylesheet", href: iconographyCss },
      { rel: "stylesheet", href: playerFullscreenCss },
      { rel: "stylesheet", href: mobileCatalogCss },
      { rel: "stylesheet", href: friday13Css },
      { rel: "stylesheet", href: tvExperienceCss },
      { rel: "stylesheet", href: tvAppPremiumCss },
      { rel: "stylesheet", href: tvHomeCss },
      { rel: "stylesheet", href: tvCinemaFocusCss },
      { rel: "stylesheet", href: tvAccessCss },
       { rel: "stylesheet", href: brandCss },
      { rel: "manifest", href: "/manifest.webmanifest" },
      { rel: "icon", href: "/brand/zang-icon.svg", type: "image/svg+xml" },
       { rel: "apple-touch-icon", href: "/favicon.png" },
      { rel: "preconnect", href: "https://fonts.googleapis.com" },
      { rel: "preconnect", href: "https://fonts.gstatic.com", crossOrigin: "anonymous" },
      { rel: "preconnect", href: "https://image.tmdb.org" },
      { rel: "preconnect", href: "https://saimo-filmes.pages.dev" },
    ],
  }),
  shellComponent: RootShell,
  component: RootComponent,
  notFoundComponent: NotFoundComponent,
  errorComponent: ErrorComponent,
});

function RootShell({ children }: { children: ReactNode }) {
  return (
    <html lang="pt-BR" className="dark">
      <head><HeadContent /></head>
      <body>{children}<Scripts /></body>
    </html>
  );
}

function RootComponent() {
  const { queryClient } = Route.useRouteContext();
  const pathname = useRouterState({ select: state => state.location.pathname });
  const navigate = useNavigate();
  const [tvWatch,setTvWatch] = useState(false);
  const [tvSession,setTvSession] = useState(false);
  const isDedicatedTvHome = ["/tv-home", "/tv-live", "/tv-title"].includes(pathname);
  useEffect(() => {
    let installed = false;
    try { installed = ["webos","tizen"].includes(sessionStorage.getItem("zf-installed-tv-app") || "") || sessionStorage.getItem("zf-dedicated-tv") === "1"; } catch {}
    if (isDedicatedTvHome || installed || /ZangFlixTV\//i.test(navigator.userAgent)) setTvSession(true);
  }, [isDedicatedTvHome, pathname]);
  useEffect(()=>{
    if(!pathname.startsWith("/assistir/")){setTvWatch(false);return;}
    let hosted=false;
    try{hosted=["webos","tizen"].includes(sessionStorage.getItem("zf-installed-tv-app")||"");}catch{}
    const isTv=/ZangFlixTV\//i.test(navigator.userAgent)||hosted||(()=>{try{return sessionStorage.getItem("zf-dedicated-tv")==="1"}catch{return false}})();
    setTvWatch(isTv);
    if(!isTv)return;
    document.documentElement.dataset["zfTvAppWatch"]="true";
    const removeRemote=installTvRemoteNavigation();
    const onBack=(event:KeyboardEvent)=>{
      if(event.key!=="BrowserBack" && ![10009,461,4].includes(event.keyCode))return;
      event.preventDefault();event.stopImmediatePropagation();
      if(document.fullscreenElement){void document.exitFullscreen().catch(()=>{});return;}
      const parts=pathname.split("/");
      const kind=parts[2],id=parts[3];
      if(!id){void navigate({to:"/tv-home"});return;}
      const type=kind==="filme"?"f":kind==="anime"?"a":"s";
      try{void navigate({to:"/tv-title",search:{id:decodeURIComponent(id),type}})}
      catch{void navigate({to:"/tv-home"})}
    };
    document.addEventListener("keydown",onBack,true);
    return()=>{removeRemote();document.removeEventListener("keydown",onBack,true);delete document.documentElement.dataset["zfTvAppWatch"];};
  },[pathname,navigate]);
  return (
    <QueryClientProvider client={queryClient}>
      <Friday13EditionProvider>
      <TvAccessGate required={isDedicatedTvHome || tvSession || tvWatch}>
      {!isDedicatedTvHome && !tvWatch && <div className="ambient-glow" aria-hidden />}
      {!isDedicatedTvHome && !tvWatch && <Header />}
      {tvWatch && <span hidden data-tv-build={TV_APP_BUILD} />}
      <Outlet />
      </TvAccessGate>
      </Friday13EditionProvider>
    </QueryClientProvider>
  );
}

