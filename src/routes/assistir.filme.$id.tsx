import { tvSessionActive } from "@/lib/tv-watch-history";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { Film, ArrowLeft } from "lucide-react";
import { Link } from "@tanstack/react-router";
import { OwnPlayer } from "@/components/player";
import { PlayerErrorBoundary } from "@/components/player/PlayerErrorBoundary";
import type { CatalogItem, StreamSource } from "@/lib/types";
import { shortlistVodSources } from "@/lib/vod-source-quality";
import { catalogDisplayTitle } from "@/lib/catalog";
import { getMovieDetails, peekMovieDetails } from "@/lib/movie-details-client";
import { saveProgress, getProgressById } from "@/lib/storage";

export const Route = createFileRoute("/assistir/filme/$id")({
  component: WatchMoviePage,
  head: () => ({
    meta: [{ title: "Assistir Filme — Zang Flix" }],

  }),
});

function WatchMoviePage() {
  const { id }=Route.useParams();
  return <WatchMovieContent key={id} id={id}/>;
}
function WatchMovieContent({id}:{id:string}) {
  const navigate = useNavigate();
  const [movie, setMovie] = useState<CatalogItem | null>(()=>peekMovieDetails(id));
  const [loading, setLoading] = useState(true);

  const [extraStreams, setExtraStreams] = useState<StreamSource[]>([]);
  const [primaryStreams,setPrimaryStreams] = useState<StreamSource[]>([]);

  useEffect(() => {
    let active = true;
    const abort = new AbortController();
    let requestsRemaining = 3;
    let primaryDone = false, usefulSource = false;
    function markUseful(sources: StreamSource[]) {
      if (shortlistVodSources(sources,6,true).length) usefulSource = true;
      if (active && primaryDone && usefulSource) setLoading(false);
    }
    const timer=window.setTimeout(()=>{abort.abort();if(active)setLoading(false);},14000);
    setMovie(peekMovieDetails(id));
    setExtraStreams([]);
    setPrimaryStreams([]);
    setLoading(true);

    const requestDone = () => {
      requestsRemaining--;
      if (requestsRemaining === 0){window.clearTimeout(timer);if(active)setLoading(false);}
    };

    // Prioriza o primeiro resultado útil: não espera o agregador de fontes externas
    // para iniciar o MP4 do Saimo por proxy.
    getMovieDetails(id)
      .then((item) => {
        if (!active || !item?.id) return;
        setMovie(item);
        markUseful(item.streams||[]);
      })
      .catch((err: unknown) => {
        if (active) console.warn("[WatchMovie] Falha ao obter ficha:", err);
      })
      .finally(requestDone);

    fetch(`/api/resolve-vod?id=${encodeURIComponent(id)}&tipo=movie`, {
      cache: "no-store", signal: abort.signal,
    })
      .then((res) => {
        if (!res.ok) throw new Error(`Resolve HTTP ${res.status}`);
        return res.json() as Promise<{ sources?: StreamSource[] }>;
      })
      .then((result) => {
        if (!active || !Array.isArray(result.sources)) return;
        setExtraStreams(result.sources);
        markUseful(result.sources);
      })
      .catch((err: unknown) => {
        if (active) console.warn("[WatchMovie] Falha nas fontes complementares:", err);
      })
      .finally(requestDone);

    fetch(`/api/resolve-vod?id=${encodeURIComponent(id)}&tipo=movie&primary=1`,{
      cache:"no-store",signal:abort.signal,
    }).then(async response=>{
      if(!response.ok)return;
      const result = await response.json() as {item?:CatalogItem;sources?:StreamSource[]};
      if(!active)return;
      if(result.item) setMovie(previous=>previous || result.item || null);
      if(Array.isArray(result.sources)){
        setPrimaryStreams(result.sources);
        markUseful(result.sources);
      }
    }).catch(()=>{}).finally(()=>{
      primaryDone=true;
      if(active && usefulSource)setLoading(false);
      requestDone();
    });

    return () => {
      active = false;
      abort.abort();window.clearTimeout(timer);
    };
  }, [id]);

  // Resolved catalogue sources (especially verified episode/movie links)
  // are tried first. Do not create four unconditional pseudo-servers that
  // fail before the working "Catálogo" source can start.
  const streams = useMemo<StreamSource[]>(() => {
    const candidates = [...primaryStreams, ...(movie?.streams || []), ...extraStreams];
    return shortlistVodSources(candidates, 6, true);
  }, [movie?.streams, movie?.tmdbId, extraStreams, primaryStreams]);

  if (loading) {
    return (
      <main style={{ width: "100vw", height: "100vh", backgroundColor: "#000", display: "flex", alignItems: "center", justifyContent: "center" }}>
        <div className="skeleton" style={{ width: "80px", height: "80px", borderRadius: "50%" }} />
      </main>
    );
  }


  if (streams.length === 0) {
    return (
      <main style={{ width: "100vw", height: "100vh", backgroundColor: "#000", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: "16px", color: "#fff", textAlign: "center", padding: "20px" }}>
        <Film size={48} style={{ color: "#e8b44a" }} />
        <h1 style={{ fontSize: "1.75rem", fontWeight: "800" }}>Filme indisponível</h1>
        <p style={{ color: "rgba(255,255,255,0.6)" }}>Não encontramos uma fonte disponível para este filme.</p>
        <Link to="/" className="ydo-btn-secondary" style={{ marginTop: "8px" }}>
          <ArrowLeft size={16} /> Voltar ao Início
        </Link>
      </main>
    );
  }

  const effectiveMovie: CatalogItem = movie || {
    id,
    type: "f",
    title: id,
    tmdbId: !isNaN(Number(id)) ? Number(id) : null,
    posterPath: "",
    posterUrl: "",
    genres: [],
    tmdb: null,
    streams,
  };

  const savedProgress = getProgressById(effectiveMovie.id);

  const handleTimeUpdate = (currentTime: number, duration?: number) => {
    if (currentTime < 2) return;
    saveProgress({
      id: effectiveMovie.id,
      contentId: effectiveMovie.id,
      type: "f",
      title: catalogDisplayTitle(effectiveMovie),
      ...(effectiveMovie.posterUrl ? {posterUrl:effectiveMovie.posterUrl} : {}),
      currentTime,
      duration: duration || 0,
      updatedAt: Date.now(),
    });
  };

  return (
    <main style={{
      position: "fixed",
      inset: 0,
      width: "100vw",
      height: "100dvh",
      backgroundColor: "#000000",
      zIndex: 9999,
      overflow: "hidden",
      margin: 0,
      padding: 0,
    }}>
      {/* Player em Tela Completa Imersiva (Zero Zoom, Sem Bordas Brancas, Estilo Cinema) */}
      <PlayerErrorBoundary
        title={catalogDisplayTitle(effectiveMovie)}
        onBack={() => {if(tvSessionActive())void navigate({to:"/tv-title",search:{id:effectiveMovie.id,type:"f"}});else void navigate({ to: `/filme/${effectiveMovie.id}` });}}
      >
        <OwnPlayer
          contentType="movie"
          contentId={effectiveMovie.id}
          streams={streams}
          poster={effectiveMovie.tmdb?.backdropUrl || effectiveMovie.posterUrl}
          title={catalogDisplayTitle(effectiveMovie)}
          subtitle="Filmes"
          onBack={() => {if(tvSessionActive())void navigate({to:"/tv-title",search:{id:effectiveMovie.id,type:"f"}});else void navigate({ to: `/filme/${effectiveMovie.id}` });}}
          initialTime={savedProgress?.currentTime || 0}
          onTimeUpdate={handleTimeUpdate}
          {...(effectiveMovie.tmdb?.runtime && effectiveMovie.tmdb.runtime > 0
            ? { expectedRuntimeMin: effectiveMovie.tmdb.runtime } : {})}
        />
      </PlayerErrorBoundary>
    </main>
  );
}

