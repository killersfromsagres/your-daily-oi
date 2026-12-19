import type { CatalogItem } from "./types";

// One editorial event, in Brasília time. It does not change the rest of the home page.
export const RAINY_WEEKEND_START = Date.parse("2026-12-19T00:00:00-03:00");
export const RAINY_WEEKEND_END = Date.parse("2026-12-21T00:00:00-03:00");

export function isRainyWeekendActive(now = Date.now()): boolean {
  return Number.isFinite(now) && now >= RAINY_WEEKEND_START && now < RAINY_WEEKEND_END;
}

export function rainyWeekendNextBoundary(now: number): number | null {
  if (!Number.isFinite(now)) return null;
  if (now < RAINY_WEEKEND_START) return RAINY_WEEKEND_START;
  return now < RAINY_WEEKEND_END ? RAINY_WEEKEND_END : null;
}

export interface RainyWeekendPick {
  tmdbId: number;
  title: string;
  year: number;
  mood: string;
  atmosphere: string;
  aliases?: readonly string[];
}

// Verified against the ZANG FLIX catalog archive. Match by edition, not substring.
export const RAINY_WEEKEND_PICKS: readonly RainyWeekendPick[] = [
  { tmdbId: 9902, title: "Pânico na Floresta", year: 2003, mood: "Terror de sobrevivência",
    atmosphere: "Uma viagem por uma estrada isolada se transforma em uma luta desesperada pela sobrevivência.", aliases: ["Wrong Turn", "Pânico na Floresta 1"] },
  { tmdbId: 11351, title: "Olhos Famintos 2", year: 2003, mood: "Terror sobrenatural",
    atmosphere: "Uma ameaça sobrenatural encurrala um grupo de estudantes longe de qualquer ajuda.", aliases: ["Jeepers Creepers 2"] },
  { tmdbId: 8398, title: "A Morte Pede Carona", year: 2007, mood: "Terror de estrada",
    atmosphere: "Uma carona no meio da viagem dá início a uma perseguição aterrorizante.", aliases: ["The Hitcher"] },
  { tmdbId: 561, title: "Constantine", year: 2005, mood: "Fantasia sombria",
    atmosphere: "Entre a cidade escura e o sobrenatural, um homem enfrenta forças que não deveriam existir." },
  { tmdbId: 5876, title: "O Nevoeiro", year: 2007, mood: "Terror e isolamento",
    atmosphere: "Após uma tempestade, uma névoa misteriosa transforma um supermercado em um refúgio precário.", aliases: ["The Mist"] },
  { tmdbId: 2832, title: "Identidade", year: 2003, mood: "Suspense psicológico",
    atmosphere: "Uma tempestade reúne desconhecidos em um motel isolado. Ninguém parece estar seguro.", aliases: ["Identity"] },
  { tmdbId: 14459, title: "Aviso de Tempestade", year: 2007, mood: "Terror de sobrevivência",
    atmosphere: "Perdidos em meio ao mau tempo, um casal encontra um abrigo muito mais perigoso que a tempestade.", aliases: ["Storm Warning"] },
  { tmdbId: 2671, title: "O Chamado", year: 2002, mood: "Terror sobrenatural",
    atmosphere: "Uma fita misteriosa, paisagens cinzentas e uma atmosfera que combina com uma noite de chuva.", aliases: ["The Ring"] },
  { tmdbId: 397243, title: "A Autópsia", year: 2016, mood: "Mistério sobrenatural",
    atmosphere: "Uma investigação em um necrotério fechado revela segredos cada vez mais perturbadores.", aliases: ["The Autopsy of Jane Doe"] },
  { tmdbId: 3021, title: "1408", year: 2007, mood: "Terror psicológico",
    atmosphere: "Um quarto de hotel aparentemente comum se torna uma armadilha para um escritor cético." },
  { tmdbId: 588, title: "Terror em Silent Hill", year: 2006, mood: "Terror sobrenatural",
    atmosphere: "Uma cidade coberta de névoa esconde uma realidade inquietante além das ruas vazias.", aliases: ["Silent Hill"] },
  { tmdbId: 433808, title: "O Ritual", year: 2017, mood: "Terror na floresta",
    atmosphere: "Uma caminhada por uma floresta remota leva um grupo de amigos a um encontro sinistro.", aliases: ["The Ritual"] },
];

export interface RainyWeekendMovie {
  pick: RainyWeekendPick;
  item: CatalogItem;
}

function normalizeTitle(title: string): string {
  let value = title;
  try { value = decodeURIComponent(value); } catch { /* Original catalog text. */ }
  return value.normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .replace(/\s*\(\d{4}\)\s*$/, "").toLowerCase()
    .replace(/[^a-z0-9]+/g, " ").trim();
}

function editionYear(item: CatalogItem): number | null {
  return item.tmdb?.releaseYear || Number((item.catalogTitle || item.title).match(/\((\d{4})\)\s*$/)?.[1]) || null;
}

/** Only real catalog items; preserve route IDs, artwork and their existing playback flow. */
export function selectRainyWeekendMovies(items: readonly CatalogItem[]): RainyWeekendMovie[] {
  const wanted = new Set(RAINY_WEEKEND_PICKS.map(pick => pick.tmdbId));
  const byTmdb = new Map<number, CatalogItem>();
  const withoutTmdb = new Map<string, CatalogItem>();
  for (const item of items) {
    if (item.type !== "f" || item.alias) continue;
    if (item.tmdbId && wanted.has(item.tmdbId)) {
      const previous = byTmdb.get(item.tmdbId);
      // Prefer an explicitly dated edition and a valid cover, not an undated duplicate.
      const score = (movie: CatalogItem) =>
        (editionYear(movie) ? 2 : 0) + (movie.posterUrl || movie.posterPath ? 1 : 0);
      if (!previous || score(item) > score(previous)) byTmdb.set(item.tmdbId, item);
    } else if (!item.tmdbId) {
      const year = editionYear(item);
      if (!year) continue;
      const key = year + ":" + normalizeTitle(item.catalogTitle || item.title);
      const previous = withoutTmdb.get(key);
      if (!previous || (!previous.posterUrl && item.posterUrl)) withoutTmdb.set(key, item);
    }
  }
  const used = new Set<string>();
  return RAINY_WEEKEND_PICKS.flatMap(pick => {
    const exact = byTmdb.get(pick.tmdbId);
    const item = exact || [pick.title, ...(pick.aliases || [])]
      .map(title => withoutTmdb.get(pick.year + ":" + normalizeTitle(title))).find(Boolean);
    if (!item || used.has(item.id)) return [];
    used.add(item.id);
    return [{ pick, item }];
  });
}
