import { tvSessionActive } from "@/lib/tv-watch-history";
import { SeriesIcon } from "@/components/icons/ContentIcons";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { ArrowLeft } from "lucide-react";
import { Link } from "@tanstack/react-router";
import { OwnPlayer } from "@/components/player";
import { PlayerErrorBoundary } from "@/components/player/PlayerErrorBoundary";
import type { CatalogItem, StreamSource } from "@/lib/types";
import { shortlistVodSources } from "@/lib/vod-source-quality";
import { saveProgress, getProgressById } from "@/lib/storage";
import { getEpisodeProgress, saveEpisodeProgress, setEpisodeWatched } from "@/lib/episode-progress";

export const Route = createFileRoute("/assistir/serie/$id/$temp/$ep")({
  component: WatchSeriesPage,
  head: () => ({
    meta: [{ title: "Assistir Série — Zang Flix" }],
    links: [
      { rel: "preconnect", href: "https://saimo-tv.pages.dev" },
      { rel: "dns-prefetch", href: "https://saimo-tv.pages.dev" },
    ],
  }),
});

function WatchSeriesPage() {
  const { id,temp,ep }=Route.useParams();
  return <WatchSeriesPageContent key={JSON.stringify([id,temp,ep])} id={id} temp={temp} ep={ep}/>;
}
function WatchSeriesPageContent({id,temp,ep}:{id:string;temp:string;ep:string}) {
  const navigate = useNavigate();
  const [serie, setSerie] = useState<CatalogItem | null>(null);
  const [loading, setLoading] = useState(true);

  const [extraStreams, setExtraStreams] = useState<StreamSource[]>([]);
  const [primaryStreams,setPrimaryStreams]=useState<StreamSource[]>([]);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    // Bound external provider waits. The first playable response renders the
    // player immediately; late alternatives are merged without restarting it.
    const timer = window.setTimeout(() => controller.abort(), 14_000);
    let pending = 3,primaryDone=false,hasPlayable=false;
    const useful=(sources:StreamSource[])=>{
      if(shortlistVodSources(sources,6,true).length)hasPlayable=true;
      if(active&&primaryDone&&hasPlayable)setLoading(false);
    };
    setSerie(null);
    setExtraStreams([]);
    setPrimaryStreams([]);
    setLoading(true);

    const finished = () => {
      pending -= 1;
      if (pending === 0) {
        window.clearTimeout(timer);
        if (active) setLoading(false);
      }
    };

    fetch(`/api/item?id=${encodeURIComponent(id)}&tipo=series`, {
      cache: "no-store", signal: controller.signal,
    }).then(async response => {
      if (!response.ok) throw new Error(`Ficha indisponível (HTTP ${response.status})`);
      return response.json() as Promise<CatalogItem>;
    }).then(item => {
      if (!active || !item?.id) return;
      setSerie(item);
      const exact = item.seasons?.find(s => s.seasonNumber === Number(temp))
        ?.episodes.find(e => e.episodeNumber === Number(ep));
      useful(exact?.streams||[]);
    }).catch(error => {
      if (active && !controller.signal.aborted) console.warn("[WatchSerie] Ficha:", error);
    }).finally(finished);

    fetch(`/api/resolve-vod?id=${encodeURIComponent(id)}&tipo=series&temp=${encodeURIComponent(temp)}&ep=${encodeURIComponent(ep)}`, {
      cache: "no-store", signal: controller.signal,
    }).then(async response => {
      if (!response.ok) throw new Error(`Fontes indisponíveis (HTTP ${response.status})`);
      return response.json() as Promise<{ sources?: StreamSource[] }>;
    }).then(data => {
      if (!active || !Array.isArray(data.sources)) return;
      setExtraStreams(data.sources);
      useful(data.sources);
    }).catch(error => {
      if (active && !controller.signal.aborted) console.warn("[WatchSerie] Fontes:", error);
    }).finally(finished);

    fetch(`/api/resolve-vod?id=${encodeURIComponent(id)}&tipo=series&temp=${encodeURIComponent(temp)}&ep=${encodeURIComponent(ep)}&primary=1`,{
      cache:"no-store",signal:controller.signal,
    }).then(async response=>{
      if(!response.ok)return;
      const data=await response.json() as {item?:CatalogItem;sources?:StreamSource[]};
      if(!active)return;
      if(data.item)setSerie(previous=>previous||data.item||null);
      if(Array.isArray(data.sources)){setPrimaryStreams(data.sources);useful(data.sources);}
    }).catch(()=>{}).finally(()=>{
      primaryDone=true;if(active&&hasPlayable)setLoading(false);finished();
    });

    return () => {
      active = false;
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [id, temp, ep]);

  if (loading) {
    return (
      <main style={{ width: "100vw", height: "100vh", backgroundColor: "#000", display: "flex", alignItems: "center", justifyContent: "center" }}>
        <div className="skeleton" style={{ width: "80px", height: "80px", borderRadius: "50%" }} />
      </main>
    );
  }

  const targetSeason = Number(temp);
  const targetEpisode = Number(ep);
  const foundSeason = serie?.seasons?.find((s) => s.seasonNumber === targetSeason);
  const foundEp = foundSeason?.episodes?.find((e) => e.episodeNumber === targetEpisode);
  // A fonte exata do episódio (arquivo direto do catálogo) vem SEMPRE antes do relay
  // do Saimo: o relay de séries já foi observado servindo o episódio 1 da temporada 1
  // no navegador, então o arquivo correto do episódio precisa ser tentado primeiro.
  const seenUrls = new Set<string>();
  const streams: StreamSource[] = shortlistVodSources([
    ...primaryStreams,
    ...(foundEp?.streams || []).map(source => ({
      ...source, priority: -250,
      name: source.name || `Temporada ${temp} · Episódio ${ep}`,
    })),
    ...extraStreams,
  ].filter((s) => {
    if (!s?.url || seenUrls.has(s.url)) return false;
    seenUrls.add(s.url);
    return true;
  }), 6, true);

  if (streams.length === 0) {
    return (
      <main style={{ width: "100vw", height: "100vh", backgroundColor: "#000", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: "16px", color: "#fff", textAlign: "center", padding: "20px" }}>
        <SeriesIcon size={48} style={{ color: "#e8b44a" }} />
        <h1 style={{ fontSize: "1.75rem", fontWeight: "800" }}>Episódio indisponível</h1>
        <p style={{ color: "rgba(255,255,255,0.6)" }}>
          Não encontramos fontes disponíveis para a Temporada {temp}, Episódio {ep}.
        </p>
        {tvSessionActive()?<button type="button" className="ydo-btn-secondary" style={{ marginTop: "8px" }} onClick={()=>{if(tvSessionActive())void navigate({to:"/tv-title",search:{id,type:"s"}});else void navigate({to:"/serie/$id",params:{id}});}}>
          <ArrowLeft size={16} /> Voltar para a Série
        </button>:<Link to="/serie/$id" params={{id}} className="ydo-btn-secondary" style={{ marginTop: "8px" }}>
          <ArrowLeft size={16} /> Voltar para a Série
        </Link>}
      </main>
    );
  }

  const effectiveSerie: CatalogItem = serie || {
    id,
    type: "s",
    title: id,
    tmdbId: !isNaN(Number(id)) ? Number(id) : null,
    posterPath: "",
    posterUrl: "",
    genres: [],
    tmdb: null,
    streams: [],
  };

  // Prefer the next episode in the current season, then the first episode of
  // the next available season. Never invent a non-existent episode route.
  const followingInSeason = foundSeason?.episodes
    .filter(item => item.episodeNumber > targetEpisode)
    .sort((a,b) => a.episodeNumber - b.episodeNumber)[0];
  const nextSeason = !followingInSeason ? serie?.seasons
    ?.filter(item => item.seasonNumber > targetSeason && item.episodes.length > 0)
    .sort((a,b) => a.seasonNumber - b.seasonNumber)[0] : undefined;
  const followingEpisode = followingInSeason || nextSeason?.episodes
    .slice().sort((a,b) => a.episodeNumber - b.episodeNumber)[0];
  const followingSeasonNumber = followingInSeason ? targetSeason : nextSeason?.seasonNumber;
  // Some upstream catalogs omit the episode list entirely. Keep navigation
  // available instead of silently hiding the control; the destination will
  // resolve the actual stream and show its unavailable state if necessary.
  const goToNextEpisode = () => {
    const nextTemp = followingSeasonNumber ?? targetSeason;
    const nextEp = followingEpisode?.episodeNumber ?? targetEpisode + 1;
    void navigate({ to: "/assistir/serie/$id/$temp/$ep",
      params: { id, temp: String(nextTemp), ep: String(nextEp) } });
  };

  const episodeKey = { type: "s" as const, contentId: effectiveSerie.id, season: Number(temp), episode: Number(ep) };
  const savedProgress = getProgressById(`${effectiveSerie.id}-t${temp}-e${ep}`);
  const episodeSaved = getEpisodeProgress(episodeKey);

  const handleTimeUpdate = (currentTime: number, duration?: number) => {
    if (currentTime < 2) return;
    saveEpisodeProgress(episodeKey, currentTime, duration || 0);
    saveProgress({
      id: `${effectiveSerie.id}-t${temp}-e${ep}`,
      contentId: effectiveSerie.id,
      type: "s",
      title: `${effectiveSerie.title} (T${temp}:E${ep})`,
      ...(effectiveSerie.posterUrl ? {posterUrl:effectiveSerie.posterUrl} : {}),
      season: Number(temp),
      episode: Number(ep),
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
        title={effectiveSerie.title}
        onBack={() => {if(tvSessionActive())void navigate({to:"/tv-title",search:{id:effectiveSerie.id,type:"s"}});else void navigate({ to: `/serie/${effectiveSerie.id}` });}}
      >
        <OwnPlayer
          contentType="series"
          contentId={effectiveSerie.id}
          season={Number(temp)}
          episode={Number(ep)}
          streams={streams}
          {...(effectiveSerie.tmdb?.backdropUrl || effectiveSerie.posterUrl ? {poster: effectiveSerie.tmdb?.backdropUrl || effectiveSerie.posterUrl} : {})}
          title={effectiveSerie.title}
          subtitle={`Série • Temporada ${temp} - Episódio ${ep}`}
          onBack={() => {if(tvSessionActive())void navigate({to:"/tv-title",search:{id:effectiveSerie.id,type:"s"}});else void navigate({ to: `/serie/${effectiveSerie.id}` });}}
          initialTime={episodeSaved?.completed ? 0 : episodeSaved?.currentTime || savedProgress?.currentTime || 0}
          onTimeUpdate={handleTimeUpdate}
          onEnded={() => { setEpisodeWatched(episodeKey, true); }}
          onNextEpisode={goToNextEpisode}
          creditsStartSeconds={foundEp?.creditsStartSeconds}
          nextEpisodeLabel={nextSeason ? "Próxima temporada" : "Próximo episódio"}
          {...(effectiveSerie.tmdb?.runtime && effectiveSerie.tmdb.runtime > 0 ? { expectedRuntimeMin: effectiveSerie.tmdb.runtime } : {})}
        />
      </PlayerErrorBoundary>
    </main>
  );
}

