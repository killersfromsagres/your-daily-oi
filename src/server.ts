import "./lib/error-capture";
import { findCatalogItem } from "./lib/movie-source-identity";

import { consumeLastCapturedError } from "./lib/error-capture";
import { renderErrorPage } from "./lib/error-page";
import { loadCatalog as loadBaseCatalog, getGenres, searchItems, getStreamsForItem, getSeasonsForSeries, cleanDisplayTitle, normalizeTitle, getCatalogSourceStatus } from "./lib/catalog";
import { getTmdbData, getTmdbSeasonEpisodes, getTvRankedTitles, getTvLiteCard, type TmdbEpisodeItem } from "./lib/tmdb";
import { getAniListMetadata } from "./lib/anilist";
import { getSushiCatalog, searchSushiAnimes, getSushiAnime, resolveSushiEpisodeStream } from "./lib/sushianimes";
import { loadCanais as loadBaseCanais, loadRadios } from "./lib/canais";
import { getCanalEPG, getGradeAgora } from "./lib/epg";
import { getJogosHoje, getJogosPlacares } from "./lib/jogos";
import { getRegionalPitchEstimate } from "./lib/pitch-weather";
import { getMatchLineups } from "./lib/football-lineups";
import { serveLineupPhoto } from "./lib/lineup-image-route";
import { lookupMatchPersonPhoto } from "./lib/lineup-lazy-portrait";
import { getLeagueStandings } from "./lib/standings";
import { resolveVodStreams, resolveSingleStreamRedirect } from "./lib/saimo-stream";
import { handleSaimoVodProxy } from "./lib/saimo-vod-proxy";
import { boundedVodRange, isBoundedVodReply, VOD_RANGE_CHUNK_BYTES } from "./lib/vod-range";
import { handleLiveFormatApi } from "./lib/live-probe";
import { classifyLiveSource, isLivePlaylistTarget, liveSourceFingerprint } from "./lib/live-source";
import { liveMediaHeaders, isLiveHlsMime, isContinuousTs, finiteLiveBody } from "./lib/live-proxy-transport";
import { APP_VERSION } from "./lib/version";
import type { CatalogItem, SeasonItem, HighlightRow, StreamSource } from "./lib/types";
import { isFriday13EditionActive, selectFriday13Movies } from "./lib/friday13-edition";
import { selectRotatingHero, HERO_ROTATION_MS } from "./lib/hero-rotation";
import { selectTvFeatured } from "./lib/tv-featured";
import {parseTvCardKeys,validTvRating,type TvCardMetadata} from "./lib/tv-card-metadata";
import { selectTvHeroCandidates } from "./lib/tv-featured-candidates";
import { getTvHeroArt } from "./lib/tv-hero-art";
import { TV_APP_BUILD, TV_APP_PROTOCOL, TV_DEPLOYMENT_ID } from "./lib/tv-build";
import {tvLibraryPage,type TvLibraryType} from "./lib/tv-library-catalog";
import {mediaQualityApi} from "./server/vod-quality";
import { rankSearchSuggestions } from "./lib/search-suggestions";
import { playableVodSources, shortlistVodSources } from "./lib/vod-source-quality";
import { checkTvProtection, handleTvAccess, isTvProtectedApi } from "./server/tv-access";

import { applyOwnedCatalog, ownedSources, ownedVodBase, handleOwnedVod, inheritOwnedMovieSources, ownedPlaylistStatus } from "./server/owned-vod";
import { ownedPlaylistHealth } from "./server/owned-health";

import {applyOwnedSeriesCatalog,ownedSeasons,ownedEpisodeSources,mergeOwnedSeasons,handleOwnedEpisode,applyOwnedLiveCatalog,handleOwnedLive} from "./server/owned-extra";
async function loadCanais(force=false,env?:unknown){return applyOwnedLiveCatalog(await loadBaseCanais(force),env);}
let baseCatalogPending: ReturnType<typeof loadBaseCatalog> | undefined;
async function loadCatalog(env?: unknown) {
  if (!baseCatalogPending) baseCatalogPending=loadBaseCatalog().finally(()=>{baseCatalogPending=undefined;});
  const base = await baseCatalogPending;
  const movies=await applyOwnedCatalog(base.items,env);
  const items=await applyOwnedSeriesCatalog(movies,env);
  inheritOwnedMovieSources(movies,items);
  return { ...base, items };
}

type ServerEntry = {
  fetch: (request: Request, env: unknown, ctx: unknown) => Promise<Response> | Response;
};

let serverEntryPromise: Promise<ServerEntry> | undefined;

async function getServerEntry(): Promise<ServerEntry> {
  if (!serverEntryPromise) {
    serverEntryPromise = import("@tanstack/react-start/server-entry").then(
      (m) => (m.default ?? m) as ServerEntry,
    );
  }
  return serverEntryPromise;
}

function jsonResponse(payload: unknown, status = 200, cacheControl = "no-cache, no-store, must-revalidate"): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": cacheControl,
      "pragma": "no-cache",
      "expires": "0",
      "access-control-allow-origin": "*",
    },
  });
}

// Cache em memória de itens hidratados para resposta instantânea (< 10ms)
const itemDetailsCache = new Map<string, { data: CatalogItem; expires: number }>();
// Artwork-only catalog items must never short-circuit the player's source hydration.
const heroArtworkCache = new Map<string, { data: CatalogItem; expires: number }>();

// Backdrops oficiais em 4K/Full HD widescreen para os filmes mais assistidos
const POPULAR_HD_BACKDROPS: Record<string, string> = {
  "duna": "https://image.tmdb.org/t/p/original/xOMo8BRK7PfcJv9JCnx7s520QIq.jpg",
  "deadpool": "https://image.tmdb.org/t/p/original/yDHYTfaA95btDX4Ifcn3po72HGm.jpg",
  "homem aranha": "https://image.tmdb.org/t/p/original/14QbnygCuTO0vl7CAFmPf1fgZfV.jpg",
  "vingadores": "https://image.tmdb.org/t/p/original/7RyHsO4yDXtBv1zUU3mTpHeQ0d5.jpg",
  "oppenheimer": "https://image.tmdb.org/t/p/original/fm6KqXpk3M2HVveHwCrBSSBaO0V.jpg",
  "interestelar": "https://image.tmdb.org/t/p/original/xJHokMbljvjADYdit5fK5VQsXEG.jpg",
  "batman": "https://image.tmdb.org/t/p/original/5P8SmMzSNYikXpxil6BYzJ16611.jpg",
  "avatar": "https://image.tmdb.org/t/p/original/17Z142hN1PpsvQ1QxLp8J1L893T.jpg",
  "top gun": "https://image.tmdb.org/t/p/original/AaV1YIdWKnjAIAOe8UUKBFm327v.jpg",
  "harry potter": "https://image.tmdb.org/t/p/original/n5A7br2mzVncUVmUmMFTqG97KG2.jpg",
  "moana": "https://image.tmdb.org/t/p/original/tE18vFpGqMhyv7Z5kF9fW7R783x.jpg",
  "ponto sem retorno": "https://image.tmdb.org/t/p/original/1C2qbfUW3lTzb8vpZeG8pjYzW3Q.jpg"
};

// Lista curada de franquias e blockbusters mais assistidos no mundo
const TOP_BLOCKBUSTERS = [
  "duna",
  "deadpool",
  "homem aranha",
  "vingadores",
  "oppenheimer",
  "interestelar",
  "batman",
  "avatar",
  "top gun",
  "harry potter",
  "moana",
  "ponto sem retorno"
];

function uniqueCatalogItems(items: Map<string, CatalogItem>): CatalogItem[] {
  const seen = new Set<string>();
  const result: CatalogItem[] = [];
  for (const item of items.values()) {
    if (item.alias) continue;
    const key = item.type + ":" + (item.tmdbId ?? (item.id.startsWith("owned-") ? item.id : normalizeTitle(item.title)));
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(item);
  }
  return result;
}

async function getFeaturedHero(items: CatalogItem[], highlights: HighlightRow[], selected?: CatalogItem[]): Promise<CatalogItem[]> {
  const selectedMostWatched = selected ?? selectRotatingHero(items, highlights, TOP_BLOCKBUSTERS, Date.now(), 8);
    // Only enrich the eight selected movies; metadata remains cached for one day.
    const enrichedHeroItems = await Promise.all(
      selectedMostWatched.map(async (item) => {
        const cached = heroArtworkCache.get(item.id);
        if (cached && cached.expires > Date.now() && cached.data.tmdb?.backdropUrl) {
          return { ...item, tmdb:cached.data.tmdb };
        }

        let tmdbData = item.tmdb;
        if (item.tmdbId) {
          try {
            const tmdb = await getTmdbData(item.tmdbId, item.type, {highResolutionBackdrop:true});
            if (tmdb) tmdbData = tmdb;
          } catch {
            // continua
          }
        }

        // Prefer a genuine widescreen backdrop or a known media image.
        let backdropUrl = tmdbData?.backdropUrl || null;
        if (!backdropUrl) {
          const norm = normalizeTitle(item.title);
          for (const [key, fallbackUrl] of Object.entries(POPULAR_HD_BACKDROPS)) {
            if (norm.includes(key)) {
              backdropUrl = fallbackUrl;
              break;
            }
          }
        }

        const enriched: CatalogItem = {
          ...item,
          tmdb: tmdbData
            ? { ...tmdbData, backdropUrl }
            : {
                overview: "Assista a este grande sucesso em alta definição no catálogo Zang Flix.",
                voteAverage: 0,
                backdropPath: null,
                backdropUrl,
                trailerId: null,
                cast: [],
                releaseYear: null,
              },
        };

        if (heroArtworkCache.size >= 64) {
          const oldest = heroArtworkCache.keys().next().value;
          if (oldest) heroArtworkCache.delete(oldest);
        }
        heroArtworkCache.set(item.id, { data: enriched, expires: Date.now() + 86400000 });
        return enriched;
      })
    );

    // Filtra para garantir que no banner SÓ passem títulos com backdrop widescreen de alta qualidade
    const finalHero = enrichedHeroItems.filter((it) => Boolean(it.tmdb?.backdropUrl));


  return finalHero.length > 0 ? finalHero : enrichedHeroItems;
}

async function getHeroCollections(items: CatalogItem[], highlights: HighlightRow[]) {
  // Keep the regular selection available for an immediate client-side expiry.
  // No franchise metadata requests run outside this one-day campaign.
  const special = isFriday13EditionActive() ? selectFriday13Movies(items).slice(0,8) : [];
  const [featuredHero,friday13Hero] = await Promise.all([
    getFeaturedHero(items,highlights),
    special.length ? getFeaturedHero(items,highlights,special) : Promise.resolve([]),
  ]);
  return {featuredHero,friday13Hero};
}

/** Expensive artwork hydration is a separate nonblocking TV request; the
 * initial TV catalog stays small and quick, even on low-end TCL devices. */
async function handleTvCardMetadataApi(url:URL, env?: unknown):Promise<Response>{
  const requests=parseTvCardKeys(url.searchParams.get("items"));
  if(!requests.length)return jsonResponse({items:[]},200,"private, max-age=60");
  const {items}=await loadCatalog(env);
  const cards=await Promise.all(requests.map(async ({id,type}):Promise<TvCardMetadata|null>=>{
    const item=findCatalogItem(items,id,type);
    if(!item||item.type!==type)return null;
    const meta=item.tmdb;
    const local=validTvRating(meta?.voteAverage);
    const live=item.tmdbId?await getTvLiteCard(item.tmdbId,type):{};
    return {id,type,genres:item.genres,...(local!==undefined?{rating:local}:{}),
      ...(meta?.backdropUrl?{backdropUrl:meta.backdropUrl}:{}),...(meta?.overview?{overview:meta.overview}:{}),
      ...(meta?.releaseYear?{year:meta.releaseYear}:{}),...live};
  }));
  return jsonResponse({items:cards.filter(Boolean)},200,"private, max-age=900");
}

async function handleTvFeaturedApi(env?: unknown):Promise<Response> {
  try {
    const {items,highlights}=await loadCatalog(env);
    const all=uniqueCatalogItems(items).filter(item=>Boolean(item.posterUrl));
    const [filmRanks,seriesRanks]=await Promise.all([getTvRankedTitles("f"),getTvRankedTitles("s")]);
    const realSelection=(type:"f"|"s",ranked:Awaited<ReturnType<typeof getTvRankedTitles>>)=>{
      const catalogByTmdb=new Map(all.filter(i=>i.type===type&&i.tmdbId).map(i=>[i.tmdbId,i] as const));
      return ranked.flatMap(meta=>{
        const item=catalogByTmdb.get(meta.id);
        return item&&meta.backdropUrl?[{id:item.id,type,title:cleanDisplayTitle(item.title),posterUrl:item.posterUrl!,
          backdropUrl:meta.backdropUrl,overview:meta.overview,year:meta.year,rating:meta.rating}]:[];
      }).slice(0,4);
    };
    const films=realSelection("f",filmRanks),series=realSelection("s",seriesRanks);
    if(films.length+series.length>=4&&series.length){
      const heroes=Array.from({length:4},(_,i)=>[films[i],series[i]]).flat().filter(Boolean);
      return jsonResponse({heroes,tvBuild:TV_APP_BUILD},200,"private, max-age=240");
    }
    const pool=all.filter(item=>item.type==="f");
    const candidates=selectTvHeroCandidates(pool,highlights,POPULAR_HD_BACKDROPS,
      TOP_BLOCKBUSTERS,18);
    const hydrated=await Promise.all(candidates.map(async item=>{
      if(item.tmdb?.backdropUrl)return item;
      // Known widescreen artwork is already approved. Only titles with a TMDB
      // identity require a remote lookup (one bounded request, no cast/videos).
      const known=Object.keys(POPULAR_HD_BACKDROPS).some(key=>
        normalizeTitle(item.title)===key || normalizeTitle(item.title).startsWith(key+" "));
      if(known||!item.tmdbId)return item;
      const cached=heroArtworkCache.get(item.id);
      const lite=cached?.expires && cached.expires>Date.now()
        ? null : await getTvHeroArt(item.tmdbId);
      const backdrop=lite?.backdropUrl || cached?.data.tmdb?.backdropUrl;
      if(!backdrop)return item;
      const tmdb={
        overview:lite?.overview||item.tmdb?.overview||"",
        voteAverage:lite?.rating??item.tmdb?.voteAverage??0,
        backdropPath:item.tmdb?.backdropPath??null,
        backdropUrl:backdrop,trailerId:item.tmdb?.trailerId??null,
        cast:item.tmdb?.cast??[],
        releaseYear:lite?.year??item.tmdb?.releaseYear??null,
      };
      const enriched={...item,tmdb};
      heroArtworkCache.set(item.id,{data:enriched,expires:Date.now()+86400000});
      return enriched;
    }));
    const fallback=selectTvFeatured(hydrated,highlights,
      POPULAR_HD_BACKDROPS,TOP_BLOCKBUSTERS,Date.now(),8);
    const heroes=[...new Map([...films,...series,...fallback].map(item=>[item.type+":"+item.id,item] as const)).values()].slice(0,8);
    return jsonResponse({heroes,tvBuild:TV_APP_BUILD},200,"private, max-age=240");
  }catch(error){
    console.error("[TvFeatured] Falha nos banners:",error);
    return jsonResponse({heroes:[],error:"Banners indisponíveis"},503);
  }
}

async function handleDestaquesApi(env?: unknown): Promise<Response> {
  try {
    const { items, highlights } = await loadCatalog(env);
    const collections = await getHeroCollections(uniqueCatalogItems(items), highlights);
    return jsonResponse({ ...collections, refreshWindowMs: HERO_ROTATION_MS }, 200, "private, max-age=60");
  } catch (error) {
    console.error("[Hero] Falha ao renovar destaques:", error);
    return jsonResponse({ error: "Destaques indisponíveis" }, 503);
  }
}

/**
 * Route Handler /api/catalogo enriquecido com backdrops em alta resolução para os destaques
 */
async function handleCatalogoApi(url: URL, env?: unknown): Promise<Response> {
  try {
    const q = url.searchParams.get("q");
    if (url.searchParams.get("suggest") === "1") {
      if (!q?.trim()) return jsonResponse({ items: [] }, 200, "private, max-age=15");
      const { items } = await loadCatalog(env);
      const suggestions = rankSearchSuggestions([...items.values()], q.slice(0, 80), 8);
      return jsonResponse({ items: suggestions }, 200, "private, max-age=15");
    }
    // Dedicated TV full library: page the actual catalog, not 26 suggestions.
    // URLs and page bounds are validated; no full JSON or stream links sent.
    if(url.searchParams.get("tv")==="library"){
      const input=url.searchParams.get("type")||"";
      if(!["f","s","a"].includes(input))
        return jsonResponse({error:"Tipo inválido"},400);
      const {items}=await loadCatalog(env);
      const genre=(url.searchParams.get("genre")||"Todos").slice(0,90);
      const ranked=await getTvRankedTitles(input as TvLibraryType,genre);
      const result=tvLibraryPage(items,input as TvLibraryType,genre,
        Number(url.searchParams.get("page")||"1"),42,ranked);
      return jsonResponse(result,200,"private, max-age=90");
    }
    // Fast TV-only feed: fixed-sized metadata payload without streams, full
    // episode trees, TMDB hydrations, or the complete desktop catalog JSON.
    if (url.searchParams.get("tv") === "1") {
      const { items, highlights } = await loadCatalog(env);
      const pool = uniqueCatalogItems(items).filter(item => Boolean(item.posterUrl));
      // The TV app gets real 16:9 movie artwork, not a stretched portrait
      // poster or eight expensive TMDB hydration calls on every app launch.
      const heroes = selectTvFeatured(pool,highlights,POPULAR_HD_BACKDROPS,
        TOP_BLOCKBUSTERS,Date.now(),8);
      const featuredIds = new Set(heroes.map(item=>item.id));
      const groups = [
        { id: "movies", title: "Filmes para assistir", type: "f" },
        { id: "series", title: "Séries para maratonar", type: "s" },
        { id: "animes", title: "Universo anime", type: "a" },
      ] as const;
      const rows = groups.map(group => ({
        ...group,
        items: pool.filter(item => item.type === group.type).slice(0, 26)
          .map(item => ({ id: item.id, type: item.type, title: cleanDisplayTitle(item.title),
            posterUrl: item.posterUrl ?? "" })),
      }));
      if (featuredIds.size) {
        rows.unshift({
          id:"featured",title:"Grandes filmes em destaque",type:"f",
          items: heroes.map(item=>({id:item.id,type:item.type,
            title:cleanDisplayTitle(item.title),posterUrl:item.posterUrl})),
        });
      }
      const hero = heroes[0] ?? null;
      return jsonResponse({ rows, heroes, hero, tvBuild: TV_APP_BUILD, refreshWindowMs: HERO_ROTATION_MS },
        200,"private, max-age=90");
    }

    const { items, highlights } = await loadCatalog(env);

    if (q) {
      const results = searchItems(items, q).slice(0, 50);
      return jsonResponse({ items: results });
    }

    const allItems = uniqueCatalogItems(items);
    const collections = await getHeroCollections(allItems, highlights);

    return jsonResponse({
      items: allItems,
      highlights,
      genres: getGenres(items),
      ...collections,
      sourceStatus: getCatalogSourceStatus(),
    });
  } catch (error) {
    console.error("Erro na API /api/catalogo:", error);
    return jsonResponse(
      { error: "Falha ao carregar o acervo do Zang Flix", details: String(error) },
      502
    );
  }
}

/**
 * Route Handler /api/item com hidratação TMDB e cache longo
 */
async function handleItemApi(url: URL, env?: unknown): Promise<Response> {
  const id = url.searchParams.get("id");
  if (!id) return jsonResponse({ error: "ID ausente" }, 400);

  const tipoParam = url.searchParams.get("tipo");
  const typeKey = tipoParam
    ? (tipoParam === "movie" || tipoParam === "f" || tipoParam === "filme")
      ? "f"
      : (tipoParam === "anime" || tipoParam === "a")
      ? "a"
      : "s"
    : null;

  const now = Date.now();
  const cacheKey = (ownedVodBase(env) ? "owned:" : "") + (typeKey ? `${typeKey}-${id}` : id);
  const cached = itemDetailsCache.get(cacheKey) || (!typeKey ? itemDetailsCache.get(id) : null);
  if (cached && cached.expires > now) {
    return jsonResponse(cached.data);
  }

  const { items } = await loadCatalog(env);
  const item = findCatalogItem(items,id,typeKey);

  if (!item) {
    if (typeKey === "a" || id.includes("-") || tipoParam === "anime") {
      try {
        const sushiAnime = await getSushiAnime(id);
        if (sushiAnime) {
          itemDetailsCache.set(cacheKey, { data: sushiAnime, expires: now + 3600000 });
          return jsonResponse(sushiAnime);
        }
      } catch {}
    }
    return jsonResponse({ error: "Item não encontrado" }, 404);
  }

  let finalItem = { ...item, streams: [...ownedSources(items,item), ...item.streams] };
  // Se ainda não carregou os streams deste item, busca instantaneamente pela letra correspondente
  if (!finalItem.id.startsWith("owned-") && (!finalItem.streams || finalItem.streams.length === 0)) {
    try {
      const streams = await getStreamsForItem(finalItem.type, finalItem.title, finalItem);
      finalItem = { ...finalItem, streams };
    } catch {
      // Ignora e continua
    }
  }

  // Anime pode aparecer como "series" no acervo Saimo. Usar somente
  // episódios com fontes reais; os números divulgados pelo TMDB não são links.
  if(finalItem.type==="s" || finalItem.type==="a"){
    const primary=await ownedSeasons(items,finalItem);
    let legacy=finalItem.seasons||[];
    if(!finalItem.id.startsWith("owned-series-") && !legacy.length){
      try{
        legacy=await getSeasonsForSeries(finalItem.title,finalItem.type==="a"?"a":"s");
        if(finalItem.type==="a"&&!legacy.length)legacy=await getSeasonsForSeries(finalItem.title,"s");
      }catch{}
    }
    finalItem={...finalItem,seasons:mergeOwnedSeasons(primary,legacy)};
  }

  if (item.tmdbId) {
    try {
      const tmdbType = item.type === "a" ? "s" : item.type;
      const tmdb = await getTmdbData(item.tmdbId, tmdbType);
      if (tmdb) {
        finalItem = { ...finalItem, title: tmdb.title || finalItem.title, tmdb };
      }
    } catch {
      // continua com os metadados existentes
    }
  }

  // Enriquecimento com AniList para animes (estúdio e formato)
  if (finalItem.type === "a") {
    try {
      const anilist = await getAniListMetadata(finalItem.title);
      if (anilist && finalItem.tmdb) {
        finalItem = {
          ...finalItem,
          tmdb: {
            ...finalItem.tmdb,
            studio: anilist.studio,
            format: anilist.format,
          },
        };
      }
    } catch {
      // continua sem AniList
    }
  }

  itemDetailsCache.set(cacheKey, { data: finalItem, expires: now + 3600000 });
  return jsonResponse(finalItem);
}

/**
 * Route Handler /api/stream (Padrão Saimo TV)
 * Redireciona 302 para stream sob demanda ou devolve JSON
 */
async function handleStreamApi(url: URL, env?: unknown): Promise<Response> {
  const tipo =
    (url.searchParams.get("tipo") || url.searchParams.get("type") || "movie").toLowerCase() === "series"
      ? "series"
      : "movie";
  let id = (url.searchParams.get("id") || "").trim();
  const s = parseInt(
    url.searchParams.get("s") ||
      url.searchParams.get("t") ||
      url.searchParams.get("temp") ||
      url.searchParams.get("temporada") ||
      "1",
    10
  );
  const e = parseInt(
    url.searchParams.get("e") ||
      url.searchParams.get("ep") ||
      url.searchParams.get("episodio") ||
      "1",
    10
  );
  const versao =
    (url.searchParams.get("versao") || url.searchParams.get("v") || "dub").toLowerCase() === "leg"
      ? "leg"
      : "dub";
  const querJson = url.searchParams.get("json") === "1";

  if (!id) {
    return jsonResponse({ error: 'Parâmetro "id" é obrigatório' }, 400);
  }

  if (id.includes(":")) {
    const partes = id.split(":");
    id = partes[0] || id;
  }

  const { items } = await loadCatalog(env);
  const item = findCatalogItem(items,id,tipo === "movie" ? "f" : "s");

  const tmdbId = item?.tmdbId || (/^\d+$/.test(id) ? Number(id) : null);
  const title = item?.title || id;

  const chosenUrl = await resolveSingleStreamRedirect({
    tipo,
    id,
    tmdbId,
    title,
    ...(item?.catalogTitle ? {catalogTitle:item.catalogTitle} : {}),
    season: s,
    episode: e,
    versao,
  });

  if (!chosenUrl) {
    return jsonResponse({ error: "Nenhum stream encontrado para este título" }, 404);
  }

  const headers = new Headers();
  headers.set("Access-Control-Allow-Origin", "*");
  headers.set("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS");
  headers.set("Cache-Control", "public, max-age=600");

  if (querJson) {
    return jsonResponse(
      {
        url: chosenUrl,
        tipo,
        id,
        temporada: tipo === "series" ? s : undefined,
        episodio: tipo === "series" ? e : undefined,
        versao,
      },
      200,
      "public, max-age=600"
    );
  }

  headers.set("Location", chosenUrl);
  return new Response(null, { status: 302, headers });
}

const RESOLVIDOS_302 = new Map<string, { final: string; expira: number }>();
const REDIRECIONADORES = ["dbonline.tech-cdn.top", "zjo.lat", "corruptx.org", "governosptx.org"];
const precisaResolver302 = (u: string) => REDIRECIONADORES.some((h) => u.includes(h));

async function resolverLegado(url: string): Promise<string | null> {
  const cached = RESOLVIDOS_302.get(url);
  if (cached && cached.expira > Date.now()) return cached.final;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 5000);
  try {
    const probe = await fetch(url, {
      method: "GET",
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
        Range: "bytes=0-1",
      },
      redirect: "follow",
      signal: ctrl.signal,
    });
    clearTimeout(timer);
    let final = probe.url;
    if (final && final !== url) {
      if (final.startsWith("http://")) {
        final = final.replace(/^http:\/\//i, "https://");
      }
      if (final.startsWith("https://")) {
        RESOLVIDOS_302.set(url, { final, expira: Date.now() + 10 * 60 * 1000 });
        return final;
      }
    }
  } catch {
    clearTimeout(timer);
  }
  return null;
}

/**
 * Route Handler /api/resolve-vod (Play-First: devolve fontes ordenadas e resolve URLs)
 */
async function handleResolveVodApi(url: URL, env?: unknown): Promise<Response> {
  // 1. Suporte ao Saimo resolve-vod por URL (resolve dbonline / hubby-dmca / workers.dev)
  const inputUrl = url.searchParams.get("url");
  if (inputUrl) {
    try {
      const probeRes = await fetch(inputUrl, {
        headers: { "User-Agent": "Mozilla/5.0", Range: "bytes=0-31" },
        redirect: "follow",
        signal: AbortSignal.timeout(5000),
      });
      return jsonResponse({ url: probeRes.url || inputUrl });
    } catch {
      return jsonResponse({ url: null });
    }
  }

  const id = url.searchParams.get("id");
  if (!id) return jsonResponse({ error: "ID ausente" }, 400);

  const tipoParam = url.searchParams.get("tipo");
  const typeKey =
    tipoParam === "movie" || tipoParam === "f" || tipoParam === "filme"
      ? "f"
      : tipoParam === "anime" || tipoParam === "a"
      ? "a"
      : "s";

  const temp = parseInt(url.searchParams.get("temp") || url.searchParams.get("s") || "1", 10);
  const ep = parseInt(url.searchParams.get("ep") || url.searchParams.get("e") || "1", 10);
  if (url.searchParams.get("primary") === "1") {
    if (!ownedVodBase(env)) return jsonResponse({sources:[]});
    const {items} = await loadCatalog(env);
    const item = findCatalogItem(items,id,typeKey);
    const primary=typeKey==="f"?ownedSources(items,item):await ownedEpisodeSources(items,item,temp,ep);
    return jsonResponse({item,sources:shortlistVodSources(primary, 3, true)});
  }

  const { items } = await loadCatalog(env);
  const numId = Number(id);
  const isNumeric = Number.isSafeInteger(numId) && numId > 0;
  const item = findCatalogItem(items,id,typeKey);

  const primary = typeKey==="f"?ownedSources(items,item):await ownedEpisodeSources(items,item,temp,ep);
  if (item?.id.startsWith("owned-")) return jsonResponse({
    id:item.id,title:item.title,tipo:typeKey==="f"?"movie":"series",sources:shortlistVodSources(primary,6,true),
  });

  const tipo =
    tipoParam === "movie" || tipoParam === "f" || (item && item.type === "f")
      ? "movie"
      : "series";

  // Resolve fontes reais híbridas (FenixFlix + RedeFlix + Catálogo Expandido)
  const effectiveTmdbId = item?.tmdbId || (isNumeric ? numId : undefined);
  const effectiveTitle = item?.title || (isNumeric ? "" : id);

  // Resolve providers, exact catalog episode and anime backup independently.
  // A slow CDN must never block the Saimo episode catalog or the other sources.
  const providersTask = resolveVodStreams({
    tipo,
    id,
    ...(effectiveTmdbId ? {tmdbId:effectiveTmdbId} : {}),
    title: effectiveTitle,
    ...(item?.catalogTitle ? {catalogTitle:item.catalogTitle} : {}),
    season: temp,
    episode: ep,
  });

  const catalogTask = (async (): Promise<StreamSource[]> => {
    if (!item) return [];
    if (item.type === "f") {
      return getStreamsForItem("f", item.title,item);
    }
    const seasons = await getSeasonsForSeries(item.title, item.type === "a" ? "a" : "s");
    const fallback = item.type === "a" && !seasons.length
      ? await getSeasonsForSeries(item.title, "s") : [];
    const epData = (seasons.length ? seasons : fallback)
      .find(season => season.seasonNumber === temp)
      ?.episodes.find(part => part.episodeNumber === ep);
    return (epData?.streams || []).map(source => ({
      ...source,
      // Explicit season/episode records outrank generic series redirects.
      priority: -250,
      name: source.name || `Episódio T${temp} E${ep}`,
    }));
  })();

  const sushiTask: Promise<StreamSource[]> = typeKey === "a"
    ? Promise.race([
        resolveSushiEpisodeStream(id, temp, ep),
        new Promise<StreamSource[]>(resolve => setTimeout(() => resolve([]), 7500)),
      ])
    : Promise.resolve([]);

  const [catalogResult, providerResult, sushiResult] = await Promise.allSettled([
    catalogTask, providersTask, sushiTask,
  ]);
  const orderedSources: StreamSource[] = [
    ...primary,
    ...(catalogResult.status === "fulfilled" ? catalogResult.value : []),
    ...(providerResult.status === "fulfilled" ? providerResult.value : []),
    ...(sushiResult.status === "fulfilled" ? sushiResult.value : []),
  ];

  // Resolução em paralelo de redirecionadores legados (dbonline, corruptx, etc.) para URLs finais https
  // Limit parallel redirect resolution to the highest-ranked independent
  // candidates, rather than probing dozens of duplicate/broken mirrors.
  const candidates = shortlistVodSources(orderedSources, 16, true);
  const finalSources = await Promise.all(
    candidates.map(async (s) => {
      if (!s?.url) return s;
      if (precisaResolver302(s.url)) {
        const finalUrl = await resolverLegado(s.url);
        if (finalUrl) {
          return {
            ...s,
            url: finalUrl,
            format: "mp4" as const,
            priority: Math.min(typeof s.priority === "number" ? s.priority : 2, 1),
          };
        }
      }
      return s;
    })
  );

  // Deduplicação estrita de URLs
  const seen = new Set<string>();
  const dedupedSources = shortlistVodSources(playableVodSources(finalSources).filter((s) => {
    if (!s?.url || seen.has(s.url)) return false;
    seen.add(s.url);
    return true;
  }), 6, true);

  return jsonResponse(
    {
      id: item?.id || id,
      title: item?.title || id,
      tmdbId: effectiveTmdbId,
      tipo,
      sources: dedupedSources,
    },
    200,
    "no-store, no-cache, must-revalidate"
  );
}

const episodiosCache = new Map<string, { data: TmdbEpisodeItem[]; expira: number }>();

/**
 * Route Handler /api/episodios (Metadados detalhados da temporada para cards estilo Saimo)
 */
async function handleEpisodiosApi(url: URL, env?: unknown): Promise<Response> {
  const serieParam = url.searchParams.get("serie") || url.searchParams.get("id");
  const tempParam =
    url.searchParams.get("temporada") ||
    url.searchParams.get("temp") ||
    url.searchParams.get("season") ||
    "1";
  const tempNum = parseInt(tempParam, 10) || 1;

  if (!serieParam) return jsonResponse([]);

  let tmdbId: number | null = /^\d+$/.test(serieParam) ? Number(serieParam) : null;
  if (!tmdbId) {
    const { items } = await loadCatalog(env);
    const norm = normalizeTitle(serieParam);
    const item =
      items.get(`s-${norm}`) ||
      items.get(serieParam) ||
      Array.from(items.values()).find(
        (i) => i.id === serieParam || normalizeTitle(i.title) === norm
      );
    if (item?.tmdbId) {
      tmdbId = item.tmdbId;
    }
  }

  if (!tmdbId) return jsonResponse([]);

  const cacheKey = `${tmdbId}:${tempNum}`;
  const now = Date.now();
  const cached = episodiosCache.get(cacheKey);
  if (cached && cached.expira > now) {
    return jsonResponse(cached.data, 200, "public, max-age=21600");
  }

  const eps = await getTmdbSeasonEpisodes(tmdbId, tempNum);
  if (eps.length > 0) {
    episodiosCache.set(cacheKey, { data: eps, expira: now + 6 * 60 * 60 * 1000 });
  }

  return jsonResponse(eps, 200, "public, max-age=21600");
}

function isBlockedTargetUrl(target: string): boolean {
  try {
    const parsed = new URL(target);
    const host = parsed.hostname.toLowerCase();
    if (
      !["http:", "https:"].includes(parsed.protocol) ||
      parsed.username || parsed.password ||
      host === "localhost" ||
      host.endsWith(".local") ||
      host.endsWith(".lovable.app") ||
      host === "127.0.0.1" ||
      host.startsWith("127.") ||
      host === "0.0.0.0" ||
      host.startsWith("10.") ||
      host.startsWith("192.168.") ||
      /^172\.(1[6-9]|2[0-9]|3[0-1])\./.test(host) ||
      host === "::1" ||
      host === "[::1]"
    ) {
      return true;
    }
    return false;
  } catch {
    return true;
  }
}

function rewriteTagUris(line: string, baseUrl: string): string {
  return line.replace(/URI=(["']?)([^"',\s]+)\1/g, (match, quote, u) => {
    if (u.includes("/api/hls-proxy")) return match;
    try {
      const abs = new URL(u, baseUrl).toString();
      const q = quote || '"';
      return `URI=${q}/api/hls-proxy?url=${encodeURIComponent(abs)}${q}`;
    } catch {
      return match;
    }
  });
}

function rewriteHlsManifest(manifestText: string, baseUrl: string): string {
  const lines = manifestText.split("\n");
  const rewritten = lines.map((line) => {
    const trimmed = line.trim();
    if (!trimmed) return line;

    if (trimmed.startsWith("#")) {
      if (trimmed.includes("URI=")) {
        return rewriteTagUris(line, baseUrl);
      }
      return line;
    }

    if (trimmed.includes("/api/hls-proxy")) return line;
    try {
      const abs = new URL(trimmed, baseUrl).toString();
      return `/api/hls-proxy?url=${encodeURIComponent(abs)}`;
    } catch {
      return line;
    }
  });
  return rewritten.join("\n");
}

/**
 * Cache e Route Handler /api/relay-resolve
 * Resolve redirect 30x de saimo-tv.pages.dev/api/stream (até 5 saltos), upgrade http->https e sniffer de HLS/MP4
 */
interface RelayResolveCache {
  data: { ok: boolean; finalUrl?: string; isHls?: boolean; contentType?: string; reason?: string };
  expires: number;
}
const relayResolveCache = new Map<string, RelayResolveCache>();

async function handleRelayResolveApi(url: URL): Promise<Response> {
  const targetUrl = url.searchParams.get("url");
  if (!targetUrl || !targetUrl.includes("saimo-tv.pages.dev/api/stream")) {
    return jsonResponse({ ok: false, error: "URL inválida ou não suportada" }, 400);
  }

  const now = Date.now();
  const cached = relayResolveCache.get(targetUrl);
  // Signed CDN URLs may expire during a movie. Allow explicit refresh after
  // stalling and keep even successful resolutions short-lived.
  if (url.searchParams.get("refresh") !== "1" && cached && cached.expires > now) {
    return jsonResponse(cached.data, 200, "no-store");
  }

  try {
    let currentUrl = targetUrl;
    let hops = 0;
    let finalUrl = targetUrl;
    let contentType = "";
    let isHls = false;
    let isBlocked = false;

    while (hops < 5) {
      hops++;
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 4000);

      try {
        const res = await fetch(currentUrl, {
          method: "GET",
          headers: {
            "User-Agent":
              "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
            Referer: "https://saimo-tv.pages.dev/",
            Accept: "*/*",
            Range: "bytes=0-1",
          },
          redirect: "manual",
          signal: ctrl.signal,
        });
        clearTimeout(timer);

        if (res.status === 403) {
          isBlocked = true;
          await res.body?.cancel();
          break;
        }

        const loc = res.headers.get("location") || res.headers.get("Location");
        if (res.status >= 300 && res.status < 400 && loc) {
          let nextUrl = loc;
          if (nextUrl.startsWith("/")) {
            nextUrl = new URL(nextUrl, currentUrl).toString();
          } else if (nextUrl.startsWith("http://")) {
            nextUrl = nextUrl.replace(/^http:\/\//i, "https://");
          }
          currentUrl = nextUrl;
          finalUrl = nextUrl;
          await res.body?.cancel();
          continue;
        }

        contentType = (res.headers.get("content-type") || "").toLowerCase();
        finalUrl = currentUrl;

        if (contentType.includes("text/html")) {
          isBlocked = true;
        }
        await res.body?.cancel();
        break;
      } catch {
        clearTimeout(timer);
        break;
      }
    }

    if (isBlocked) {
      const blockedRes = { ok: false, reason: "blocked" };
      relayResolveCache.set(targetUrl, { data: blockedRes, expires: now + 60000 });
      return jsonResponse(blockedRes, 200, "no-store");
    }

    const clean = finalUrl.split("?")[0].toLowerCase();
    if (contentType.includes("mpegurl") || clean.endsWith(".m3u8") || finalUrl.includes(".m3u8")) {
      isHls = true;
    } else if (
      contentType.includes("video/") ||
      contentType.includes("octet-stream") ||
      clean.endsWith(".mp4") ||
      finalUrl.includes(".mp4")
    ) {
      isHls = false;
    } else {
      try {
        const sniffCtrl = new AbortController();
        const sniffTimer = setTimeout(() => sniffCtrl.abort(), 2500);
        const headRes = await fetch(finalUrl, {
          method: "HEAD",
          headers: {
            "User-Agent":
              "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
            Referer: "https://saimo-tv.pages.dev/",
          },
          signal: sniffCtrl.signal,
        });
        clearTimeout(sniffTimer);
        const headCt = (headRes.headers.get("content-type") || "").toLowerCase();
        if (headCt.includes("mpegurl")) {
          isHls = true;
          contentType = headCt;
        } else if (headCt.includes("video/") || headCt.includes("octet-stream")) {
          isHls = false;
          contentType = headCt;
        }
      } catch {}
    }

    const result = {
      ok: true,
      isHls,
      finalUrl,
      contentType: contentType || (isHls ? "application/vnd.apple.mpegurl" : "video/mp4"),
    };
    relayResolveCache.set(targetUrl, { data: result, expires: now + 45_000 });
    return jsonResponse(result, 200, "no-store");
  } catch (err) {
    console.warn("[RelayResolve] Falha ao resolver origem:", err instanceof Error ? err.name : "network");
    return jsonResponse({ ok: false, reason: "blocked" }, 200, "no-store");
  }
}

/**
 * Route Handler /api/hls-proxy (Proxy HLS com reescrita completa de manifestos e streaming transparente de segmentos)
 */
async function handleHlsProxyApi(request: Request, url: URL): Promise<Response> {
  let targetUrl = url.searchParams.get("url");
  if (!targetUrl) {
    return new Response("URL ausente", { status: 400 });
  }

  // Previne encadeamento de proxy sobre proxy
  while (targetUrl.includes("/api/hls-proxy?url=") || targetUrl.includes("/api/proxy-stream?url=")) {
    try {
      const parsed = new URL(targetUrl, url.origin);
      const inner = parsed.searchParams.get("url");
      if (inner && inner !== targetUrl) {
        targetUrl = inner;
      } else {
        break;
      }
    } catch {
      break;
    }
  }

  if (!targetUrl.startsWith("http://") && !targetUrl.startsWith("https://")) {
    return new Response("URL inválida", { status: 400 });
  }

  if (isBlockedTargetUrl(targetUrl)) {
    return new Response("Acesso proibido a URLs internas", {
      status: 403,
      headers: { "Access-Control-Allow-Origin": "*" },
    });
  }

  // Preflight CORS
  if (request.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
        "Access-Control-Allow-Headers": "*",
        "Access-Control-Max-Age": "86400",
      },
    });
  }

  const clientRange = request.headers.get("range");

  // Para TV ao vivo, a playlist precisa refletir os segmentos mais recentes.
  // Não servir manifestos do cache do processo ou do CDN.

  try {
    const upstreamHeaders: Record<string, string> = {
      "User-Agent":
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
      Referer: "https://saimo-tv.pages.dev/",
      Origin: "https://saimo-tv.pages.dev",
      Accept: "*/*",
      "Accept-Language": "pt-BR,pt;q=0.9,en-US;q=0.8,en;q=0.7",
    };

    const customReferer = url.searchParams.get("referer");
    if (customReferer) {
      upstreamHeaders["Referer"] = customReferer;
      try {
        upstreamHeaders["Origin"] = new URL(customReferer).origin;
      } catch {}
    } else if (
      targetUrl.includes("sushianimes.com.br") ||
      targetUrl.includes("maximaimg.online") ||
      targetUrl.includes("pixel-sus-4k-image.com") ||
      targetUrl.includes("playsus.online")
    ) {
      upstreamHeaders["Referer"] = "https://sushianimes.com.br/";
      upstreamHeaders["Origin"] = "https://sushianimes.com.br";
    }

    const customUa = url.searchParams.get("ua") || url.searchParams.get("agente");
    if (customUa) {
      upstreamHeaders["User-Agent"] = customUa;
    }

    if (clientRange) {
      upstreamHeaders["Range"] = clientRange;
    }

    const clientAcceptEncoding = request.headers.get("accept-encoding");
    if (clientAcceptEncoding) {
      upstreamHeaders["Accept-Encoding"] = clientAcceptEncoding;
    }

    // Se for relay do Saimo TV, primeiro resolve o redirect 302 sem Range para obter a URL final real do CDN
    if (targetUrl.includes("saimo-tv.pages.dev/api/stream")) {
      const redirectCtrl = new AbortController();
      const redirectTimer = setTimeout(() => redirectCtrl.abort(), 12000);
      try {
        const redirectRes = await fetch(targetUrl, {
          method: "GET",
          headers: {
            "User-Agent": upstreamHeaders["User-Agent"],
            Referer: "https://saimo-tv.pages.dev/",
            Accept: "*/*",
          },
          redirect: "manual",
          signal: redirectCtrl.signal,
        });
        clearTimeout(redirectTimer);
        const isRedirect = redirectRes.status >= 300 && redirectRes.status < 400;
        let loc = redirectRes.headers.get("location") || redirectRes.headers.get("Location");
        if (loc) {
          if (loc.startsWith("http://")) {
            loc = loc.replace(/^http:\/\//i, "https://");
          }
          if (loc.includes("froststream") || loc.includes("cloutteam")) {
            return new Response("Upstream requer resolução direta no navegador", {
              status: 502,
              headers: { "Access-Control-Allow-Origin": "*" },
            });
          }
          targetUrl = loc;
        } else if (!redirectRes.ok && !isRedirect) {
          return new Response("Relay upstream indisponível", {
            status: 502,
            headers: { "Access-Control-Allow-Origin": "*" },
          });
        }
      } catch {
        clearTimeout(redirectTimer);
      }
    }

    if (targetUrl.includes("hermesnewone.com") && targetUrl.startsWith("http://")) {
      targetUrl = targetUrl.replace("http://", "https://");
    }

    const fetchCtrl = new AbortController();
    const fetchTimer = setTimeout(() => fetchCtrl.abort(), 12000);

    let res: Response;
    try {
      res = await fetch(targetUrl, {
        method: request.method === "HEAD" ? "HEAD" : "GET",
        headers: upstreamHeaders,
        redirect: "follow",
        signal: fetchCtrl.signal,
      });
      clearTimeout(fetchTimer);
    } catch (fetchErr) {
      clearTimeout(fetchTimer);
      console.warn(`[HlsProxy] Timeout ou falha upstream para ${targetUrl}:`, fetchErr);
      return new Response("Timeout ao conectar ao servidor upstream HLS", {
        status: 504,
        headers: { "Access-Control-Allow-Origin": "*" },
      });
    }

    // Se o upstream rejeitar Range com 416 (Accept-Ranges: none), retenta imediatamente sem Range
    if (res.status === 416 && upstreamHeaders["Range"]) {
      delete upstreamHeaders["Range"];
      const retryCtrl = new AbortController();
      const retryTimer = setTimeout(() => retryCtrl.abort(), 12000);
      try {
        res = await fetch(targetUrl, {
          method: request.method === "HEAD" ? "HEAD" : "GET",
          headers: upstreamHeaders,
          redirect: "follow",
          signal: retryCtrl.signal,
        });
        clearTimeout(retryTimer);
      } catch (retryErr) {
        clearTimeout(retryTimer);
        return new Response("Timeout na retentativa sem Range", {
          status: 504,
          headers: { "Access-Control-Allow-Origin": "*" },
        });
      }
    }

    if (!res.ok) {
      console.warn(`[HlsProxy] Upstream retornou status ${res.status} para ${targetUrl}`);
      return new Response(`Erro upstream ${res.status}`, {
        status: 502,
        headers: { "Access-Control-Allow-Origin": "*" },
      });
    }

    const rawContentType = res.headers.get("content-type") || "";
    const lowerTarget = targetUrl.toLowerCase();
    const isSegmentHint =
      Boolean(clientRange) ||
      lowerTarget.includes(".ts") ||
      lowerTarget.includes(".m4s") ||
      lowerTarget.includes(".aac") ||
      rawContentType.includes("video/mp2t") ||
      rawContentType.includes("video/mp4");

    // Se NÃO for claramente um segmento binário, tenta ler como texto de manifesto
    if (!isSegmentHint) {
      const text = await res.text();
      const trimmed = text.trim();
      if (
        trimmed.startsWith("#EXTM3U") ||
        trimmed.includes("#EXTINF") ||
        trimmed.includes("#EXT-X-STREAM-INF")
      ) {
        const finalBase = res.url || targetUrl;
        const rewritten = rewriteHlsManifest(text, finalBase);

        return new Response(rewritten, {
          status: 200,
          headers: {
            "Content-Type": "application/vnd.apple.mpegurl",
            "Access-Control-Allow-Origin": "*",
            "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
            "Access-Control-Allow-Headers": "*",
            "Cache-Control": "no-store, no-cache, must-revalidate",
          },
        });
      }

      const headers = new Headers();
      headers.set("Access-Control-Allow-Origin", "*");
      headers.set("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS");
      headers.set("Access-Control-Allow-Headers", "*");
      headers.set("Content-Type", rawContentType || "text/plain");
      return new Response(text, { status: res.status, headers });
    }

    // Segmento binário (.ts, .m4s, etc.): streaming via pipe direto com Range
    const responseHeaders = new Headers();
    responseHeaders.set("Access-Control-Allow-Origin", "*");
    responseHeaders.set("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS");
    responseHeaders.set("Access-Control-Allow-Headers", "*");
    responseHeaders.set("Cache-Control", "no-cache, no-store, must-revalidate");

    const contentType = rawContentType || "video/mp2t";
    responseHeaders.set("Content-Type", contentType);

    // No unverified Content-Length: browser receives a chunked body.

    const contentRange = res.headers.get("content-range");
    if (contentRange && res.status === 206) {
      responseHeaders.set("Content-Range", contentRange);
    }

    const acceptRanges = res.headers.get("accept-ranges") || (res.status === 206 ? "bytes" : "bytes");
    responseHeaders.set("Accept-Ranges", acceptRanges);

    return new Response(request.method === "HEAD" ? null : res.body, {
      status: res.status,
      headers: responseHeaders,
    });
  } catch (err) {
    console.error("Erro no hls-proxy:", err);
    return new Response("Erro no proxy HLS", { status: 502 });
  }
}

function resolveLiveTargetUrl(baseUrl: string, childUri: string): string {
  try {
    const parsedBase = new URL(baseUrl);
    const nested = parsedBase.searchParams.get("url");
    if (nested && !childUri.startsWith("http://") && !childUri.startsWith("https://")) {
      const nestedBase = new URL(nested);
      const resolvedChild = new URL(childUri, nestedBase).toString();
      parsedBase.searchParams.set("url", resolvedChild);
      return parsedBase.toString();
    }
  } catch {}
  try {
    return new URL(childUri, baseUrl).toString();
  } catch {
    return childUri;
  }
}

function rewriteLiveTagUris(line: string, baseUrl: string, referer?: string, ua?: string): string {
  return line.replace(/URI=(["']?)([^"',\s]+)\1/g, (match, quote, u) => {
    if (u.includes("/api/live-proxy")) return match;
    try {
      const abs = resolveLiveTargetUrl(baseUrl, u);
      const q = quote || '"';
      let target = `/api/live-proxy?url=${encodeURIComponent(abs)}`;
      if (referer) target += `&referer=${encodeURIComponent(referer)}`;
      if (ua) target += `&ua=${encodeURIComponent(ua)}`;
      return `URI=${q}${target}${q}`;
    } catch {
      return match;
    }
  });
}

function rewriteLiveHlsManifest(manifestText: string, baseUrl: string, referer?: string, ua?: string): string {
  const lines = manifestText.split("\n");
  const rewritten = lines.map((line) => {
    const trimmed = line.trim();
    if (!trimmed) return line;

    if (trimmed.startsWith("#")) {
      if (trimmed.includes("URI=")) {
        return rewriteLiveTagUris(line, baseUrl, referer, ua);
      }
      return line;
    }

    if (trimmed.includes("/api/live-proxy")) return line;
    try {
      const abs = resolveLiveTargetUrl(baseUrl, trimmed);
      let target = `/api/live-proxy?url=${encodeURIComponent(abs)}`;
      if (referer) target += `&referer=${encodeURIComponent(referer)}`;
      if (ua) target += `&ua=${encodeURIComponent(ua)}`;
      return target;
    } catch {
      return line;
    }
  });
  return rewritten.join("\n");
}

function rewriteMpdXml(mpdText: string, baseUrl: string, referer?: string, ua?: string): string {
  let effectiveBase = baseUrl;
  const baseUrlMatch = mpdText.match(/<BaseURL[^>]*>([^<]+)<\/BaseURL>/i);
  if (baseUrlMatch) {
    try {
      effectiveBase = new URL(baseUrlMatch[1].trim(), baseUrl).toString();
    } catch {}
  }
  let result = mpdText.replace(/<BaseURL[^>]*>[^<]*<\/BaseURL>/gi, "");

  result = result.replace(
    /(initialization|media|sourceURL|index)=(["'])(.*?)\2/gi,
    (match, attr, quote, val) => {
      if (!val || val.includes("/api/live-proxy")) return match;
      try {
        let absUrl: string;
        if (val.startsWith("http://") || val.startsWith("https://")) {
          absUrl = val;
        } else {
          const safeVal = val.replace(/\$([a-zA-Z0-9%_-]+)\$/g, "__TOKEN_$1__");
          const resolved = new URL(safeVal, effectiveBase).toString();
          absUrl = resolved.replace(/__TOKEN_([a-zA-Z0-9%_-]+)__/g, "$$$1$$");
        }
        let proxied = `/api/live-proxy?url=${encodeURIComponent(absUrl)}`;
        if (referer) proxied += `&referer=${encodeURIComponent(referer)}`;
        if (ua) proxied += `&ua=${encodeURIComponent(ua)}`;
        proxied = proxied.replace(/%24([a-zA-Z0-9%_-]+)%24/g, "$$$1$$");
        return `${attr}=${quote}${proxied}${quote}`;
      } catch {
        return match;
      }
    }
  );
  return result;
}

/**
 * Resolve a fonte pelo ID e pelo índice do catálogo servidor-side.
 * O cliente não envia hosts, Referer ou User-Agent arbitrários.
 * A entrega de mídia reutiliza o motor HLS/DASH/MPEGTS /api/live-proxy.
 */
async function handleTvStreamApi(request: Request, url: URL,env?:unknown): Promise<Response> {
  const id = url.searchParams.get("canal") || "";
  const source = url.searchParams.get("fonte") || "";
  if (!/^[a-z0-9-]{1,120}$/.test(id) || !/^(0|[1-9]\d{0,3})$/.test(source)) {
    return jsonResponse({ error: "Canal ou fonte inválidos" }, 400);
  }
  if (request.method !== "GET" && request.method !== "HEAD" && request.method !== "OPTIONS") {
    return jsonResponse({ error: "Método não permitido" }, 405);
  }
  const signature = url.searchParams.get("assinatura");
  if (signature !== null && !/^[a-f0-9]{8}$/.test(signature)) {
    return jsonResponse({ error: "Identificador da fonte inválido" }, 400);
  }
  const data = await loadCanais(false,env);
  const canal = data.canais.find((item) => item.id === id);
  let fonte = canal?.fontes[Number(source)];
  // A browser may have loaded a newer remote M3U than the backend cache.
  // Never return a DIFFERENT live channel after source ordering changes.
  if (signature && (!fonte || liveSourceFingerprint(fonte.url) !== signature)) {
    fonte = canal?.fontes.find(item => liveSourceFingerprint(item.url) === signature);
    if (!fonte) {
      return jsonResponse({ error: "Catálogo da TV desatualizado; tentar fonte direta" }, 409);
    }
  }
  if (!fonte) {
    return jsonResponse({ error: "Fonte não encontrada ou temporariamente indisponível" }, 404);
  }
  if(/^\/api\/owned-live\?id=\d{1,12}\.ts$/.test(fonte.url)){
    if(request.method==="OPTIONS")return new Response(null,{status:204});
    return handleOwnedLive(new Request(new URL(fonte.url,url.origin),{method:request.method,headers:request.headers,signal:request.signal}),env);
  }
  const internal = new URL("/api/live-proxy", url.origin);
  internal.searchParams.set("url", fonte.url);
  if (fonte.referer) internal.searchParams.set("referer", fonte.referer);
  if (fonte.agente) internal.searchParams.set("ua", fonte.agente);
  // An extensionless licensed stream may serve a playlist as
  // application/octet-stream. Preserve its declared format for this proxy.
  if (fonte.formato === "hls" || fonte.formato === "dash") {
    internal.searchParams.set("formato", fonte.formato);
  }
  return handleLiveProxyApi(request, internal);
}

/**
 * Route Handler /api/live-proxy (Proxy Saimo-Grade com redirects manuais, cookies, resgate 403/404 e MPD)
 */
async function handleLiveProxyApi(request: Request, url: URL): Promise<Response> {
  let targetUrl: string = url.searchParams.get("url") || "";
  if (!targetUrl) {
    return new Response("URL ausente", { status: 400 });
  }

  while (targetUrl.includes("/api/live-proxy?url=") || targetUrl.includes("/api/hls-proxy?url=")) {
    try {
      const parsed = new URL(targetUrl, url.origin);
      const inner = parsed.searchParams.get("url");
      if (inner && inner !== targetUrl) targetUrl = inner;
      else break;
    } catch {
      break;
    }
  }

  if (!targetUrl.startsWith("http://") && !targetUrl.startsWith("https://")) {
    return new Response("URL inválida", { status: 400 });
  }

  if (isBlockedTargetUrl(targetUrl)) {
    return new Response("Acesso proibido a URLs internas", {
      status: 403,
      headers: { "Access-Control-Allow-Origin": "*" },
    });
  }

  if (request.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
        "Access-Control-Allow-Headers": "*",
        "Access-Control-Max-Age": "86400",
      },
    });
  }

  const customReferer = url.searchParams.get("referer") || undefined;
  const customUa = url.searchParams.get("ua") || url.searchParams.get("agente") || undefined;
  const hint = url.searchParams.get("formato");
  const declaredPlaylistFormat = hint === "hls" || hint === "dash" ? hint : null;
  // Playlists must be fetched in full so child and key URLs can be rewritten.
  // A client Range on .m3u8 previously forced the segment code path and leaked
  // relative paths like /api/tv/tracks-v1a1/mono.m3u8 into Hls.js.
  const playlistTarget = Boolean(declaredPlaylistFormat) || isLivePlaylistTarget(targetUrl);
  const clientRange = playlistTarget ? null : request.headers.get("range");
  const vodTransfer = url.searchParams.get("vod") === "1";
  const upstreamVodRange = vodTransfer && !playlistTarget
    ? boundedVodRange(clientRange, request.method === "HEAD") : clientRange;
  if (vodTransfer && !playlistTarget && !upstreamVodRange) {
    return new Response("Range inválido", { status: 416 });
  }
  // Live media should not inherit Accept-Encoding: gzip/br from the browser.

  // Manifestos HLS variam a cada poucos segundos; servir uma versão antiga
  // pode congelar permanentemente o player ao tentar novos segmentos.

  try {
    let cdnOrigin = "";
    try {
      cdnOrigin = new URL(targetUrl).origin;
    } catch {}

    let effectiveReferer = customReferer;
    if (!effectiveReferer) {
      if (
        targetUrl.includes("sushianimes.com.br") ||
        targetUrl.includes("maximaimg.online") ||
        targetUrl.includes("pixel-sus-4k-image.com") ||
        targetUrl.includes("playsus.online")
      ) {
        effectiveReferer = "https://sushianimes.com.br/";
      } else if (
        targetUrl.includes("embedplayer2.xyz") ||
        targetUrl.includes("dadinhodetapioca.fun")
      ) {
        effectiveReferer = "https://embedplayer2.xyz/";
      }
    }

    const defaultReferer = effectiveReferer || (cdnOrigin ? `${cdnOrigin}/` : "");
    const defaultOrigin = effectiveReferer ? new URL(effectiveReferer).origin : cdnOrigin;
    const defaultUa =
      customUa ||
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

    const buildHeaders = (ref: string, orig: string, ua: string, bare?: boolean): Record<string, string> => {
      if (bare) {
        const h: Record<string, string> = { Accept: "*/*" };
        if (upstreamVodRange) h["Range"] = upstreamVodRange;
        return h;
      }
      const h: Record<string, string> = {
        "User-Agent": ua,
        Accept: "*/*",
        "Accept-Language": "pt-BR,pt;q=0.9,en-US;q=0.8,en;q=0.7",
      };
      if (ref) h["Referer"] = ref;
      if (orig) h["Origin"] = orig;
      if (upstreamVodRange) h["Range"] = upstreamVodRange;
      h["Accept-Encoding"] = "identity";
      return h;
    };

    // Função de fetch com até 15 saltos de redirect mantendo cookies e headers
    const fetchWithRedirects = async (
      headersBuilder: (currUrl: string) => Record<string, string>
    ): Promise<Response> => {
      let currentUrl = targetUrl;
      let hops = 0;
      const cookieJar = new Map<string, string>();

      while (hops < 15) {
        hops++;
        if (isBlockedTargetUrl(currentUrl)) throw new Error("Redirecionamento para endereço interno bloqueado");
        const headers = headersBuilder(currentUrl);

        if (cookieJar.size > 0) {
          const cookieStr = Array.from(cookieJar.entries())
            .map(([k, v]) => `${k}=${v}`)
            .join("; ");
          headers["Cookie"] = cookieStr;
        }

        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 8000);

        let hopRes: Response;
        try {
          hopRes = await fetch(currentUrl, {
            method: request.method === "HEAD" ? "HEAD" : "GET",
            headers,
            redirect: "manual",
            signal: ctrl.signal,
          });
          clearTimeout(timer);
        } catch (err) {
          clearTimeout(timer);
          throw err;
        }

        const rawSetCookie = hopRes.headers.get("set-cookie");
        if (rawSetCookie) {
          const parts = rawSetCookie.split(/,(?=[^;]+=[^;]+)/);
          for (const part of parts) {
            const cookiePair = part.split(";")[0]?.trim();
            if (cookiePair) {
              const eqIdx = cookiePair.indexOf("=");
              if (eqIdx > 0) {
                const k = cookiePair.slice(0, eqIdx).trim();
                const v = cookiePair.slice(eqIdx + 1).trim();
                cookieJar.set(k, v);
              }
            }
          }
        }

        if (hopRes.status >= 300 && hopRes.status < 400) {
          const loc = hopRes.headers.get("location") || hopRes.headers.get("Location");
          if (loc) {
            const next = new URL(loc, currentUrl);
            if (isBlockedTargetUrl(next.href)) throw new Error("Destino interno ou protocolo inseguro");
            if (next.hostname !== new URL(currentUrl).hostname) cookieJar.clear();
            currentUrl = next.toString();
            await hopRes.body?.cancel().catch(() => {});
            continue;
          }
        }

        return hopRes;
      }

      throw new Error("Muitos redirecionamentos (>= 15)");
    };

    // Executa fetch com retentativa de 5xx (até 2x com 300ms de pausa)
    const tryFetchWith5xxRetry = async (
      headersBuilder: (currUrl: string) => Record<string, string>
    ): Promise<Response> => {
      let attempts = 0;
      while (attempts < 3) {
        attempts++;
        try {
          const res = await fetchWithRedirects(headersBuilder);
          if (res.status >= 500 && res.status < 600 && attempts < 3) {
            await res.body?.cancel().catch(() => {});
            await new Promise((r) => setTimeout(r, 300));
            continue;
          }
          return res;
        } catch (err) {
          if (attempts >= 3) throw err;
          await new Promise((r) => setTimeout(r, 300));
        }
      }
      throw new Error("Falha após retentativas 5xx");
    };

    let res: Response | null = null;
    // The public sources that worked through Saimo but timed out on Vercel
    // (TV Câmara, Globo Bahia) did not declare Referer or User-Agent.
    // Previously ZANG invented a cross-site Origin/Referer for *every* source.
    // Start with the browser-equivalent minimal request when no identity was
    // supplied, preserving explicit catalog headers where required.
    const hasSourceIdentityHeaders = Boolean(customReferer || customUa);
    try {
      res = await tryFetchWith5xxRetry(() =>
        hasSourceIdentityHeaders
          ? buildHeaders(defaultReferer, defaultOrigin, defaultUa)
          : buildHeaders("", "", "", true)
      );
    } catch {
      // Continua para as alternativas, sem bloquear o canal.
    }

    if (!res || res.status === 403 || res.status === 404) {
      await res?.body?.cancel().catch(() => {});
      const rescueHeaders = [
        // A canonical Referer/Origin is a fallback only, not an invented default.
        () => buildHeaders(defaultReferer, defaultOrigin, defaultUa),
        // 1. Referer original sem Origin
        () => buildHeaders(defaultReferer, "", defaultUa),
        // 2. UA Android Mobile sem Referer
        () =>
          buildHeaders(
            "",
            "",
            "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36"
          ),
        // 3. UA Lavf/58.29.100 (ffmpeg - aceito por CDNs IPTV)
        () => buildHeaders("", "", "Lavf/58.29.100"),
        // 4. Sem headers extras (apenas Range)
        () => buildHeaders("", "", "", true),
      ];

      for (const getRescueHeaders of rescueHeaders) {
        try {
          const rescueRes = await tryFetchWith5xxRetry(getRescueHeaders);
          if (rescueRes.ok || rescueRes.status === 206) {
            res = rescueRes;
            break;
          }
        } catch {}
      }
    }

    if (!res) {
      return new Response("Erro upstream: falha na conexão", {
        status: 502,
        headers: { "Access-Control-Allow-Origin": "*" },
      });
    }

    // Se o upstream rejeitar Range com 416 (Accept-Ranges: none), retenta sem Range
    if (res.status === 416 && clientRange) {
      try {
        res = await tryFetchWith5xxRetry(() => {
          const h = buildHeaders(defaultReferer, defaultOrigin, defaultUa);
          delete h["Range"];
          return h;
        });
      } catch {}
    }

    // Some extensionless HLS/DASH URLs receive a Range from the browser.
    // A partial 206 manifest is not a media segment: refetch the full manifest
    // so relative child playlist, segment and key URIs can be rewritten.
    if (clientRange && res.status === 206 &&
        (isLiveHlsMime(res.headers.get("content-type") || "") ||
         (res.headers.get("content-type") || "").toLowerCase().includes("application/dash+xml"))) {
      await res.body?.cancel().catch(() => {});
      try {
        res = await tryFetchWith5xxRetry(() => {
          const h = hasSourceIdentityHeaders
            ? buildHeaders(defaultReferer, defaultOrigin, defaultUa)
            : buildHeaders("", "", "", true);
          delete h["Range"];
          return h;
        });
      } catch {
        return new Response("Falha ao obter manifesto completo da origem", {
          status: 502, headers: { "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store" },
        });
      }
    }

    if (!res.ok && res.status !== 206) {
      // Expose actionable upstream HTTP status; do not disguise a permanent 403 as 502.
      const upstreamStatus = res.status;
      const status = [401, 403, 404, 410, 429].includes(upstreamStatus) ? upstreamStatus : 502;
      return new Response("Origem retornou HTTP " + upstreamStatus, {
        status,
        headers: { "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store" },
      });
    }

    const rawContentType = (res.headers.get("content-type") || "").toLowerCase();
    const cleanTarget = targetUrl.split("?")[0].toLowerCase();

    // Rejeita páginas de erro HTML / Cloudflare Challenge
    if (rawContentType.includes("text/html")) {
      return new Response("Erro upstream html", {
        status: 502,
        headers: { "Access-Control-Allow-Origin": "*" },
      });
    }

    const declaredFormat = classifyLiveSource({
      url: targetUrl,
      ...(declaredPlaylistFormat ? { formato: declaredPlaylistFormat } : {}),
    });
    const isMpd =
      rawContentType.includes("application/dash+xml") ||
      declaredFormat === "dash";

    const isHls = !isMpd && (
      isLiveHlsMime(rawContentType) || declaredFormat === "hls"
    );

    // Content-Type takes precedence over a Range header on dynamic playlist
    // endpoints; otherwise Hls.js receives an unrewritten manifest as video.
    const isSegment = !isHls && !isMpd && (
      Boolean(clientRange) ||
      cleanTarget.endsWith(".ts") ||
      cleanTarget.endsWith(".m4s") ||
      cleanTarget.endsWith(".aac") ||
      cleanTarget.endsWith(".mp4") ||
      rawContentType.includes("video/mp2t") ||
      rawContentType.includes("video/mp4")
    );

    // Reescrita de Manifesto HLS
    if (isHls && !isSegment) {
      const text = await res.text();
      const trimmed = text.trim();
      if (
        trimmed.startsWith("#EXTM3U") ||
        trimmed.includes("#EXTINF") ||
        trimmed.includes("#EXT-X-STREAM-INF")
      ) {
        const finalBase = res.url || targetUrl;
        const rewritten = rewriteLiveHlsManifest(text, finalBase, customReferer, customUa);

        return new Response(rewritten, {
          status: 200,
          headers: {
            "Content-Type": "application/vnd.apple.mpegurl",
            "Access-Control-Allow-Origin": "*",
            "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
            "Access-Control-Allow-Headers": "*",
            "Cache-Control": "no-store, no-cache, must-revalidate",
          },
        });
      }
      // The response body was consumed by res.text(). Returning res.body
      // further below throws "Response body object should not be disturbed
      // or locked" on Node/Undici and concealed the invalid playlist.
      return new Response("Origem não retornou um manifesto HLS válido", {
        status: 502,
        headers: { "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store" },
      });
    }

    // Reescrita de Manifesto MPD / DASH
    if (isMpd && !isSegment) {
      try {
        const text = await res.text();
        if (text.includes("<MPD") || text.includes("<Period")) {
          const finalBase = res.url || targetUrl;
          const rewritten = rewriteMpdXml(text, finalBase, customReferer, customUa);
          return new Response(rewritten, {
            status: 200,
            headers: {
              "Content-Type": "application/dash+xml",
              "Access-Control-Allow-Origin": "*",
              "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
              "Access-Control-Allow-Headers": "*",
              "Cache-Control": "no-store, no-cache, must-revalidate",
            },
          });
        }
        return new Response("Origem não retornou um manifesto DASH válido", {
          status: 502,
          headers: { "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store" },
        });
      } catch (err) {
        console.warn("[LiveProxy] Falha ao reescrever manifesto MPD:", err);
        return new Response("Falha na reescrita de MPD", {
          status: 502,
          headers: { "Access-Control-Allow-Origin": "*" },
        });
      }
    }

    // For movies and episodes, avoid unbounded MP4/octet-stream pipes.
    // Live television is explicitly excluded from this rule.
    const vodMediaFile = vodTransfer && !isHls && !isMpd &&
      (/(?:video\/(?!mp2t)|application\/octet-stream)/i.test(rawContentType) ||
       /\.mp4(?:$|\?)/i.test(targetUrl));
    if (vodMediaFile && request.method !== "HEAD") {
      const length = Number(res.headers.get("content-length"));
      const valid = res.status === 206
        ? isBoundedVodReply(res, upstreamVodRange || undefined)
        : res.status === 200 && Number.isFinite(length) && length > 0 && length <= VOD_RANGE_CHUNK_BYTES;
      if (!valid) {
        await res.body?.cancel();
        return new Response("Servidor sem suporte confiável a faixas do vídeo", {
          status: 502, headers: { "Cache-Control": "no-store", "Access-Control-Allow-Origin": "*" },
        });
      }
    }

    const responseHeaders = liveMediaHeaders(res.headers, res.status, rawContentType || "video/mp2t");
    const output = request.method === "HEAD" ? null :
      (res.body && isContinuousTs(res, clientRange) ? finiteLiveBody(res.body) : res.body);
    return new Response(output, { status: res.status, headers: responseHeaders });
  } catch (err) {
    console.error("Erro no live-proxy:", err);
    return new Response("Erro no proxy de transmissão ao vivo", {
      status: 502,
      headers: { "Access-Control-Allow-Origin": "*" },
    });
  }
}

/**
 * Route Handler /api/proxy-stream (Proxy retransmissor transparente com Range, Referer e User-Agent)
 */
async function handleProxyStreamApi(request: Request, url: URL): Promise<Response> {
  let targetUrl = url.searchParams.get("url");
  if (!targetUrl) {
    return new Response("URL ausente", { status: 400 });
  }

  // Previne encadeamento de proxy sobre proxy
  while (targetUrl.includes("/api/proxy-stream?url=")) {
    try {
      const parsed = new URL(targetUrl, url.origin);
      const inner = parsed.searchParams.get("url");
      if (inner && inner !== targetUrl) {
        targetUrl = inner;
      } else {
        break;
      }
    } catch {
      break;
    }
  }

  if (!targetUrl.startsWith("http://") && !targetUrl.startsWith("https://")) {
    return new Response("URL inválida", { status: 400 });
  }

  if (isBlockedTargetUrl(targetUrl)) {
    return new Response("Acesso proibido a URLs internas", {
      status: 403,
      headers: { "Access-Control-Allow-Origin": "*" },
    });
  }

  // Preflight CORS
  if (request.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
        "Access-Control-Allow-Headers": "*",
        "Access-Control-Max-Age": "86400",
      },
    });
  }

  try {
    const upstreamHeaders: Record<string, string> = {
      "User-Agent":
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
      Referer: "https://saimo-tv.pages.dev/",
      Origin: "https://saimo-tv.pages.dev",
      Accept: "*/*",
      "Accept-Language": "pt-BR,pt;q=0.9,en-US;q=0.8,en;q=0.7",
    };

    const customReferer = url.searchParams.get("referer");
    if (customReferer) {
      upstreamHeaders["Referer"] = customReferer;
      try {
        upstreamHeaders["Origin"] = new URL(customReferer).origin;
      } catch {}
    } else if (
      targetUrl.includes("sushianimes.com.br") ||
      targetUrl.includes("maximaimg.online") ||
      targetUrl.includes("pixel-sus-4k-image.com") ||
      targetUrl.includes("playsus.online")
    ) {
      upstreamHeaders["Referer"] = "https://sushianimes.com.br/";
      upstreamHeaders["Origin"] = "https://sushianimes.com.br";
    }

    const customUa = url.searchParams.get("ua") || url.searchParams.get("agente");
    if (customUa) {
      upstreamHeaders["User-Agent"] = customUa;
    }

    const vodTransfer = url.searchParams.get("vod") === "1";
    const clientRange = request.headers.get("range");
    const upstreamVodRange = vodTransfer && !isLivePlaylistTarget(targetUrl)
      ? boundedVodRange(clientRange, request.method === "HEAD") : clientRange;
    if (vodTransfer && !isLivePlaylistTarget(targetUrl) && !upstreamVodRange) {
      return new Response("Range inválido", { status: 416 });
    }
    if (upstreamVodRange) upstreamHeaders["Range"] = upstreamVodRange;

    upstreamHeaders["Accept-Encoding"] = "identity";

    // 1. Se for o relay do Saimo TV, primeiro resolve o redirect 302 sem Range para obter a URL final real do CDN
    if (targetUrl.includes("saimo-tv.pages.dev/api/stream")) {
      const redirectCtrl = new AbortController();
      const redirectTimer = setTimeout(() => redirectCtrl.abort(), 12000);
      try {
        const redirectRes = await fetch(targetUrl, {
          method: "GET",
          headers: {
            "User-Agent": upstreamHeaders["User-Agent"],
            Referer: "https://saimo-tv.pages.dev/",
            Accept: "*/*",
          },
          redirect: "manual",
          signal: redirectCtrl.signal,
        });
        clearTimeout(redirectTimer);
        const isRedirect = redirectRes.status >= 300 && redirectRes.status < 400;
        let loc = redirectRes.headers.get("location") || redirectRes.headers.get("Location");
        if (loc) {
          if (loc.startsWith("http://")) {
            loc = loc.replace(/^http:\/\//i, "https://");
          }
          // Se o upstream redirecionou para bot challenge de datacenter (froststream / cloutteam)
          // Retorna 502 imediatamente para o player tentar o caminho direto do navegador
          if (loc.includes("froststream") || loc.includes("cloutteam")) {
            return new Response("Upstream requer resolução direta no navegador", {
              status: 502,
              headers: { "Access-Control-Allow-Origin": "*" },
            });
          }
          targetUrl = loc;
        } else if (!redirectRes.ok && !isRedirect) {
          return new Response("Relay upstream indisponível", {
            status: 502,
            headers: { "Access-Control-Allow-Origin": "*" },
          });
        }
      } catch {
        clearTimeout(redirectTimer);
        // continua
      }
    }

    // Se o CDN for hermesnewone em http://, converte para https://
    // (Na Vercel/datacenters, requisições em http puro caem no Cloudflare Bot Challenge; em https passam limpas com 206)
    if (targetUrl.includes("hermesnewone.com") && targetUrl.startsWith("http://")) {
      targetUrl = targetUrl.replace("http://", "https://");
    }

    // AbortController de 12s para receber os headers da resposta upstream
    // Não aborta o corpo depois de receber os headers para não interromper a reprodução do vídeo
    const fetchCtrl = new AbortController();
    const fetchTimer = setTimeout(() => fetchCtrl.abort(), 12000);

    let res: Response;
    try {
      res = await fetch(targetUrl, {
        method: request.method === "HEAD" ? "HEAD" : "GET",
        headers: upstreamHeaders,
        redirect: "follow",
        signal: fetchCtrl.signal,
      });
      // Headers recebidos com sucesso: cancela o timeout para permitir streaming contínuo do corpo
      clearTimeout(fetchTimer);
    } catch (fetchErr) {
      clearTimeout(fetchTimer);
      console.warn(`[ProxyStream] Timeout ou falha upstream para ${targetUrl}:`, fetchErr);
      return new Response("Timeout ao conectar ao servidor upstream de vídeo", {
        status: 504,
        headers: { "Access-Control-Allow-Origin": "*" },
      });
    }

    // Se o upstream rejeitar Range com 416 (Accept-Ranges: none), retenta imediatamente sem Range
    if (res.status === 416 && upstreamHeaders["Range"]) {
      delete upstreamHeaders["Range"];
      const retryCtrl = new AbortController();
      const retryTimer = setTimeout(() => retryCtrl.abort(), 12000);
      try {
        res = await fetch(targetUrl, {
          method: request.method === "HEAD" ? "HEAD" : "GET",
          headers: upstreamHeaders,
          redirect: "follow",
          signal: retryCtrl.signal,
        });
        clearTimeout(retryTimer);
      } catch (retryErr) {
        clearTimeout(retryTimer);
        return new Response("Timeout na retentativa sem Range", {
          status: 504,
          headers: { "Access-Control-Allow-Origin": "*" },
        });
      }
    }

    // Se o upstream retornar erro ou página não-vídeo (como Cloudflare Challenge ou erro JSON),
    // retorne 502 rápido para o player avançar imediatamente para a próxima fonte
    if (!res.ok) {
      const resContentType = res.headers.get("content-type") || "";
      if (
        res.status === 403 ||
        res.status === 404 ||
        resContentType.includes("text/html") ||
        resContentType.includes("application/json")
      ) {
        console.warn(`[ProxyStream] Upstream retornou status ${res.status} (${resContentType}) para ${targetUrl}`);
        return new Response(`Erro upstream ${res.status}`, {
          status: 502,
          headers: { "Access-Control-Allow-Origin": "*" },
        });
      }
    }

    const contentType = res.headers.get("content-type") || "video/mp4";
    if (contentType.toLowerCase().includes("text/html")) {
      return new Response("Erro upstream html", { status: 502, headers: { "Access-Control-Allow-Origin":"*" } });
    }
    const responseHeaders = liveMediaHeaders(res.headers, res.status, contentType);
    // Avoid proxying an entire movie in a single long-lived Vercel invocation.
    const vodMediaFile = vodTransfer &&
      (/(?:video\/(?!mp2t)|application\/octet-stream)/i.test(contentType) ||
        /\.mp4(?:$|\?)/i.test(targetUrl));
    if (vodMediaFile && request.method !== "HEAD") {
      const length = Number(res.headers.get("content-length"));
      const valid = res.status === 206
        ? isBoundedVodReply(res, upstreamVodRange || undefined)
        : res.status === 200 && Number.isFinite(length) && length > 0 && length <= VOD_RANGE_CHUNK_BYTES;
      if (!valid) {
        await res.body?.cancel();
        return new Response("Servidor sem suporte confiável a faixas do vídeo", {
          status: 502, headers: { "Cache-Control": "no-store", "Access-Control-Allow-Origin": "*" },
        });
      }
    }
    const output = request.method === "HEAD" ? null :
      (res.body && isContinuousTs(res, clientRange) ? finiteLiveBody(res.body) : res.body);
    return new Response(output, { status: res.status, headers: responseHeaders });
  } catch (err) {
    console.error("Erro no proxy-stream:", err);
    return new Response("Erro no proxy de vídeo", { status: 502 });
  }
}

/**
 * Route Handler /api/animes-sushi (Busca e catálogo paginado de animes)
 */
async function handleAnimesSushiApi(url: URL): Promise<Response> {
  const q = url.searchParams.get("q") || "";
  const pagina = parseInt(url.searchParams.get("pagina") || url.searchParams.get("page") || "1", 10);
  const categoria = url.searchParams.get("categoria") || url.searchParams.get("category") || "";

  if (q.trim()) {
    const items = await searchSushiAnimes(q.trim());
    return jsonResponse({
      items,
      pagina: 1,
      totalPaginas: 1,
      totalItens: items.length,
    });
  }

  const result = await getSushiCatalog(isNaN(pagina) || pagina < 1 ? 1 : pagina, categoria);
  return jsonResponse(result);
}

/**
 * Route Handler /api/anime-sushi (Ficha detalhada de um anime com temporadas e episódios)
 */
async function handleAnimeSushiApi(url: URL): Promise<Response> {
  const id = url.searchParams.get("id");
  if (!id) return jsonResponse({ error: "ID ausente" }, 400);

  const anime = await getSushiAnime(id);
  if (!anime) return jsonResponse({ error: "Anime não encontrado" }, 404);

  return jsonResponse(anime);
}

/**
 * Route Handler /api/anime-sushi/episodio (Resolução das fontes de vídeo de um episódio)
 */
async function handleAnimeSushiEpisodioApi(url: URL): Promise<Response> {
  const id = url.searchParams.get("id");
  if (!id) return jsonResponse({ error: "ID ausente" }, 400);

  const temp = parseInt(url.searchParams.get("temp") || "1", 10);
  const ep = parseInt(url.searchParams.get("ep") || "1", 10);
  const epSlug = url.searchParams.get("epSlug") || undefined;

  const sources = await resolveSushiEpisodeStream(id, isNaN(temp) ? 1 : temp, isNaN(ep) ? 1 : ep, epSlug);
  return jsonResponse({
    id,
    temp,
    ep,
    sources,
  });
}

// h3 swallows in-handler throws into a normal 500 Response with body
// {"unhandled":true,"message":"HTTPError"} — try/catch alone never fires for those.
async function normalizeCatastrophicSsrResponse(response: Response): Promise<Response> {
  if (response.status < 500) return response;
  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.includes("application/json")) return response;

  const body = await response.clone().text();
  if (!isH3SwallowedErrorBody(body)) return response;

  console.error(consumeLastCapturedError() ?? new Error(`h3 swallowed SSR error: ${body}`));
  return new Response(renderErrorPage(), {
    status: 500,
    headers: { "content-type": "text/html; charset=utf-8" },
  });
}

function isH3SwallowedErrorBody(body: string): boolean {
  try {
    const payload = JSON.parse(body) as { unhandled?: unknown; message?: unknown };
    return payload.unhandled === true && payload.message === "HTTPError";
  } catch {
    return false;
  }
}

export default {
  async fetch(request: Request, env: unknown, ctx: unknown) {
    try {
      const url = new URL(request.url);
      if (url.pathname === "/api/tv/access") return await handleTvAccess(request, env);
      const protectedTv = isTvProtectedApi(request, url);
      if (protectedTv) {
        const denied = await checkTvProtection(request, env);
        if (denied) return denied;
      }
      const dispatch = async (): Promise<Response> => {
      if (url.pathname === "/api/catalogo") {
        return await handleCatalogoApi(url, env);
      }
      if (url.pathname === "/api/tv/build") {
        return jsonResponse({version:TV_APP_BUILD,protocol:TV_APP_PROTOCOL,deployment:TV_DEPLOYMENT_ID,
          features:["tv-hero-hd","tv-stream-finite","tv-only-interface"]},
          200,"no-cache, no-store, must-revalidate");
      }
      if (url.pathname === "/api/tv/cards") {
        return await handleTvCardMetadataApi(url, env);
      }
      if (url.pathname === "/api/tv/featured") {
        return await handleTvFeaturedApi(env);
      }
      if (url.pathname === "/api/destaques") {
        return await handleDestaquesApi(env);
      }
      if (url.pathname === "/api/version") {
        return jsonResponse(APP_VERSION);
      }
      if (url.pathname === "/api/item") {
        return await handleItemApi(url, env);
      }
      if (url.pathname === "/api/qualidade") {
        if(request.method !== "GET")return jsonResponse({error:"Método inválido"},405);
        return await mediaQualityApi(url);
      }
      if (url.pathname === "/api/owned-status") {
        if (request.method !== "GET") return jsonResponse({error:"Método inválido"},405);
        return jsonResponse(url.searchParams.get("probe")==="1" ? await ownedPlaylistHealth(env) : ownedPlaylistStatus(env), 200, "no-store");
      }
      if(url.pathname==="/api/owned-episode")return handleOwnedEpisode(request,env);
      if(url.pathname==="/api/owned-live")return handleOwnedLive(request,env);
      if (url.pathname === "/api/owned-vod") {
        return await handleOwnedVod(request,env);
      }
      if (url.pathname === "/api/saimo-vod") {
        return await handleSaimoVodProxy(request, url);
      }
      if (url.pathname === "/api/stream") {
        return await handleStreamApi(url, env);
      }
      if (url.pathname === "/api/resolve-vod") {
        return await handleResolveVodApi(url, env);
      }
      if (url.pathname === "/api/episodios") {
        return await handleEpisodiosApi(url, env);
      }
      if (url.pathname === "/api/relay-resolve") {
        return await handleRelayResolveApi(url);
      }
      if (url.pathname === "/api/proxy" || url.pathname === "/api/proxy-stream") {
        return await handleLiveProxyApi(request, url);
      }
      if (url.pathname === "/api/hls-proxy") {
        return await handleHlsProxyApi(request, url);
      }
      if (url.pathname === "/api/live-format") {
        return request.method === "GET"
          ? await handleLiveFormatApi(url)
          : jsonResponse({ error: "Método inválido" }, 405);
      }
      if (url.pathname === "/api/tv/stream") {
        return await handleTvStreamApi(request, url,env);
      }
      if (url.pathname === "/api/live-proxy") {
        return await handleLiveProxyApi(request, url);
      }
      if (url.pathname === "/api/integrations/status") {
        const [vod, tv] = await Promise.allSettled([loadCatalog(env), loadCanais(false,env)]);
        const catalogState = getCatalogSourceStatus();
        const catalogCount = vod.status === "fulfilled"
          ? Array.from(vod.value.items.values()).filter((item) => !item.alias).length
          : 0;
        const channels = tv.status === "fulfilled" ? tv.value.canais : [];
        const tvActiveCount = channels.filter((ch) => ch.fontes.length > 0).length;
        const tvSourceCount = channels.reduce((count, ch) => count + ch.fontes.length, 0);
        return jsonResponse({
          status: catalogState.state === "remote" && tvActiveCount > 0 ? "operational" : "degraded",
          checkedAt: new Date().toISOString(),
          vod: { state: catalogState.state, items: catalogCount, checkedAt: catalogState.checkedAt },
          tv: {
            state: tvActiveCount > 0 ? "available" : "unavailable",
            channels: channels.length,
            withSources: tvActiveCount,
            temporarilyUnavailable: channels.length - tvActiveCount,
            sources: tvSourceCount,
          },
          note: "Uma fonte na lista pode retornar 403 ou expirar. Contagens não comprovam playback individual.",
        }, 200, "no-store");
      }
      if (url.pathname === "/api/canais") {
        const forced = url.searchParams.get("refresh") === "1";
        const data = await loadCanais(forced,env);
        const withSources = data.canais.filter((ch) => ch.fontes.length > 0).length;
        const summary = {
          total: data.canais.length,
          withSources,
          temporarilyUnavailable: data.canais.length - withSources,
          sources: data.canais.reduce((n, ch) => n + ch.fontes.length, 0),
        };
        // Archived channel names remain browsable during upstream outages.
        // The UI distinguishes these from sources confirmed as playable.
        return data.canais.length > 0
          ? jsonResponse({ ...data, summary,
              ...(withSources === 0 ? { warning: "Fontes de transmissão temporariamente indisponíveis." } : {}),
            }, 200, forced ? "no-store" : "public, max-age=120")
          : jsonResponse({ ...data, summary, error: "Nenhum catálogo de TV disponível." }, 503);
      }
      if (url.pathname === "/api/radios") {
        const data = await loadRadios();
        return jsonResponse(data, 200, "public, max-age=3600");
      }
      if (url.pathname === "/api/epg/agora") {
        const data = await getGradeAgora();
        return jsonResponse(data, 200, "public, max-age=300");
      }
      if (url.pathname === "/api/epg") {
        const canal = url.searchParams.get("canal") || "";
        const data = await getCanalEPG(canal);
        return jsonResponse(data, 200, "public, max-age=900");
      }
      if (url.pathname === "/api/jogos-gramado") {
        if (request.method !== "GET") return jsonResponse({erro:"Método inválido"},405);
        const estadio=url.searchParams.get("estadio") || "";
        const cidade=url.searchParams.get("cidade") || "";
        const pais=url.searchParams.get("pais") || "";
        // Current rain is independent from the kickoff time; accept older
        // clients' optional "inicio"/"aoVivo" arguments without requiring them.
        if (estadio.length>110 || cidade.length>100 || pais.length>32 ||
            (!estadio.trim() && !cidade.trim())) {
          return jsonResponse({erro:"Local do estádio inválido"},400);
        }
        try {
          const result=await getRegionalPitchEstimate({estadio,cidade,pais});
          return jsonResponse(result || {condicao:"indisponivel",estimado:true},
            200,"public, max-age=90, stale-while-revalidate=60");
        } catch(error) {
          console.warn("[PitchWeather] Dados regionais indisponíveis",error instanceof Error?error.name:"network");
          return jsonResponse({condicao:"indisponivel",estimado:true},200,"public, max-age=60");
        }
      }
      if (url.pathname === "/api/lineup-pessoa") {
        if(request.method!=="GET")return jsonResponse({erro:"Método inválido"},405);
        const jogo=url.searchParams.get("jogo")||"";
        const person=url.searchParams.get("pessoa")||"";
        const papel=url.searchParams.get("papel")||"player";
        if(!["player","coach"].includes(papel))return jsonResponse({erro:"Papel inválido"},400);
        try{
          const photo=await lookupMatchPersonPhoto(jogo,person,papel);
          return jsonResponse({photo},200,"public, max-age=600, stale-while-revalidate=3600");
        }catch(e){
          if(e instanceof RangeError)return jsonResponse({erro:"Identificação inválida"},400);
          return jsonResponse({photo:null},200,"public, max-age=60");
        }
      }
      if (url.pathname === "/api/lineup-foto") {
        if (request.method !== "GET") return jsonResponse({erro:"Método inválido"},405);
        return serveLineupPhoto(url.searchParams.get("u")||"");
      }
      if (url.pathname === "/api/jogos-escalacao") {
        if (request.method !== "GET") return jsonResponse({ erro: "Método inválido" }, 405);
        const jogo=url.searchParams.get("jogo") || "";
        try {
          const lineup=await getMatchLineups(jogo);
          return jsonResponse(lineup, 200, "public, max-age=30, stale-while-revalidate=15");
        } catch (error) {
          if (error instanceof RangeError) return jsonResponse({ erro: "Partida inválida" }, 400);
          console.warn("[Sports] Escalação indisponível",String(error).slice(0,180));
          return jsonResponse({ erro: "Escalação temporariamente indisponível", jogo }, 503, "no-store");
        }
      }
      if (url.pathname === "/api/jogos-placares") {
        if (request.method !== "GET") return jsonResponse({ erro: "Método inválido" }, 405);
        try {
          const date = url.searchParams.get("data") || undefined;
          const leagues = (url.searchParams.get("ligas") || "").split(",").filter(Boolean).slice(0, 20);
          const scores = await getJogosPlacares(date, leagues);
          return jsonResponse(scores, 200, "public, max-age=15, stale-while-revalidate=5");
        } catch (error) {
          if (error instanceof RangeError) {
            return jsonResponse({ erro: "Data inválida ou fora do período disponível" }, 400);
          }
          console.warn("[Sports] Falha no placar ao vivo:", error);
          return jsonResponse({ erro: "Placar temporariamente indisponível" }, 503, "no-store");
        }
      }
      if (url.pathname === "/api/jogos-hoje" || url.pathname === "/api/jogos-agenda") {
        if (request.method !== "GET") return jsonResponse({ erro: "Método inválido" }, 405);
        try {
          const dataLocal = url.searchParams.get("data") || undefined;
          const data = await getJogosHoje(dataLocal);
          return jsonResponse(data, 200, "public, max-age=45, stale-while-revalidate=20");
        } catch (error) {
          if (error instanceof RangeError) {
            return jsonResponse({ erro: "Data inválida ou fora do período disponível" }, 400);
          }
          throw error;
        }
      }
      if (url.pathname === "/api/futebol/tabela") {
        if (request.method !== "GET") return jsonResponse({ erro: "Método inválido" }, 405);
        try {
          const league = url.searchParams.get("liga") || "bra.1";
          return jsonResponse(await getLeagueStandings(league), 200, "public, max-age=300, stale-while-revalidate=300");
        } catch (error) {
          if (error instanceof RangeError) return jsonResponse({ erro: "Campeonato inválido" }, 400);
          console.warn("[Sports] Tabela indisponível:", error);
          return jsonResponse({ erro: "Tabela temporariamente indisponível. Tente novamente." }, 503);
        }
      }
      if (url.pathname === "/api/animes-sushi") {
        return await handleAnimesSushiApi(url);
      }
      if (url.pathname === "/api/anime-sushi") {
        return await handleAnimeSushiApi(url);
      }
      if (url.pathname === "/api/anime-sushi/episodio") {
        return await handleAnimeSushiEpisodioApi(url);
      }

      const handler = await getServerEntry();
      const response = await handler.fetch(request, env, ctx);
      const normalized = await normalizeCatastrophicSsrResponse(response);
      // Always revalidate TV documents, including the launch URL of already installed APKs.
      // Hashed JS/CSS assets keep their normal long-lived caching.
      if (["/tv-home", "/tv-title", "/tv-live"].includes(url.pathname) &&
          normalized.headers.get("content-type")?.includes("text/html")) {
        const headers = new Headers(normalized.headers);
        headers.set("Cache-Control", "no-store, no-cache, must-revalidate");
        return new Response(normalized.body, { status: normalized.status, statusText: normalized.statusText, headers });
      }
      return normalized;
      };
      const result = await dispatch();
      if (!protectedTv) return result;
      const headers = new Headers(result.headers);
      headers.set("Cache-Control", "private, no-store, max-age=0");
      headers.append("Vary", "Cookie, User-Agent");
      return new Response(result.body, { status: result.status, statusText: result.statusText, headers });
    } catch (error) {
      console.error(error);
      return new Response(renderErrorPage(), {
        status: 500,
        headers: { "content-type": "text/html; charset=utf-8" },
      });
    }
  },
};

