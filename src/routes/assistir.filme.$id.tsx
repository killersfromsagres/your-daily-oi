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
import { forgetMovieSources, getMovieSources, peekMovieSources } from "@/lib/movie-sources-client";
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
  const [loading, setLoading] = useState(()=>!shortlistVodSources([
    ...(peekMovieDetails(id)?.streams || []), ...(peekMovieSources(id) || []),
  ]).length);
  const [retry, setRetry] = useState(0);
  const [discoveryFailed, setDiscoveryFailed] = useState(false);

  const [extraStreams, setExtraStreams] = useState<StreamSource[]>(()=>peekMovieSources(id) || []);

  useEffect(() => {
    let active = true;
    let requestsRemaining = 2;
    let failed = false;
    const cachedMovie = peekMovieDetails(id);
    const cachedSources = peekMovieSources(id) || [];
    setMovie(cachedMovie);
    setExtraStreams(cachedSources);
    setDiscoveryFailed(false);
    setLoading(!shortlistVodSources([...(cachedMovie?.streams || []), ...cachedSources]).length);

    const requestDone = () => {
      if (--requestsRemaining === 0 && active) {
        setDiscoveryFailed(failed);
        setLoading(false);
      }
    };

    // The metadata and provider requests are independent. Use cached or
    // newly available dubbed streams immediately, then append later options.
    getMovieDetails(id)
      .then(item => {
        if (!active || !item?.id) return;
        setMovie(item);
        if (shortlistVodSources(item.streams || []).length) setLoading(false);
      })
      .catch(() => { failed = true; })
      .finally(requestDone);

    getMovieSources(id)
      .then(sources => {
        if (!active) return;
        setExtraStreams(sources);
        if (shortlistVodSources(sources).length) setLoading(false);
      })
      .catch(() => { failed = true; })
      .finally(requestDone);

    return () => { active = false; };
  }, [id, retry]);

  // Resolved catalogue sources (especially verified episode/movie links)
  // are tried first. Do not create four unconditional pseudo-servers that
  // fail before the working "Catálogo" source can start.
  const streams = useMemo<StreamSource[]>(() => {
    const candidates = [...(movie?.streams || []), ...extraStreams];
    return shortlistVodSources(candidates, 6);
  }, [movie?.streams, movie?.tmdbId, extraStreams]);

  if (loading) {
    return (
      <main style={{ width: "100vw", height: "100vh", backgroundColor: "#000", display: "flex", alignItems: "center", justifyContent: "center" }}>
        <div role="status" style={{display:"grid",justifyItems:"center",gap:"16px",color:"#fff"}}>
          <div className="skeleton" style={{ width: "48px", height: "48px", borderRadius: "50%" }} />
          <span style={{fontSize:"0.95rem",color:"rgba(255,255,255,.8)"}}>Conectando ao filme…</span>
        </div>
      </main>
    );
  }


  if (streams.length === 0) {
    return (
      <main style={{ width: "100vw", height: "100vh", backgroundColor: "#000", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: "16px", color: "#fff", textAlign: "center", padding: "20px" }}>
        <Film size={48} style={{ color: "#e8b44a" }} />
        <h1 style={{ fontSize: "1.75rem", fontWeight: "800" }}>{discoveryFailed ? "Não foi possível conectar" : "Filme dublado indisponível"}</h1>
        <p style={{ color: "rgba(255,255,255,0.6)" }}>{discoveryFailed ? "A busca de servidores falhou. Tente novamente." : "Não encontramos uma fonte dublada disponível para este filme."}</p>
        <button className="ydo-btn-primary" onClick={() => { forgetMovieSources(id); setRetry(value => value + 1); }}>Tentar novamente</button>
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

