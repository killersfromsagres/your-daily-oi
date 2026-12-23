import tvPerformanceCss from "../styles/tv-performance.css?url";
import tvStudioCinemaCss from "../styles/tv-studio-cinema.css?url";
import {TvRating,useTvVisibleMetadata} from "@/components/tv/TvRating";
import tvPanoramaCss from "../styles/tv-panorama.css?url";
import {tvArtworkUrl,tvArtworkSet} from "@/lib/tv-artwork";
import tvPremiumCss from "../styles/tv-cinema-premium.css?url";
import tvCinemaDesignCss from "../styles/tv-cinema-design.css?url";
import tvCinemaCss from "../styles/tv-cinema.css?url";
import tvReferenceCss from "../styles/tv-reference.css?url";
import tvArenaCss from "../styles/tv-arena.css?url";
import { HomeFootball } from "@/components/sports/HomeFootball";
import { TvSportsArena } from "@/components/tv/TvSportsArena";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { memo, useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { Check, ChevronRight, ChevronLeft, Clapperboard, Film, House, Info, ListVideo, Play, Search, Tv2, X, Plus, CircleHelp, Settings, Bell, Trophy } from "lucide-react";
import { useLiveSuggestions } from "@/components/search/useLiveSuggestions";
import { TvAnimeFrameIcon } from "@/components/icons/TvAnimeFrameIcon";
import { TvLibrary } from "@/components/tv/TvLibrary";
import { getProgress, getSavedList, toggleSaved } from "@/lib/storage";
import { useTvFocus } from "@/lib/tv-focus";
import { remoteKey } from "@/lib/tv-remote";
import {TV_APP_BUILD,TV_UI_REVISION} from "@/lib/tv-build";
import { installTvAutoUpdate } from "@/lib/tv-auto-update";
import {tvHeroesFromResponse} from "@/lib/tv-hero-client";
import type { WatchProgress } from "@/lib/types";
import { tvHistory, tvPercent, tvTime, tvRememberSession } from "@/lib/tv-watch-history";
import { Clock } from "lucide-react";
import {useTvGridColumns} from "@/lib/tv-grid";

type MediaType = "f" | "s" | "a";
interface TvItem { id:string; type:MediaType; title:string; posterUrl:string; backdropUrl?:string; overview?:string; year?:number|null; rating?:number|null; imdbRating?:number|null; genres?:string[] }
interface TvRow { id:string; title:string; type:MediaType; items:TvItem[] }
interface TvPayload { rows:TvRow[]; heroes?:TvItem[]; hero?:TvItem|null }
type Section = "all" | MediaType | "saved" | "recent" | "settings" | "help" | "sports";
const navOptions:ReadonlyArray<{key:Section;title:string}> = [
  {key:"all",title:"Início"},{key:"f",title:"Filmes"},{key:"s",title:"Séries"},{key:"a",title:"Animes"},{key:"saved",title:"Minha lista"},{key:"recent",title:"Histórico"}
];
const TV_HOME_CACHE_MS=3*60_000;
let homeSnapshot:{data:TvPayload;at:number}|null=null;
const mediaLabel:Record<MediaType,string> = {f:"FILME",s:"SÉRIE",a:"ANIME"};

export const Route=createFileRoute("/tv-home")({
  component:TvHome,
  validateSearch:(search:Record<string,unknown>):{section?:"sports"}=>search["section"]==="sports"?{section:"sports"}:{},
  head:()=>({links:[{rel:"stylesheet",href:tvCinemaCss},{rel:"stylesheet",href:tvReferenceCss},{rel:"stylesheet",href:tvArenaCss},{rel:"stylesheet",href:tvCinemaDesignCss},{rel:"stylesheet",href:tvPremiumCss},{rel:"stylesheet",href:tvPanoramaCss},{rel:"stylesheet",href:tvStudioCinemaCss},{rel:"stylesheet",href:tvPerformanceCss}],meta:[{title:"ZangFlix TV — Cinema em casa"},{name:"description",content:"Explore o catálogo ZangFlix com seu controle remoto."},{property:"og:title",content:"ZangFlix TV"},{property:"og:description",content:"Cinema em casa com ZangFlix."},{property:"og:type",content:"website"},{name:"twitter:card",content:"summary_large_image"}]})
});

function TvHome(){
  const navigate=useNavigate();
  const root=useRef<HTMLElement>(null);
  const searchInput=useRef<HTMLInputElement>(null);
  const searchColumns=useTvGridColumns("search");
  const requestedExtraArtwork=useRef(false);
  const initialSection=Route.useSearch().section;
  const [section,setSection]=useState<Section>(initialSection||"all");
  useEffect(()=>{
    if(initialSection)return;
    try{
      const last=sessionStorage.getItem("zf-tv-home-section") as Section|null;
      if(last&&["all","f","s","a","saved","recent","settings","help","sports"].includes(last))setSection(last);
    }catch{}
  },[]);
  const selectSection=useCallback((value:Section)=>{setSection(value);try{sessionStorage.setItem("zf-tv-home-section",value)}catch{}},[]);
  const searchOrigin=useRef<HTMLElement|null>(null);
  const showSearch=()=>{searchOrigin.current=document.activeElement instanceof HTMLElement?document.activeElement:null;setSearchOpen(true);};
  const closeSearch=useCallback(()=>{setSearchOpen(false);setQuery("");requestAnimationFrame(()=>{const old=searchOrigin.current;const id=old?.dataset["tvFocus"]||"open-search";root.current?.querySelector<HTMLElement>('[data-tv-focus="'+id+'"]')?.focus({preventScroll:true});});},[]);
  useEffect(()=>{if(initialSection==="sports")setSection("sports");},[initialSection]);
  const snapshot=useRef(homeSnapshot&&Date.now()-homeSnapshot.at<TV_HOME_CACHE_MS?homeSnapshot.data:null).current;
  const [rows,setRows]=useState<TvRow[]>(snapshot?.rows||[]);
  const [hero,setHero]=useState<TvItem|null>(snapshot?.hero||null);
  const [heroes,setHeroes]=useState<TvItem[]>(snapshot?tvHeroesFromResponse(snapshot):[]);
  const [heroIndex,setHeroIndex]=useState(0);
  const [focusedHero,setFocusedHero]=useState<TvItem|null>(null);
  const focusTimer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined);
  const lastNavigation=useRef(0);
  const previewItem=useCallback((item:TvItem)=>{
    lastNavigation.current=Date.now();
    clearTimeout(focusTimer.current);
    focusTimer.current=setTimeout(()=>{
      // A banner outside the viewport should not decode a new image for every rail.
      const banner=root.current?.querySelector(".zf-immersive-hero")?.getBoundingClientRect();
      if(banner&&banner.bottom>0&&banner.top<window.innerHeight&&document.visibilityState==="visible")setFocusedHero(item);
    },400);
  },[]);
  useEffect(()=>()=>clearTimeout(focusTimer.current),[]);
  useEffect(()=>{clearTimeout(focusTimer.current);},[section]);
  const [failedBackdrops,setFailedBackdrops]=useState<string[]>([]);
  const [loading,setLoading]=useState(!snapshot);
  const [error,setError]=useState(false);
  const [searchOpen,setSearchOpen]=useState(false);
  const [exitOpen,setExitOpen]=useState(false);
  const previousExitFocus=useRef<HTMLElement|null>(null);
  const closeExit=useCallback(()=>{setExitOpen(false);requestAnimationFrame(()=>previousExitFocus.current?.focus({preventScroll:true}));},[]);
  const confirmExit=()=>{
    setExitOpen(false);
    if(/ZangFlixTV/i.test(navigator.userAgent)){window.location.assign("zangflix://exit");return;}
    if(window.history.length>1)window.history.back();
    else {window.close();requestAnimationFrame(()=>previousExitFocus.current?.focus());}
  };
  useEffect(()=>{if(!exitOpen)return;const frame=requestAnimationFrame(()=>root.current?.querySelector<HTMLElement>('[data-tv-focus="exit-cancel"]')?.focus({preventScroll:true}));return()=>cancelAnimationFrame(frame);},[exitOpen]);
  const [query,setQuery]=useState("");
  const [saved,setSaved]=useState<string[]>([]);
  const [progress,setProgress]=useState<WatchProgress[]>([]);
  const [rotate,setRotate]=useState(true);
  const [clock,setClock]=useState("");
  const [nativeVersion,setNativeVersion]=useState("");
  useEffect(()=>{setNativeVersion(navigator.userAgent.match(/ZangFlixTV\/([\d.]+)/i)?.[1]||"")},[]);
  useEffect(()=>{const update=()=>setClock(new Date().toLocaleTimeString("pt-BR",{hour:"2-digit",minute:"2-digit"}));update();const timer=window.setInterval(update,30000);return()=>window.clearInterval(timer);},[]);
  useEffect(()=>{try{setRotate(localStorage.getItem("zf-tv-rotate")!=="off"&&!window.matchMedia("(prefers-reduced-motion: reduce)").matches)}catch{}},[]);
  const toggleRotate=()=>{const next=!rotate;setRotate(next);try{localStorage.setItem("zf-tv-rotate",next?"on":"off")}catch{}};
  const {suggestions,status}=useLiveSuggestions(query,searchOpen);
  const onBack=useCallback(()=>{
    if(exitOpen){closeExit();return;}
    if(searchOpen){closeSearch();}
    else if(section!=="all")selectSection("all");
    else {previousExitFocus.current=document.activeElement instanceof HTMLElement?document.activeElement:null;setExitOpen(true);}
  },[searchOpen,section,exitOpen,closeExit,closeSearch,selectSection]);
  useTvFocus({route:"home",root,onBack});


  useEffect(()=>{
    tvRememberSession();
    const refresh=()=>{setSaved(getSavedList());setProgress(getProgress());};refresh();
    window.addEventListener("focus",refresh);
    if(snapshot)return()=>window.removeEventListener("focus",refresh);
    const controller=new AbortController();
    fetch("/api/catalogo?tv=1",{signal:controller.signal})
      .then(async r=>{if(!r.ok)throw Error("Erro "+r.status);return r.json() as Promise<TvPayload>})
      .then(data=>{
        if(controller.signal.aborted)return;
        const valid=Array.isArray(data.rows)?data.rows.filter(r=>Array.isArray(r.items)):[];
        homeSnapshot={data:{...data,rows:valid,hero:data.hero||valid[0]?.items[0]||null},at:Date.now()};
        setRows(valid);
        setHero(homeSnapshot.data.hero||null);
        setHeroes(tvHeroesFromResponse(data));
        setHeroIndex(0);
      })
      .catch(()=>{if(!controller.signal.aborted)setError(true)})
      .finally(()=>{if(!controller.signal.aborted)setLoading(false)});
    return()=>{controller.abort();window.removeEventListener("focus",refresh);};
  },[]);
  // The hosted TV UI refreshes only on an idle catalog, never inside a player.
  useEffect(()=>installTvAutoUpdate(),[]);
  useEffect(()=>{
    if(loading||requestedExtraArtwork.current||snapshot?.heroes?.length)return;
    requestedExtraArtwork.current=true;
    const controller=new AbortController();
    const timer=window.setTimeout(()=>controller.abort(),23000);
    const fetchHeroes=async(path:string)=>{
      const response=await fetch(path,{signal:controller.signal,cache:"no-store"});
      if(!response.ok)throw Error("HTTP "+response.status);
      const data:unknown=await response.json();
      return tvHeroesFromResponse(data);
    };
    const start=window.setTimeout(()=>void (async()=>{
      let selection:TvItem[]=[];
      try{selection=await fetchHeroes("/api/tv/featured")}
      catch{
        // Older deployed backends supplied this endpoint long before /api/tv/featured.
        try{selection=await fetchHeroes("/api/destaques")}catch{}
      }
      if(controller.signal.aborted)return;
      setHeroes(current=>{
        if(!selection.length)return current;
        const active=typeof document!=="undefined"?document.activeElement?.getAttribute("data-tv-focus"):null;
        const focused=current.find(item=>active==="poster-featured-"+item.id);
        const first=focused||current[0];
        const unique=new Map([...(first?[first]:[]),...selection,...current].map(item=>[item.type+":"+item.id,item] as const));
        const merged=[...unique.values()].slice(0,10);
        if(homeSnapshot)homeSnapshot={...homeSnapshot,data:{...homeSnapshot.data,heroes:merged}};
        return merged;
      });
    })().finally(()=>window.clearTimeout(timer)),2200);
    return()=>{controller.abort();window.clearTimeout(timer);window.clearTimeout(start)};
  },[loading]);

  useEffect(()=>{
    if(!searchOpen)return;
    const frame=requestAnimationFrame(()=>searchInput.current?.focus({preventScroll:true}));
    return()=>cancelAnimationFrame(frame);
  },[searchOpen]);

  const allItems=useMemo(()=>rows.flatMap(r=>r.items),[rows]);
  const itemsByKey=useMemo(()=>new Map(allItems.map(i=>[i.type+":"+i.id,i])),[allItems]);
  const uniqueSaved=useMemo(()=>{const ids=new Set(saved);const seen=new Set<string>();return allItems.filter(item=>{if(!ids.has(item.id)||seen.has(item.id))return false;seen.add(item.id);return true;}).slice(0,20);},[allItems,saved]);
  const watching=useMemo(()=>tvHistory(progress),[progress]);
  const recent=useMemo(()=>tvHistory(progress,false),[progress]);
  const shelves=useMemo(()=>{
    const base=section==="all"?rows.map(row=>{
      if(row.id==="featured")return row;
      const highlighted=heroes.filter(item=>item.type===row.type);
      return highlighted.length?{...row,items:[...new Map([...highlighted,...row.items].map(item=>[item.type+":"+item.id,item] as const)).values()].slice(0,26)}:row;
    }):section==="saved"||section==="recent"?[]:rows.filter(row=>row.type===section);
    const leading:TvRow[]=[];
    if((section==="saved"||section==="all")&&uniqueSaved.length)leading.push({id:"saved",title:"Minha lista",type:"f",items:uniqueSaved});
    return [...leading,...base];
  },[rows,section,uniqueSaved,heroes]);

  const openItem=useCallback((item:Pick<TvItem,"id"|"type">)=>{
    void navigate({to:"/tv-title",search:{id:item.id,type:item.type}});
  },[navigate]);
  const openProgress=(p:WatchProgress)=>{const id=p.contentId||p.id;if(p.type==="f")void navigate({to:"/assistir/filme/$id",params:{id}});else if(p.season!=null&&p.episode!=null&&tvPercent(p)<92){const params={id,temp:String(p.season),ep:String(p.episode)};if(p.type==="a")void navigate({to:"/assistir/anime/$id/$temp/$ep",params});else void navigate({to:"/assistir/serie/$id/$temp/$ep",params});}else openItem({id,type:p.type});};
  const addSaved=()=>{
    if(!spotlight)return;
    toggleSaved(spotlight.id);setSaved(getSavedList());
  };
  const playHero=()=>{
    if(!spotlight)return;
    if(spotlight.type==="f")void navigate({to:"/assistir/filme/$id",params:{id:spotlight.id}});
    else openItem(spotlight);
  };
  useEffect(()=>{
    if(!rotate||searchOpen||exitOpen||section!=="all"||heroes.length<2||window.matchMedia("(prefers-reduced-motion: reduce)").matches)return;
    const timer=window.setInterval(()=>{
      if(document.visibilityState!=="visible" || Date.now()-lastNavigation.current<16000 || document.activeElement?.closest("[data-tv-focus]") && !document.activeElement?.closest(".zf-tv-topmenu"))return;
      setFocusedHero(null);
      setHeroIndex(n=>(n+1)%heroes.length);
    },14000);
    return()=>window.clearInterval(timer);
  },[heroes,searchOpen,section,rotate,exitOpen]);
  const searchKeys=(event:KeyboardEvent<HTMLInputElement>)=>{
    const key=remoteKey(event.nativeEvent);
    if(key==="Enter"||key==="Select"){
      event.preventDefault();
      if(suggestions[0])openItem(suggestions[0]);
      
    }
  };
  const baseSpotlight=focusedHero??heroes[heroIndex]??hero??shelves[0]?.items[0]??null;
  const {meta:heroMetadata}=useTvVisibleMetadata(section==="all"?baseSpotlight:null,true);
  const spotlight:TvItem|null=baseSpotlight&&heroMetadata?{...baseSpotlight,...heroMetadata,
    backdropUrl:heroMetadata.backdropUrl||baseSpotlight.backdropUrl,
    overview:heroMetadata.overview||baseSpotlight.overview,
    rating:heroMetadata.rating??baseSpotlight.rating,year:heroMetadata.year??baseSpotlight.year}:baseSpotlight;
  const heroProgress=spotlight?watching.find(p=>(p.contentId||p.id)===spotlight.id&&p.type===spotlight.type):undefined;
  const featured=useMemo(()=>heroes.length?heroes:rows.find(r=>r.id==="featured")?.items||rows[0]?.items||[],[heroes,rows]);
  const renderShelf=(shelf:TvRow,initial=false)=><TvShelf key={shelf.id} id={shelf.id} title={shelf.title} items={shelf.items} initial={initial} onPreview={previewItem} onOpen={openItem}/>;

  return <main className={"zf-tenfoot zf-tenfoot-home zf-tv-reference zf-tv-panorama zf-tv-studio"+(searchOpen?" zf-ref-search-open":"")} ref={root} onKeyDownCapture={()=>{lastNavigation.current=Date.now();}} data-tv-exclusive="true" data-tv-design="cinema" data-tv-ui={TV_UI_REVISION} data-tv-build={TV_APP_BUILD}>
    {exitOpen&&<div className="zf-tv-exit-scrim"><section role="dialog" aria-modal="true" aria-labelledby="zf-exit-title" data-tv-modal="true" className="zf-tv-exit-dialog"><img src="/brand/zang-mark.webp?v=2" alt="" width={48} height={48}/><h2 id="zf-exit-title">Sair do Zangflix?</h2><p>Você poderá continuar assistindo de onde parou.</p><div data-tv-row="exit-actions"><button type="button" data-tv-focus="exit-cancel" data-tv-start onClick={closeExit}>Continuar assistindo</button><button type="button" data-tv-focus="exit-confirm" onClick={confirmExit}>Sair do aplicativo</button></div></section></div>}
    {!searchOpen ? <>
      <header className="zf-tv-topmenu" aria-label="Navegação do ZangFlix TV">
        <div className="zf-tv-primary-nav" data-tv-row="primary-menu">
          <button className="zf-tv-brand" type="button" data-tv-focus="brand-home" data-tv-down-target="nav-all" onClick={()=>selectSection("all")} aria-label="Zang Flix — início"><img src="/brand/zang-word.webp?v=3" alt="Zang Flix" width={256} height={82}/></button>
          <nav aria-label="Menu principal">{navOptions.slice(0,4).map(option=><button type="button" key={option.key} data-tv-focus={"nav-"+option.key} data-tv-start={option.key==="all"?"":undefined} data-tv-down-target={section==="all"?"hero-play":section==="f"||section==="s"||section==="a"?"library-genre-0":undefined} aria-pressed={section===option.key} className={section===option.key?"is-selected":""} onClick={()=>{setFocusedHero(null);selectSection(option.key);}}>{option.key==="a"&&<TvAnimeFrameIcon size={22}/>} {option.title}</button>)}
          <button type="button" data-tv-focus="nav-live" onClick={()=>void navigate({to:"/tv-live"})}>TV ao vivo</button></nav>
          <time>{clock}</time>
        </div>
        <nav className="zf-tv-utility-nav" aria-label="Biblioteca e ferramentas" data-tv-row="primary-menu">
          <button type="button" data-tv-focus="open-search" aria-label="Buscar" onClick={showSearch}><Search size={22}/><span className="zf-studio-util-label">Buscar</span></button>
          {navOptions.slice(4).map(option=><button type="button" key={option.key} data-tv-focus={"nav-"+option.key} aria-label={option.title} aria-pressed={section===option.key} onClick={()=>selectSection(option.key)}>{option.key==="saved"?<ListVideo size={22}/>:<Clock size={22}/>}<span className="zf-studio-util-label">{option.title}</span></button>)}
          <button type="button" data-tv-focus="nav-sports" aria-label="Jogos de hoje" aria-pressed={section==="sports"} onClick={()=>selectSection("sports")}><Trophy size={22}/><span className="zf-studio-util-label">Jogos de hoje</span></button>
          <button type="button" data-tv-focus="nav-settings" aria-label="Configurações" aria-pressed={section==="settings"} onClick={()=>selectSection("settings")}><Settings size={22}/><span className="zf-studio-util-label">Configurações</span></button>
          <button type="button" data-tv-focus="nav-help" aria-label="Ajuda" aria-pressed={section==="help"} onClick={()=>selectSection("help")}><CircleHelp size={22}/><span className="zf-studio-util-label">Ajuda</span></button>
        </nav>
      </header>
      {section==="sports"?<TvSportsArena onWatch={id=>void navigate({to:"/tv-live",search:{channel:id,from:"sports"}})}/>:section==="settings"||section==="help"?<section className="zf-ref-utility" aria-label={section==="settings"?"Configurações":"Ajuda"}>
        <h1>{section==="settings"?"Configurações":"Ajuda"}</h1>
        {section==="settings"?<><p>Personalize a experiência na televisão.</p><button className="zf-ref-option" data-tv-row="settings" data-tv-focus="settings-rotation" data-tv-left-target="nav-settings" aria-pressed={rotate} onClick={toggleRotate}>Rotação automática do banner <strong>{rotate?"Ativada":"Desativada"}</strong></button><p>{nativeVersion?`Versão do aplicativo: ${nativeVersion} · `:""}Atualizações automáticas</p></>:<><p>Use as setas do controle remoto para navegar, OK para selecionar e Voltar para retornar.</p><p>O progresso é salvo neste dispositivo. Em Continue assistindo, retome um título de onde parou.</p><button className="zf-ref-option" data-tv-focus="help-back" data-tv-row="help" data-tv-left-target="nav-help" onClick={()=>selectSection("all")}>Voltar ao início</button></>}
      </section>:section!=="all"&&section!=="saved"&&section!=="recent"?<TvLibrary key={section} type={section} onOpen={openItem}/>:<>
      {section==="all"&&<div className="zf-home-feature-stack is-tv">
       <section className="zf-immersive-hero" aria-label="Destaques de filmes e séries">
        {spotlight?.backdropUrl&&!failedBackdrops.includes(spotlight.backdropUrl)
          ? <img key={spotlight.id+":"+spotlight.backdropUrl} className="zf-hero-backdrop" src={tvArtworkUrl(spotlight.backdropUrl,"hero")} srcSet={tvArtworkSet(spotlight.backdropUrl,"hero")} sizes="100vw" width={1280} height={720}
              alt="" decoding="async" fetchPriority={!focusedHero&&heroIndex===0?"high":"auto"}
              onError={()=>setFailedBackdrops(current=>current.includes(spotlight.backdropUrl||"")?current:[...current,spotlight.backdropUrl||""])}/>
          : spotlight?.posterUrl
            ? <div className="zf-tv-poster-artwork zf-studio-fallback" aria-hidden="true">
                <img src={tvArtworkUrl(spotlight.posterUrl,"poster")} srcSet={tvArtworkSet(spotlight.posterUrl,"poster")} sizes="(max-width:650px) 30vw, 24vw" className="zf-tv-poster-artwork-cover" alt="" decoding="async"/>
              </div>
            : <div className="zf-hero-fallback" aria-hidden="true"/>}
        <div className="zf-hero-shade" aria-hidden="true"/>
        <div className="zf-hero-copy">
          {spotlight&&<div className="zf-cinema-meta"><span className="zf-cinema-category">{mediaLabel[spotlight.type]}</span>{spotlight.year&&<span>{spotlight.year}</span>}{spotlight.genres?.slice(0,3).map(genre=><span key={genre}>{genre}</span>)}</div>}
          <h1>{spotlight?.title||"Seu próximo filme começa aqui"}</h1>
          {spotlight&&<TvRating item={spotlight} rating={spotlight.rating} imdbRating={spotlight.imdbRating} expanded/>}
          <p>{spotlight?.overview||"Descubra filmes, séries e animes selecionados para você. Navegue com o controle remoto."}</p>
          <div className="zf-hero-actions" data-tv-row="hero">
            <button type="button" data-tv-focus="hero-play" data-tv-up-target="nav-all" className="zf-hero-play"
              onClick={()=>heroProgress?openProgress(heroProgress):playHero()} disabled={!spotlight}><Play size={19} fill="currentColor"/> {heroProgress?"Continuar":"Assistir"}</button>
            <button type="button" data-tv-focus="hero-save" className="zf-hero-save" onClick={addSaved} disabled={!spotlight} aria-label={spotlight&&saved.includes(spotlight.id)?"Remover da minha lista":"Adicionar à minha lista"}>{spotlight&&saved.includes(spotlight.id)?<Check size={22}/>:<Plus size={22}/>}</button>
            <button type="button" data-tv-focus="hero-details" className="zf-hero-details-button" onClick={()=>spotlight&&openItem(spotlight)} disabled={!spotlight} aria-label="Detalhes"><Info size={21}/><span>Detalhes</span></button>
          </div>
        </div>
        <button type="button" className="zf-tv-rotation" data-tv-focus="banner-rotation" data-tv-row="banner-controls" onClick={toggleRotate} aria-label={rotate?"Pausar destaques":"Retomar destaques"}><span aria-hidden="true">{rotate?"Ⅱ":"▶"}</span></button>
        {heroes.length>1&&<div className="zf-tv-banner-switch" data-tv-row="banner-controls" aria-label="Escolher destaque">
          {heroes.map((item,index)=><button key={item.id} type="button" data-tv-focus={"banner-"+index} aria-label={"Destaque "+(index+1)+": "+item.title} aria-pressed={spotlight?.id===item.id&&spotlight?.type===item.type} className={spotlight?.id===item.id&&spotlight?.type===item.type?"is-current":""} onClick={()=>{setRotate(false);setFocusedHero(null);setHeroIndex(index);}}><span/></button>)}
        </div>}
      </section>
      {featured.length>0&&<div className="zf-tv-featured-rail">{renderShelf({id:"featured",title:"Em destaque",type:"f",items:featured},true)}</div>}
      </div>}
      {loading?<p className="zf-tenfoot-notice" role="status">Carregando sua experiência de TV…</p>:
        error?<p className="zf-tenfoot-notice" role="alert">Não foi possível carregar o catálogo. <button type="button" data-tv-focus="retry" data-tv-row="notice" onClick={()=>location.reload()}>Tentar novamente</button></p>:
        <div className={"zf-immersive-shelves"+(section!=="all"?" zf-tv-standalone-shelves":"")}>
          {((section==="all"&&watching.length>0)||section==="recent")&&<section className="zf-tenfoot-shelf" aria-label={section==="recent"?"Histórico":"Continue assistindo"}><div className="zf-shelf-heading"><h2>{section==="recent"?"Histórico":"Continue assistindo"}</h2></div><div className="zf-shelf-track" data-tv-row="history">{(section==="recent"?recent:watching).map((p,index)=>{const item=itemsByKey.get(p.type+":"+(p.contentId||p.id));const artwork=item?.backdropUrl||p.posterUrl||item?.posterUrl;return <button type="button" className="zf-poster-tile zf-history-tile" key={p.id} data-tv-focus={"history-"+p.id} data-tv-left-target={index===0?"nav-"+(section==="recent"?"recent":"all"):undefined} aria-label={(item?.title||p.title)+" — "+(p.type!=="f"?"temporada "+p.season+", episódio "+p.episode+", ":"")+tvTime(p.currentTime)} onClick={()=>openProgress(p)}><TvStudioHistoryArt progress={p} item={item} fallback={artwork||""}/><span className="zf-ref-art-title">{item?.title||p.title}</span><small className="zf-ref-history-detail">{p.type!=="f"?"T"+p.season+" · E"+p.episode+" · ":""}{tvPercent(p)>=92?"Concluído":tvTime(p.currentTime)}</small></button>;})}</div>{!(section==="recent"?recent:watching).length&&<p className="zf-tv-history-empty">Seus títulos aparecem aqui quando você começa a assistir.</p>}</section>}
          {section==="all"&&recent.length>0&&<section className="zf-tenfoot-shelf" aria-label="Vistos recentemente"><div className="zf-shelf-heading"><h2>Vistos recentemente</h2></div><div className="zf-shelf-track" data-tv-row="recent-history">{recent.map(p=><button type="button" className="zf-poster-tile zf-history-tile" key={p.id} data-tv-focus={"recent-"+p.id} onClick={()=>openItem({id:p.contentId||p.id,type:p.type})}><TvStudioHistoryArt progress={p} fallback={p.posterUrl||""}/><span className="zf-ref-art-title">{p.title}</span><small>{tvTime(p.currentTime)}</small></button>)}</div></section>}
          {shelves.filter(s=>section!=="all"||s.id!=="featured").map(shelf=>renderShelf(shelf))}
          {!shelves.length&&section!=="recent"&&<p className="zf-tenfoot-notice">Nenhum título encontrado nesta categoria.</p>}
          {section==="all"&&<HomeFootball television onWatch={id=>void navigate({to:"/tv-live",search:{channel:id,from:"home"}})} onAgenda={()=>selectSection("sports")}/>} 
        </div>}
       </>}
    </>:<section className="zf-tenfoot-search" aria-label="Busca para TV">
      <header className="zf-search-heading"><div><span>BUSCA RÁPIDA</span><h1>O que vamos assistir?</h1></div>
        <button type="button" data-tv-focus="search-close" data-tv-row="search-top"
          onClick={closeSearch}><X size={23}/> Fechar</button>
      </header>
      <div className="zf-search-input-row" data-tv-row="search-input">
        <Search size={24}/>
        <input type="search" ref={searchInput} data-tv-focus="search-input" value={query}
           onChange={event=>setQuery(event.target.value)} onKeyDown={searchKeys}
           placeholder="Digite um filme, uma série ou um anime" aria-label="Pesquisar títulos" autoComplete="off" spellCheck={false}/>
      </div>
      <p className="zf-search-remote-hint">↓ Escolher sugestão · OK Abrir · Voltar Fechar</p>
      {query.trim()&&<>
        <h2 className="zf-search-subtitle">{status==="loading"?"Buscando títulos…":"Sugestões para você"}</h2>
        <div className="zf-search-results">
          {suggestions.map((item,index)=><div className="zf-search-result-row" data-tv-row={"search-"+Math.floor(index/searchColumns)} key={item.type+item.id}>
            <button className="zf-search-tile" data-tv-focus={"suggestion-"+item.type+"-"+item.id} type="button"
              onClick={()=>openItem(item)}>
              {item.posterUrl?<span className="zf-studio-search-art"><img src={tvArtworkUrl(item.posterUrl,"poster")} srcSet={tvArtworkSet(item.posterUrl,"poster")} sizes="(max-width:650px) 45vw, 23vw" alt="" loading="lazy" decoding="async"/><TvRating item={item}/></span>:<span>{item.title.slice(0,2)}</span>}
              <strong>{item.title}</strong><small>{mediaLabel[item.type]}</small>
              <ChevronRight size={15}/></button>
          </div>)}
          {status==="ready"&&!suggestions.length&&<p>Nenhum resultado. Experimente outra palavra.</p>}
          {status==="error"&&<p>A busca não respondeu. Tente novamente.</p>}
        </div>
      </>}
    </section>}
  </main>;
}

const TvShelf=memo(function TvShelf({id,title,items,initial,onPreview,onOpen}:{id:string;title:string;items:TvItem[];initial:boolean;onPreview:(item:TvItem)=>void;onOpen:(item:TvItem)=>void}){
 return <section className="zf-tenfoot-shelf" aria-label={title}>
    <div className="zf-shelf-heading"><h2>{title}</h2></div>
    <div className="zf-shelf-track" data-tv-row={"shelf-"+id}>
      {items.map((item,position)=><button type="button" className="zf-poster-tile"
        key={item.type+":"+item.id} data-tv-focus={"poster-"+id+"-"+item.id}
        data-tv-up-target={initial?"hero-play":undefined}
        aria-label={"Abrir "+item.title} onFocus={()=>onPreview(item)} onClick={()=>onOpen(item)}>
        <span className="zf-ref-card-art zf-home-poster-art">{item.posterUrl||item.backdropUrl?<TvReferenceArtwork landscape={!item.posterUrl&&Boolean(item.backdropUrl)} primary={item.posterUrl||item.backdropUrl||""} fallback={item.backdropUrl||""} title={item.title} eager={initial&&position<6}/>:<span className="zf-poster-blank">{item.title.slice(0,2)}</span>}<TvRating item={item} rating={item.rating} imdbRating={item.imdbRating}/></span>
        <span className="zf-ref-art-title">{item.title}</span><small className="zf-tv-card-subtitle">{item.year||mediaLabel[item.type]}</small>
      </button>)}
    </div>
  </section>;
});

function TvReferenceArtwork({primary,fallback,title,landscape,eager=false}:{primary:string;fallback:string;title:string;landscape:boolean;eager?:boolean}){
  const [failed,setFailed]=useState<string[]>([]);
  const image=[primary,fallback].find(url=>url&&!failed.includes(url));
  const kind=landscape&&image===primary?"landscape":"poster";
  return image?<img className={kind==="poster"?"zf-tv-art-portrait":undefined} src={tvArtworkUrl(image,kind)} srcSet={tvArtworkSet(image,kind)} sizes={kind==="poster"?"(max-width:650px) 42vw, 15vw":"(max-width:650px) 46vw, 22vw"} alt="" width={kind==="poster"?500:780} height={kind==="poster"?750:439} loading={eager?"eager":"lazy"} decoding="async" onError={()=>setFailed(old=>old.includes(image)?old:[...old,image])}/>:<span className="zf-poster-blank" aria-hidden="true">{title.slice(0,2)}</span>;
}


function TvStudioHistoryArt({progress,item,fallback}:{progress:WatchProgress;item?:TvItem;fallback:string}){
 const key={id:progress.contentId||progress.id,type:progress.type};
 const {ref,meta}=useTvVisibleMetadata(key);
 const art=meta?.backdropUrl||item?.backdropUrl||fallback;
 const landscape=Boolean(meta?.backdropUrl||item?.backdropUrl);
 const percent=tvPercent(progress);
 return <span ref={ref} className="zf-tv-history-art zf-studio-history-art">
   {art?<TvReferenceArtwork primary={art} fallback={progress.posterUrl||fallback} title={item?.title||progress.title} landscape={landscape}/>:<span className="zf-poster-blank">{progress.title.slice(0,2)}</span>}
   <TvRating item={key} rating={item?.rating}/><span className="zf-studio-history-caption"><strong>{percent>=92?"Concluído":Math.round(percent)+"%"}</strong></span>
   <span className="zf-tv-progress"><i style={{width:percent+"%"}}/></span>
 </span>
}

