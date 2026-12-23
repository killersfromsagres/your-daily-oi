import tvPerformanceCss from "../styles/tv-performance.css?url";
import tvStudioCinemaCss from "../styles/tv-studio-cinema.css?url";
import {TvRating} from "@/components/tv/TvRating";
import {TvCastRail} from "@/components/tv/TvCastRail";
import tvPanoramaCss from "../styles/tv-panorama.css?url";
import {tvArtworkUrl,tvArtworkSet} from "@/lib/tv-artwork";
import tvPremiumCss from "../styles/tv-cinema-premium.css?url";
import tvCinemaDesignCss from "../styles/tv-cinema-design.css?url";
import tvCinemaCss from "../styles/tv-cinema.css?url";
import tvReferenceCss from "../styles/tv-reference.css?url";
import {TV_APP_BUILD,TV_UI_REVISION} from "@/lib/tv-build";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, Check, Heart, Play, Tv2 } from "lucide-react";
import { useTvFocus } from "@/lib/tv-focus";
import { tvEpisodeRecords, tvNextEpisode, tvRememberSession, tvTime } from "@/lib/tv-watch-history";
import { EPISODE_PROGRESS_CHANGED, getEpisodePercentage, getEpisodeStatus, type EpisodeRecord } from "@/lib/episode-progress";
import { useTvGridColumns } from "@/lib/tv-grid";
import { getProgressById, getSavedList, toggleSaved } from "@/lib/storage";
import type { CatalogItem, EpisodeItem } from "@/lib/types";
import { VerifiedQualityBadge } from "@/components/catalog/VerifiedQualityBadge";

type MediaType = "f" | "s" | "a";
export const Route=createFileRoute("/tv-title")({
  validateSearch:(search:Record<string,unknown>)=>({
    id:typeof search["id"]==="string"?search["id"]:"",
    type:search["type"]==="s"||search["type"]==="a"?"s"===search["type"]?"s" as const:"a" as const:"f" as const,
  }),
  component:TvTitle,
  head:()=>({links:[{rel:"stylesheet",href:tvCinemaCss},{rel:"stylesheet",href:tvReferenceCss},{rel:"stylesheet",href:tvCinemaDesignCss},{rel:"stylesheet",href:tvPremiumCss},{rel:"stylesheet",href:tvPanoramaCss},{rel:"stylesheet",href:tvStudioCinemaCss},{rel:"stylesheet",href:tvPerformanceCss}],meta:[{title:"ZangFlix TV — Detalhes"},{name:"description",content:"Sinopse, elenco e episódios no ZangFlix."},{property:"og:title",content:"ZangFlix TV — Detalhes"},{property:"og:description",content:"Explore o título e continue assistindo."},{property:"og:type",content:"website"},{name:"twitter:card",content:"summary_large_image"}]})
});
function TvTitle(){
  const {id,type}=Route.useSearch();
  const navigate=useNavigate();
  const root=useRef<HTMLElement>(null);
  const [item,setItem]=useState<CatalogItem|null>(null);
  const [loading,setLoading]=useState(true);
  const [error,setError]=useState("");
  const [saved,setSaved]=useState(false);
  const [selectedSeason,setSelectedSeason]=useState(1);
  const [retry,setRetry]=useState(0);
  const [metaLoading,setMetaLoading]=useState(false);
  const [revision,setRevision]=useState(0);
  const [meta,setMeta]=useState<Array<{numero:number;nome?:string;still?:string|null;sinopse?:string}>>([]);
  const [failed,setFailed]=useState<string[]>([]);
  const columns=useTvGridColumns("episodes");
  useEffect(()=>{tvRememberSession();const refresh=()=>setRevision(n=>n+1);window.addEventListener("focus",refresh);window.addEventListener("storage",refresh);window.addEventListener(EPISODE_PROGRESS_CHANGED,refresh);return()=>{window.removeEventListener("focus",refresh);window.removeEventListener("storage",refresh);window.removeEventListener(EPISODE_PROGRESS_CHANGED,refresh);};},[]);
  const back=useCallback(()=>void navigate({to:"/tv-home"}),[navigate]);
  useTvFocus({route:"title-"+id,root,onBack:back});
  useEffect(()=>{
    if(!id){setError("Título não informado");setLoading(false);return;}
    const controller=new AbortController();setLoading(true);setError("");setItem(null);
    fetch("/api/item?id="+encodeURIComponent(id)+"&tipo="+(type==="f"?"filme":type==="a"?"anime":"series"),
      {signal:controller.signal,cache:"no-store"})
      .then(async r=>{if(!r.ok)throw Error("HTTP "+r.status);return r.json() as Promise<CatalogItem>})
      .then(data=>{
        if(controller.signal.aborted)return;
        setItem(data);setSaved(getSavedList().includes(data.id));
        const history=tvEpisodeRecords(data);const last=[...history.values()].filter(r=>!r.completed&&r.currentTime>=4).sort((a,b)=>b.updatedAt-a.updatedAt)[0];setSelectedSeason(last?.season??tvNextEpisode(data,history)?.seasonNumber??data.seasons?.[0]?.seasonNumber??1);
      })
      .catch(()=>{if(!controller.signal.aborted)setError("Não foi possível carregar o título. Tente novamente.")})
      .finally(()=>{if(!controller.signal.aborted)setLoading(false)});
    return()=>controller.abort();
  },[id,type,retry]);
  const seasons=useMemo(()=>{if(!item||item.type==="f")return [];const source=item.seasons||[];if(source.length)return source;return Array.from({length:Math.min(100,Math.max(0,Math.floor(item.tmdb?.seasonsCount||0)))},(_,i)=>({seasonNumber:i+1,episodes:[] as EpisodeItem[]}));},[item]);
  const catalogSeason=seasons.find(s=>s.seasonNumber===selectedSeason);
  const metaByNumber=useMemo(()=>new Map(meta.map(m=>[Number(m.numero),m])),[meta]);
  const episodes=useMemo(()=>{const map=new Map<number,EpisodeItem>();for(const ep of catalogSeason?.episodes||[])map.set(ep.episodeNumber,ep);for(const m of meta){const n=Number(m.numero);if(Number.isSafeInteger(n)&&n>0&&!map.has(n))map.set(n,{seasonNumber:selectedSeason,episodeNumber:n,title:m.nome||"Episódio "+n,streams:[]});}return [...map.values()].sort((a,b)=>a.episodeNumber-b.episodeNumber);},[catalogSeason,meta,selectedSeason]);
  const records=useMemo(()=>item?tvEpisodeRecords(item):new Map<string,EpisodeRecord>(),[item,revision]);
  const next=useMemo(()=>{if(!item)return undefined;const enriched={...item,seasons:seasons.map(s=>s.seasonNumber===selectedSeason?{...s,episodes}:s)};if(!enriched.seasons.some(s=>s.seasonNumber===selectedSeason)&&episodes.length)enriched.seasons.push({seasonNumber:selectedSeason,episodes});return tvNextEpisode(enriched,records);},[item,records,seasons,episodes,selectedSeason]);
  const fallbackRecord=[...records.values()].filter(r=>!r.completed&&r.currentTime>=4).sort((a,b)=>b.updatedAt-a.updatedAt)[0];
  const nextRecord=next?records.get(next.seasonNumber+":"+next.episodeNumber)||null:null;
  const movieRecord=item?.type==="f"?getProgressById(item.id):undefined;
  useEffect(()=>{
    setMeta([]);setFailed([]);setMetaLoading(false);if(!item||item.type==="f")return;
    setMetaLoading(true);
    const controller=new AbortController();let disposed=false;const timeout=window.setTimeout(()=>controller.abort(),10000);
    void fetch("/api/episodios?serie="+encodeURIComponent(String(item.tmdbId||item.id))+"&temporada="+selectedSeason,{signal:controller.signal})
      .then(r=>r.ok?r.json():[]).then(data=>{if(!controller.signal.aborted&&Array.isArray(data))setMeta(data);}).catch(()=>{}).finally(()=>{window.clearTimeout(timeout);if(!disposed)setMetaLoading(false);});
    return()=>{disposed=true;window.clearTimeout(timeout);controller.abort();};
  },[item?.id,item?.tmdbId,item?.type,selectedSeason]);
  const openEpisode=(ep:EpisodeItem)=>{if(!item)return;const params={id:item.id,temp:String(ep.seasonNumber),ep:String(ep.episodeNumber)};if(item.type==="a")void navigate({to:"/assistir/anime/$id/$temp/$ep",params});else void navigate({to:"/assistir/serie/$id/$temp/$ep",params});};
  const play=()=>{
    if(!item)return;
    if(item.type==="f")void navigate({to:"/assistir/filme/$id",params:{id:item.id}});
    else{
      if(fallbackRecord&&(!nextRecord||fallbackRecord.updatedAt>nextRecord.updatedAt))openEpisode({seasonNumber:fallbackRecord.season,episodeNumber:fallbackRecord.episode,streams:[]});else if(next)openEpisode(next);else openEpisode({seasonNumber:selectedSeason,episodeNumber:1,streams:[]});
    }
  };
  return <main className="zf-tenfoot zf-tenfoot-detail zf-tv-reference-inner zf-tv-panorama zf-tv-studio" data-tv-exclusive="true" data-tv-design="cinema" data-tv-ui={TV_UI_REVISION} data-tv-build={TV_APP_BUILD} ref={root}>
    <header className="zf-detail-head" data-tv-row="detail-nav">
      <button type="button" data-tv-focus="detail-back" onClick={back}><ArrowLeft size={23}/> Voltar</button>
      <div className="zf-tenfoot-logo"><img className="zf-brand-word" src="/brand/zang-word.webp?v=3" alt="Zang Flix" width={256} height={82}/></div>
      <button type="button" data-tv-focus="detail-live" onClick={()=>void navigate({to:"/tv-live"})}><Tv2 size={20}/> TV ao vivo</button>
    </header>
    {loading?<p className="zf-tenfoot-notice" role="status">Carregando detalhes…</p>:
      error||!item?<div className="zf-tenfoot-notice" role="alert">{error||"Título não encontrado"} <button type="button" data-tv-focus="detail-retry" data-tv-row="detail-retry" onClick={()=>setRetry(n=>n+1)}>Tentar novamente</button></div>:
      <>
        <section className={"zf-detail-hero"+(item.type==="f"?" is-film-detail":"")}>
          {item.tmdb?.backdropUrl&&!failed.includes("backdrop")?
            <img src={tvArtworkUrl(item.tmdb.backdropUrl,"hero")} srcSet={tvArtworkSet(item.tmdb.backdropUrl,"hero")} sizes="100vw" width={1280} height={720} onError={()=>setFailed(old=>[...old,"backdrop"])} alt="" className="zf-detail-backdrop" decoding="async" fetchPriority="high"/>:null}
          <div className="zf-detail-dim"/>
          {(!item.tmdb?.backdropUrl||failed.includes("backdrop"))&&item.posterUrl&&<img className="zf-cinema-detail-poster" src={tvArtworkUrl(item.posterUrl,"poster")} srcSet={tvArtworkSet(item.posterUrl,"poster")} sizes="22vw" alt="" decoding="async" onError={event=>{event.currentTarget.style.display="none";}}/>}
          <div className="zf-detail-copy">
            <div className="zf-cinema-meta"><span className="zf-cinema-category">{item.type==="f"?"FILME":item.type==="a"?"ANIME":"SÉRIE"}</span>{item.tmdb?.releaseYear&&<span>{item.tmdb.releaseYear}</span>}{item.genres?.slice(0,2).map(genre=><span key={genre}>{genre}</span>)}</div>
            <h1>{item.tmdb?.title||item.title}</h1>
            <TvRating item={item} rating={item.tmdb?.voteAverage} expanded/>
            <p>{item.tmdb?.overview||"Selecione Assistir para começar."}</p>

            
            <div className="zf-detail-actions" data-tv-row="detail-actions">
              <button className="zf-hero-play" type="button" data-tv-focus="detail-play" data-tv-start disabled={metaLoading&&!next&&!fallbackRecord&&item.type!=="f"} onClick={play}>
                <Play size={20} fill="currentColor"/> {getEpisodeStatus(nextRecord)==="started"||(movieRecord&&movieRecord.currentTime>4&&(!movieRecord.duration||movieRecord.currentTime/movieRecord.duration<.92))?"Continuar assistindo":next?"Assistir T"+next.seasonNumber+" · E"+next.episodeNumber:metaLoading&&item.type!=="f"?"Buscando episódios…":item.type!=="f"?"Tentar assistir":"Assistir"}
              </button>
              <button className="zf-hero-save" type="button" data-tv-focus="detail-save"
                onClick={()=>{toggleSaved(item.id);setSaved(getSavedList().includes(item.id))}}
                aria-label={saved?"Remover da minha lista":"Adicionar à minha lista"}>
                {saved?<Check size={22}/>:<Heart size={22}/>}
              </button>
            </div>
          </div>
        </section>
        <TvCastRail cast={item.tmdb?.cast||[]}/>
        {item.type!=="f"?<section className="zf-detail-episodes">
          <h2>Episódios</h2>
          <p className="zf-tv-episode-summary">{[...records.values()].filter(r=>r.completed).length} assistidos{seasons.some(s=>s.episodes.length)?" · "+seasons.reduce((n,s)=>n+s.episodes.length,0)+" episódios no catálogo":""}{nextRecord&&!nextRecord.completed&&nextRecord.currentTime>=4?" · Você parou em T"+next?.seasonNumber+" E"+next?.episodeNumber+" — "+tvTime(nextRecord.currentTime):""}</p>
          <div className="zf-detail-seasons" data-tv-row="detail-seasons">
            {seasons.map(s=><button type="button" data-tv-focus={"season-"+s.seasonNumber} key={s.seasonNumber}
              className={selectedSeason===s.seasonNumber?"is-active":""}
              aria-pressed={selectedSeason===s.seasonNumber} onClick={()=>{setMeta([]);setSelectedSeason(s.seasonNumber);}}>
              Temporada {s.seasonNumber}</button>)}
          </div>
          {!episodes.length&&<p className="zf-tv-episode-summary" role="status">{metaLoading?"Buscando episódios…":"Lista de episódios indisponível. Use Tentar assistir para consultar a reprodução."}</p>}
          <div className="zf-detail-episode-grid">{episodes.map((ep,index)=>{const key=ep.seasonNumber+":"+ep.episodeNumber;const rec=records.get(key)||null;const status=getEpisodeStatus(rec);const percent=getEpisodePercentage(rec);const info=metaByNumber.get(ep.episodeNumber);const candidates=[ep.thumbUrl,info?.still].filter((url):url is string=>typeof url==="string"&&url.length>0);const still=candidates.find(url=>!failed.includes(key+":"+url))||"";const fallback=item.tmdb?.backdropUrl||item.posterUrl||"";const art=still||(fallback&&!failed.includes(key+":"+fallback)?fallback:"");return (
            <button type="button" data-tv-focus={"ep-"+ep.seasonNumber+"-"+ep.episodeNumber} data-tv-row={"episodes-"+Math.floor(index/columns)}
              key={ep.episodeNumber} className="zf-detail-episode"
              onClick={()=>openEpisode(ep)}>
              <div className="zf-tv-episode-art">{art?<img src={tvArtworkUrl(art,still||item.tmdb?.backdropUrl?"landscape":"poster")} srcSet={tvArtworkSet(art,still||item.tmdb?.backdropUrl?"landscape":"poster")} sizes="(max-width:650px) 46vw, 23vw" alt="" loading="lazy" decoding="async" onError={()=>setFailed(old=>[...old,key+":"+art])}/>:<span className="zf-detail-episode-placeholder"><Play size={32}/><small>Imagem indisponível</small></span>}{status==="watched"?<span className="zf-tv-episode-tag"><Check size={15}/> Assistido</span>:status==="started"?<span className="zf-tv-episode-tag">Em andamento</span>:null}{percent!==null&&percent>0&&<span className="zf-tv-progress"><i style={{width:percent+"%"}}/></span>}</div>
              <strong>{ep.episodeNumber}. {info?.nome||ep.title||ep.name||"Episódio "+ep.episodeNumber}</strong>
              <small className="zf-tv-episode-state">{status==="watched"?"Concluído":status==="started"?"Parou em "+tvTime(rec?.currentTime||0):"Não assistido"}{art&&art!==still?" · Imagem da série":""}</small>
              <VerifiedQualityBadge deferRemote media={{type:item.type,id:item.id,season:ep.seasonNumber,episode:ep.episodeNumber}}
                streams={ep.streams}/>
            </button>);})}</div>
        </section>:null}
      </>}
  </main>;
}


