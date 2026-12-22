import {tvArtworkUrl,tvArtworkSet} from "@/lib/tv-artwork";
import tvPremiumCss from "../styles/tv-cinema-premium.css?url";
import tvCinemaDesignCss from "../styles/tv-cinema-design.css?url";
import tvCinemaCss from "../styles/tv-cinema.css?url";
import tvReferenceCss from "../styles/tv-reference.css?url";
import tvArenaCss from "../styles/tv-arena.css?url";
import { HomeFootball } from "@/components/sports/HomeFootball";
import { TvSportsArena } from "@/components/tv/TvSportsArena";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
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
interface TvItem { id:string; type:MediaType; title:string; posterUrl:string; backdropUrl?:string; overview?:string; year?:number|null; rating?:number|null }
interface TvRow { id:string; title:string; type:MediaType; items:TvItem[] }
interface TvPayload { rows:TvRow[]; heroes?:TvItem[]; hero?:TvItem|null }
type Section = "all" | MediaType | "saved" | "recent" | "settings" | "help" | "sports";
const navOptions:ReadonlyArray<{key:Section;title:string}> = [
  {key:"all",title:"Início"},{key:"f",title:"Filmes"},{key:"s",title:"Séries"},{key:"a",title:"Animes"},{key:"saved",title:"Minha lista"},{key:"recent",title:"Histórico"}
];
const mediaLabel:Record<MediaType,string> = {f:"FILME",s:"SÉRIE",a:"ANIME"};

export const Route=createFileRoute("/tv-home")({
  component:TvHome,
  validateSearch:(search:Record<string,unknown>):{section?:"sports"}=>search["section"]==="sports"?{section:"sports"}:{},
  head:()=>({links:[{rel:"stylesheet",href:tvCinemaCss},{rel:"stylesheet",href:tvReferenceCss},{rel:"stylesheet",href:tvArenaCss},{rel:"stylesheet",href:tvCinemaDesignCss},{rel:"stylesheet",href:tvPremiumCss}],meta:[{title:"ZANG FLIX TV — Descubra seu próximo filme"}]})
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
  const [rows,setRows]=useState<TvRow[]>([]);
  const [hero,setHero]=useState<TvItem|null>(null);
  const [heroes,setHeroes]=useState<TvItem[]>([]);
  const [heroIndex,setHeroIndex]=useState(0);
  const [failedBackdrops,setFailedBackdrops]=useState<string[]>([]);
  const [loading,setLoading]=useState(true);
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
  useEffect(()=>{try{setRotate(localStorage.getItem("zf-tv-rotate")!=="off")}catch{}},[]);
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
    const controller=new AbortController();
    fetch("/api/catalogo?tv=1",{signal:controller.signal})
      .then(async r=>{if(!r.ok)throw Error("Erro "+r.status);return r.json() as Promise<TvPayload>})
      .then(data=>{
        if(controller.signal.aborted)return;
        const valid=Array.isArray(data.rows)?data.rows.filter(r=>Array.isArray(r.items)):[];
        setRows(valid);
        setHero(data.hero||valid.flatMap(r=>r.items)[0]||null);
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
    if(loading||heroes.length>=8||requestedExtraArtwork.current)return;
    requestedExtraArtwork.current=true;
    const controller=new AbortController();
    const timer=window.setTimeout(()=>controller.abort(),19000);
    const fetchHeroes=async(path:string)=>{
      const response=await fetch(path,{signal:controller.signal,cache:"no-store"});
      if(!response.ok)throw Error("HTTP "+response.status);
      const data:unknown=await response.json();
      return tvHeroesFromResponse(data);
    };
    void (async()=>{
      let selection:TvItem[]=[];
      try{selection=await fetchHeroes("/api/tv/featured")}
      catch{
        // Older deployed backends supplied this endpoint long before /api/tv/featured.
        try{selection=await fetchHeroes("/api/destaques")}catch{}
      }
      if(controller.signal.aborted)return;
      setHeroes(current=>{
        const unique=new Map(current.map(item=>[item.id,item] as const));
        for(const item of selection)if(!unique.has(item.id))unique.set(item.id,item);
        return [...unique.values()].slice(0,8);
      });
    })().finally(()=>window.clearTimeout(timer));
    return()=>{controller.abort();window.clearTimeout(timer)};
  },[loading,heroes.length]);

  useEffect(()=>{
    if(!searchOpen)return;
    const frame=requestAnimationFrame(()=>searchInput.current?.focus({preventScroll:true}));
    return()=>cancelAnimationFrame(frame);
  },[searchOpen]);

  const allItems=useMemo(()=>rows.flatMap(r=>r.items),[rows]);
  const uniqueSaved=useMemo(()=>{const ids=new Set(saved);const seen=new Set<string>();return allItems.filter(item=>{if(!ids.has(item.id)||seen.has(item.id))return false;seen.add(item.id);return true;}).slice(0,20);},[allItems,saved]);
  const watching=useMemo(()=>tvHistory(progress),[progress]);
  const recent=useMemo(()=>tvHistory(progress,false),[progress]);
  const shelves=useMemo(()=>{
    const base=section==="all"?rows:section==="saved"||section==="recent"?[]:rows.filter(row=>row.type===section);
    const leading:TvRow[]=[];
    if((section==="saved"||section==="all")&&uniqueSaved.length)leading.push({id:"saved",title:"Minha lista",type:"f",items:uniqueSaved});
    return [...leading,...base];
  },[rows,section,uniqueSaved]);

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
      if(document.visibilityState!=="visible" || document.activeElement?.closest("[data-tv-focus]") && !document.activeElement?.closest(".zf-tv-sidemenu"))return;
      setHeroIndex(n=>(n+1)%heroes.length);
    },8500);
    return()=>window.clearInterval(timer);
  },[heroes,searchOpen,section,rotate,exitOpen]);
  useEffect(()=>{
    if(heroes.length<2 || typeof Image==="undefined"||!rotate||searchOpen||exitOpen||section!=="all"||document.visibilityState!=="visible")return;
    const next=heroes[(heroIndex+1)%heroes.length];
    if(!next?.backdropUrl)return;
    const image=new Image();
    image.decoding="async";
    image.src=tvArtworkUrl(next.backdropUrl,"hero"); // one next banner, not a whole-image preload batch
  },[heroes,heroIndex,rotate,section,searchOpen,exitOpen]);
  const searchKeys=(event:KeyboardEvent<HTMLInputElement>)=>{
    const key=remoteKey(event.nativeEvent);
    if(key==="Enter"||key==="Select"){
      event.preventDefault();
      if(suggestions[0])openItem(suggestions[0]);
      
    }
  };
  const spotlight=heroes[heroIndex]??hero??shelves[0]?.items[0]??null;

  return <main className={"zf-tenfoot zf-tenfoot-home zf-tv-reference"+(searchOpen?" zf-ref-search-open":"")} ref={root} data-tv-exclusive="true" data-tv-design="cinema" data-tv-ui={TV_UI_REVISION} data-tv-build={TV_APP_BUILD}>
    {exitOpen&&<div className="zf-tv-exit-scrim"><section role="dialog" aria-modal="true" aria-labelledby="zf-exit-title" data-tv-modal="true" className="zf-tv-exit-dialog"><img src="/brand/zang-mark.webp?v=2" alt="" width={48} height={48}/><h2 id="zf-exit-title">Sair do Zangflix?</h2><p>Você poderá continuar assistindo de onde parou.</p><div data-tv-row="exit-actions"><button type="button" data-tv-focus="exit-cancel" data-tv-start onClick={closeExit}>Continuar assistindo</button><button type="button" data-tv-focus="exit-confirm" onClick={confirmExit}>Sair do aplicativo</button></div></section></div>}
    {!searchOpen ? <>
      <aside className="zf-tv-sidemenu" aria-label="Navegação do Zang Flix TV">
        <div className="zf-tv-glass-header"><button className="zf-tv-sidemenu-mark" type="button" data-tv-focus="brand-home" data-tv-down-target="nav-all" onClick={()=>selectSection("all")} aria-label="Zang Flix — início"><img src="/brand/zang-word.webp?v=3" alt="Zang Flix" width={256} height={82}/></button><time>{clock}</time></div>
        <nav aria-label="Menu principal">
          <span className="zf-tv-menu-label">Menu</span>
          {navOptions.slice(0,4).map((option,index)=><div data-tv-row={"menu-"+index} key={option.key}>
            <button type="button" data-tv-focus={"nav-"+option.key} data-tv-start={option.key==="all"?"":undefined}
              data-tv-right-target={section==="all"?"hero-play":section==="saved"?(uniqueSaved[0]?"poster-saved-"+uniqueSaved[0].id:undefined):section==="recent"?(recent[0]?"history-"+recent[0].id:undefined):section==="settings"?"settings-rotation":section==="help"?"help-back":section==="sports"?"sports-filter-all":"library-genre-0"}
              aria-pressed={section===option.key} className={section===option.key?"is-selected":""} onClick={()=>selectSection(option.key)}>
              {option.key==="all"?<House size={22}/>:option.key==="f"?<Film size={22}/>:option.key==="s"?<Clapperboard size={22}/>:<TvAnimeFrameIcon size={22}/>}
              <span>{option.title}</span>
            </button>
          </div>)}
          <div data-tv-row="menu-live"><button type="button" data-tv-focus="nav-live" onClick={()=>void navigate({to:"/tv-live"})}><Tv2 size={22}/><span>TV ao vivo</span></button></div>
          <div data-tv-row="menu-sports"><button type="button" data-tv-focus="nav-sports" data-tv-right-target="sports-filter-all" aria-pressed={section==="sports"} className={section==="sports"?"is-selected":""} onClick={()=>selectSection("sports")}><Trophy size={22}/><span>Jogos de hoje</span></button></div>
          <div className="zf-ref-menu-divider" aria-hidden="true"/>
          <span className="zf-tv-menu-label">Biblioteca</span>
          {navOptions.slice(4).map(option=><div data-tv-row={"menu-"+option.key} key={option.key}><button type="button" data-tv-focus={"nav-"+option.key} aria-pressed={section===option.key} className={section===option.key?"is-selected":""} data-tv-right-target={section==="saved"&&uniqueSaved[0]?"poster-saved-"+uniqueSaved[0].id:section==="recent"&&recent[0]?"history-"+recent[0].id:section==="all"?"hero-play":undefined} onClick={()=>selectSection(option.key)}>{option.key==="saved"?<ListVideo size={22}/>:<Clock size={22}/>}<span>{option.title}</span></button></div>)}
          <div className="zf-ref-menu-divider" aria-hidden="true"/>
          <div data-tv-row="menu-settings"><button type="button" data-tv-focus="nav-settings" aria-pressed={section==="settings"} className={section==="settings"?"is-selected":""} data-tv-right-target="settings-rotation" onClick={()=>selectSection("settings")}><Settings size={22}/><span>Configurações</span></button></div>
          <div data-tv-row="menu-help"><button type="button" data-tv-focus="nav-help" aria-pressed={section==="help"} className={section==="help"?"is-selected":""} data-tv-right-target="help-back" onClick={()=>selectSection("help")}><CircleHelp size={22}/><span>Ajuda</span></button></div>
        </nav>
        <div className="zf-ref-menu-bottom" data-tv-row="menu-bottom"><button type="button" data-tv-focus="open-search" onClick={showSearch}><Search size={20}/><span>Buscar</span></button></div>
      </aside>
      {section==="sports"?<TvSportsArena onWatch={id=>void navigate({to:"/tv-live",search:{channel:id,from:"sports"}})}/>:section==="settings"||section==="help"?<section className="zf-ref-utility" aria-label={section==="settings"?"Configurações":"Ajuda"}>
        <h1>{section==="settings"?"Configurações":"Ajuda"}</h1>
        {section==="settings"?<><p>Personalize a experiência na televisão.</p><button className="zf-ref-option" data-tv-row="settings" data-tv-focus="settings-rotation" data-tv-left-target="nav-settings" aria-pressed={rotate} onClick={toggleRotate}>Rotação automática do banner <strong>{rotate?"Ativada":"Desativada"}</strong></button><p>{nativeVersion?`Versão do aplicativo: ${nativeVersion} · `:""}Atualizações automáticas</p></>:<><p>Use as setas do controle remoto para navegar, OK para selecionar e Voltar para retornar.</p><p>O progresso é salvo neste dispositivo. Em Continue assistindo, retome um título de onde parou.</p><button className="zf-ref-option" data-tv-focus="help-back" data-tv-row="help" data-tv-left-target="nav-help" onClick={()=>selectSection("all")}>Voltar ao início</button></>}
      </section>:section!=="all"&&section!=="saved"&&section!=="recent"?<TvLibrary key={section} type={section} onOpen={openItem}/>:<>
      {section==="all"&&<div className="zf-home-feature-stack is-tv">
       <section className="zf-immersive-hero" aria-label="Destaques de filmes">
        {spotlight?.backdropUrl&&!failedBackdrops.includes(spotlight.id)
          ? <img key={spotlight.id} className="zf-hero-backdrop" src={tvArtworkUrl(spotlight.backdropUrl,"hero")} srcSet={tvArtworkSet(spotlight.backdropUrl,"hero")} sizes="(max-width:650px) 100vw, 84vw"
              alt="" decoding="async" fetchPriority={heroIndex===0?"high":"auto"}
              onError={()=>setFailedBackdrops(current=>current.includes(spotlight.id)?current:[...current,spotlight.id])}/>
          : spotlight?.posterUrl
            ? <div className="zf-tv-poster-artwork" aria-hidden="true">
                
                <img src={tvArtworkUrl(spotlight.posterUrl,"poster")} srcSet={tvArtworkSet(spotlight.posterUrl,"poster")} sizes="(max-width:650px) 30vw, 24vw" className="zf-tv-poster-artwork-cover" alt="" decoding="async"/>
              </div>
            : <div className="zf-hero-fallback" aria-hidden="true"/>}
        <div className="zf-hero-shade" aria-hidden="true"/>
        <header className="zf-tv-headline" data-tv-row="home-top">
          <button type="button" className="zf-ref-top-icon" data-tv-focus="top-back" data-tv-left-target="nav-all" aria-label="Voltar" onClick={onBack}><ChevronLeft size={26}/></button>
          <button type="button" className="zf-tv-top-search" data-tv-focus="top-search" data-tv-down-target="hero-play" onClick={showSearch}><Search size={20}/> <span>Buscar</span></button>
          <nav className="zf-ref-top-nav" aria-label="Acesso rápido"><button type="button" data-tv-focus="top-films" onClick={()=>selectSection("f")}>Filmes</button><button type="button" data-tv-focus="top-live" onClick={()=>void navigate({to:"/tv-live"})}>TV ao vivo</button><button type="button" data-tv-focus="top-series" onClick={()=>selectSection("s")}>Séries</button></nav>
          <button type="button" className="zf-ref-top-icon zf-ref-status" data-tv-focus="top-status" onClick={()=>selectSection("settings")} aria-label="Status e configurações"><Bell size={20}/></button>
          <button type="button" className="zf-ref-profile" data-tv-focus="top-list" onClick={()=>selectSection("saved")} aria-label="Minha lista"><img src="/brand/zang-mark.webp?v=2" alt="" width={32} height={32}/></button>
        </header>
        <div className="zf-hero-copy">
          {spotlight&&<div className="zf-cinema-meta"><span className="zf-cinema-category">{mediaLabel[spotlight.type]}</span>{spotlight.year&&<span>{spotlight.year}</span>}{typeof spotlight.rating==="number"&&spotlight.rating>0&&<span className="zf-cinema-rating">★ {spotlight.rating.toFixed(1)}</span>}</div>}
          <h1>{spotlight?.title||"Seu próximo filme começa aqui"}</h1>
          <p>{spotlight?.overview||"Descubra filmes, séries e animes selecionados para você. Navegue com o controle remoto."}</p>
          <div className="zf-hero-actions" data-tv-row="hero">
            <button type="button" data-tv-focus="hero-play" data-tv-left-target="nav-all" data-tv-up-target="top-search" className="zf-hero-play"
              onClick={playHero} disabled={!spotlight}><Play size={19} fill="currentColor"/> Assistir agora</button>
            <button type="button" data-tv-focus="hero-save" className="zf-hero-save" onClick={addSaved} disabled={!spotlight} aria-label={spotlight&&saved.includes(spotlight.id)?"Remover da minha lista":"Adicionar à minha lista"}>{spotlight&&saved.includes(spotlight.id)?<Check size={22}/>:<Plus size={22}/>}</button>
            <button type="button" data-tv-focus="hero-details" className="zf-hero-details-button" onClick={()=>spotlight&&openItem(spotlight)} disabled={!spotlight} aria-label="Detalhes"><Info size={24}/></button>
          </div>
        </div>
        {heroes.length>1&&<div className="zf-tv-banner-switch" data-tv-row="banner-controls" aria-label="Escolher destaque">
          {heroes.map((item,index)=><button key={item.id} type="button" data-tv-focus={"banner-"+index} aria-label={"Destaque "+(index+1)+": "+item.title} aria-pressed={heroIndex===index} className={heroIndex===index?"is-current":""} onClick={()=>setHeroIndex(index)}><span/></button>)}
        </div>}
      </section>
      </div>}
      {loading?<p className="zf-tenfoot-notice" role="status">Carregando sua experiência de TV…</p>:
        error?<p className="zf-tenfoot-notice" role="alert">Não foi possível carregar o catálogo. <button type="button" data-tv-focus="retry" data-tv-row="notice" onClick={()=>location.reload()}>Tentar novamente</button></p>:
        <div className={"zf-immersive-shelves"+(section!=="all"?" zf-tv-standalone-shelves":"")}>
          {((section==="all"&&watching.length>0)||section==="recent")&&<section className="zf-tenfoot-shelf" aria-label={section==="recent"?"Histórico":"Continue assistindo"}><div className="zf-shelf-heading"><h2>{section==="recent"?"Histórico":"Continue assistindo"}</h2></div><div className="zf-shelf-track" data-tv-row="history">{(section==="recent"?recent:watching).map((p,index)=>{const item=allItems.find(i=>i.id===(p.contentId||p.id)&&i.type===p.type);const artwork=item?.backdropUrl||p.posterUrl||item?.posterUrl;return <button type="button" className="zf-poster-tile zf-history-tile" key={p.id} data-tv-focus={"history-"+p.id} data-tv-left-target={index===0?"nav-"+(section==="recent"?"recent":"all"):undefined} aria-label={(item?.title||p.title)+" — "+(p.type!=="f"?"temporada "+p.season+", episódio "+p.episode+", ":"")+tvTime(p.currentTime)} onClick={()=>openProgress(p)}><span className="zf-tv-history-art">{artwork?<TvReferenceArtwork landscape={Boolean(item?.backdropUrl)} primary={artwork} fallback={p.posterUrl||item?.posterUrl||""} title={item?.title||p.title}/>:<span className="zf-poster-blank">{p.title.slice(0,2)}</span>}<span className="zf-tv-progress"><i style={{width:tvPercent(p)+"%"}}/></span></span><span className="zf-ref-art-title">{item?.title||p.title}</span><small className="zf-ref-history-detail">{p.type!=="f"?"T"+p.season+" · E"+p.episode+" · ":""}{tvPercent(p)>=92?"Concluído":tvTime(p.currentTime)}</small></button>;})}</div>{!(section==="recent"?recent:watching).length&&<p className="zf-tv-history-empty">Seus títulos aparecem aqui quando você começa a assistir.</p>}</section>}
          {shelves.map(shelf=><section className="zf-tenfoot-shelf" key={shelf.id} aria-label={shelf.title}>
            <div className="zf-shelf-heading"><h2>{shelf.title}</h2></div>
            <div className="zf-shelf-track" data-tv-row={"shelf-"+shelf.id}>
              {shelf.items.map((item,position)=><button type="button" className="zf-poster-tile"
                 key={item.type+":"+item.id} data-tv-focus={"poster-"+shelf.id+"-"+item.id}
                 data-tv-left-target={position===0?"nav-"+section:undefined}
                 aria-label={"Abrir "+item.title} onClick={()=>openItem(item)}>
                 <span className="zf-ref-card-art zf-home-poster-art">{item.backdropUrl||item.posterUrl?<TvReferenceArtwork landscape={!item.posterUrl&&Boolean(item.backdropUrl)} primary={item.posterUrl||item.backdropUrl||""} fallback={item.backdropUrl||""} title={item.title}/>:<span className="zf-poster-blank">{item.title.slice(0,2)}</span>}</span><span className="zf-ref-art-title">{item.title}</span><small className="zf-tv-card-subtitle">{item.year||mediaLabel[item.type]}</small>
              </button>)}
            </div>
          </section>)}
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
              {item.posterUrl?<img src={tvArtworkUrl(item.posterUrl,"poster")} srcSet={tvArtworkSet(item.posterUrl,"poster")} sizes="(max-width:650px) 45vw, 23vw" alt="" loading="lazy" decoding="async"/>:<span>{item.title.slice(0,2)}</span>}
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

function TvReferenceArtwork({primary,fallback,title,landscape}:{primary:string;fallback:string;title:string;landscape:boolean}){
  const [failed,setFailed]=useState<string[]>([]);
  const image=[primary,fallback].find(url=>url&&!failed.includes(url));
  const kind=landscape&&image===primary?"landscape":"poster";
  return image?<img className={kind==="poster"?"zf-tv-art-portrait":undefined} src={tvArtworkUrl(image,kind)} srcSet={tvArtworkSet(image,kind)} sizes={kind==="poster"?"(max-width:650px) 42vw, 15vw":"(max-width:650px) 46vw, 22vw"} alt="" width={kind==="poster"?500:780} height={kind==="poster"?750:439} loading="lazy" decoding="async" onError={()=>setFailed(old=>old.includes(image)?old:[...old,image])}/>:<span className="zf-poster-blank" aria-hidden="true">{title.slice(0,2)}</span>;
}

