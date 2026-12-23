"use client";
import {TvRating} from "@/components/tv/TvRating";
import {useEffect,useRef,useState} from "react";
import {ChevronRight,Film,Clapperboard,Loader2} from "lucide-react";
import {TvAnimeFrameIcon} from "@/components/icons/TvAnimeFrameIcon";
import type {TvLibraryResult,TvLibraryTile,TvLibraryType} from "@/lib/tv-library-catalog";
import {tvArtworkUrl,tvArtworkSet} from "@/lib/tv-artwork";
import {useTvGridColumns} from "@/lib/tv-grid";

const TITLES:Record<TvLibraryType,string>={f:"Filmes",s:"Séries",a:"Animes"};
const LEADS:Record<TvLibraryType,string>={
  f:"Todos os filmes do acervo, organizados para você.",
  s:"Todas as séries do acervo, de todas as temporadas.",
  a:"Todo o catálogo de animes. Explore por gênero.",
};
const MAX_PAGES=10000;
// Last visited catalog is retained in memory across detail navigation (bounded).
type LibrarySnapshot={type:TvLibraryType;genre:string;page:number;items:TvLibraryTile[];genres:TvLibraryResult["genres"];total:number;pageCount:number;rankedCount:number};
let lastLibrary:LibrarySnapshot|undefined;
interface Props{
  type:TvLibraryType;
  onOpen:(item:Pick<TvLibraryTile,"id"|"type">)=>void;
}
export function TvLibrary({type,onOpen}:Props){
  const columns=useTvGridColumns("library");
  const cached=useRef(lastLibrary?.type===type?lastLibrary:undefined).current;
  const [genre,setGenre]=useState(cached?.genre??"Todos");
  const [page,setPage]=useState(cached?.page??1);
  const [items,setItems]=useState<TvLibraryTile[]>(cached?.items??[]);
  const [genres,setGenres]=useState<TvLibraryResult["genres"]>(cached?.genres??[]);
  const [total,setTotal]=useState(cached?.total??0);
  const [pageCount,setPageCount]=useState(cached?.pageCount??1);
  const [rankedCount,setRankedCount]=useState(cached?.rankedCount??0);
  const [busy,setBusy]=useState(false);
  const grid=useRef<HTMLDivElement>(null);
  const jumping=useRef(false);
  const settledPage=useRef(cached?.page??0);
  const [error,setError]=useState("");
  const [retry,setRetry]=useState(0);
  const requestedPage=useRef(cached?.page??1);
  const skipInitial=useRef(!!cached);
  const loadMore=()=>{
    if(busy||error||page>=pageCount||page>=MAX_PAGES||requestedPage.current>page)return;
    requestedPage.current=page+1;jumping.current=true;setPage(n=>n+1);
  };
  const previousPage=()=>{if(busy||page<=1)return;requestedPage.current=page-1;jumping.current=true;setPage(n=>n-1);};
  useEffect(()=>{
    if(busy||error||!jumping.current||settledPage.current!==page)return;
    jumping.current=false;const frame=requestAnimationFrame(()=>{const first=grid.current?.querySelector<HTMLElement>("[data-tv-focus]");first?.focus({preventScroll:true});first?.scrollIntoView({behavior:"auto",block:"nearest"});});return()=>cancelAnimationFrame(frame);
  },[busy,error,page,items]);
  useEffect(()=>{
    if(!busy&&!error&&settledPage.current===page&&items.length&&items.length<=420)lastLibrary={type,genre,page,items,genres,total,pageCount,rankedCount};
    else if(items.length>420&&lastLibrary?.type===type)lastLibrary=undefined;
  },[type,genre,page,items,genres,total,pageCount,rankedCount,busy,error]);
  useEffect(()=>{
    if(skipInitial.current){skipInitial.current=false;return;}
    const controller=new AbortController();
    setBusy(true);setError("");
    const params=new URLSearchParams({tv:"library",type,genre,page:String(page)});
    void fetch("/api/catalogo?"+params.toString(),{signal:controller.signal})
      .then(async response=>{
        if(!response.ok)throw new Error("Catálogo indisponível: HTTP "+response.status);
        const body=await response.json() as TvLibraryResult;
        if(!Array.isArray(body.items)||!Array.isArray(body.genres)||
          body.type!==type)throw new Error("Catálogo incompatível");
        if(controller.signal.aborted)return;
        settledPage.current=page;
        setGenres(body.genres);
        setTotal(body.total);
        setPageCount(body.pageCount);
        setRankedCount(body.rankedCount??0);
        setItems(body.items);
      })
      .catch(e=>{if(!controller.signal.aborted)setError(e instanceof Error?e.message:"Falha ao carregar títulos")})
      .finally(()=>{if(!controller.signal.aborted)setBusy(false)});
    return()=>controller.abort();
  },[type,genre,page,retry]);
  const changeGenre=(value:string)=>{
    if(genre===value)return;
    lastLibrary=undefined;jumping.current=false;settledPage.current=0;requestedPage.current=1;setGenre(value);setPage(1);setItems([]);setRankedCount(0);
  };
  return <section className="zf-tv-library" aria-label={"Catálogo completo de "+TITLES[type]}>
    <header className="zf-tv-library-head">
      
      <h1>{type==="f"?<Film size={28}/>:type==="s"?<Clapperboard size={28}/>:<TvAnimeFrameIcon size={28}/>}
        {TITLES[type]}</h1>
      
      <span className="zf-tv-library-count">{total.toLocaleString("pt-BR")} títulos nesta seleção</span>
    </header>
    <nav className="zf-tv-library-genres" data-tv-row="library-genres" aria-label={"Gêneros de "+TITLES[type]}>
      {["Todos",...genres.map(g=>g.name)].map((value,index)=>
        <button type="button" key={value} data-tv-focus={"library-genre-"+index}
          data-tv-up-target={"nav-"+type}
          aria-pressed={genre===value} className={genre===value?"is-active":""}
          onClick={()=>changeGenre(value)}>
          {value}{index>0&&<small>{genres[index-1]?.count.toLocaleString("pt-BR")}</small>}
        </button>)}
    </nav>
    <p className="zf-tv-library-ranking">{rankedCount>0?"Populares e bem avaliados · notas e votos disponíveis":"Catálogo por título"}</p>
    <div className="zf-tv-library-grid" ref={grid} aria-busy={busy}>
      {items.map((item,index)=><button type="button" key={item.type+":"+item.id}
        className="zf-tv-library-card" data-tv-focus={"library-poster-"+item.type+"-"+item.id}
        data-tv-row={"library-row-"+Math.floor(index/columns)}
        data-tv-up-target={index<columns?"library-genre-0":undefined}
        onClick={()=>onOpen(item)} aria-label={"Ver "+item.title}>
        <span className="zf-studio-library-art"><LibraryPoster item={item}/><TvRating item={item} rating={item.rating}/></span>
        <strong title={item.title}>{item.title}</strong>
        <small>{item.genres.slice(0,2).join(" · ")||TITLES[type]}</small>
      </button>)}
    </div>
    {busy&&<p className="zf-tv-library-message" role="status"><Loader2 size={18}/> Carregando títulos…</p>}
    {error&&<div className="zf-tv-library-message is-error" role="alert">
      {error} <button type="button" data-tv-focus="library-retry" data-tv-row="library-retry" onClick={()=>setRetry(r=>r+1)}>Tentar novamente</button>
    </div>}
    {!busy&&!error&&!items.length&&<p className="zf-tv-library-message">Nenhum título neste gênero.</p>}
    {!error&&pageCount>1&&<nav className="zf-tv-page-nav" data-tv-row="library-more" aria-label="Páginas do catálogo">
      <button type="button" className="zf-tv-library-more" data-tv-focus="library-previous" aria-disabled={busy||page<=1} onClick={previousPage}>Página anterior</button>
      <span> {page.toLocaleString("pt-BR")} / {pageCount.toLocaleString("pt-BR")} </span>
      <button type="button" className="zf-tv-library-more" data-tv-focus="library-more" aria-disabled={busy||page>=pageCount} onClick={loadMore}>Próxima página <ChevronRight size={20}/></button>
    </nav>}
    <footer className="zf-tv-library-footer">{items.length.toLocaleString("pt-BR")} nesta página · {total.toLocaleString("pt-BR")} títulos</footer>
  </section>;
}


function LibraryPoster({item}:{item:TvLibraryTile}){
  const [failed,setFailed]=useState(false);
  const src=tvArtworkUrl(item.posterUrl,"poster");
  return src&&!failed?<img src={src} srcSet={tvArtworkSet(item.posterUrl,"poster")} sizes="(max-width:650px) 45vw, (max-width:1000px) 22vw, 15vw" loading="lazy" decoding="async" width={210} height={315} alt="" onError={()=>setFailed(true)}/>:<span className="zf-tv-library-poster-fallback">{item.title.slice(0,2)}</span>;
}

