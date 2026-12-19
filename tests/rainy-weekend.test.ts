import { describe, expect, test } from "bun:test";
import {
  RAINY_WEEKEND_START, RAINY_WEEKEND_END, RAINY_WEEKEND_PICKS,
  isRainyWeekendActive, rainyWeekendNextBoundary, selectRainyWeekendMovies,
} from "../src/lib/rainy-weekend";
import type { CatalogItem } from "../src/lib/types";

const movie = (id: string, title: string, tmdbId?: number, other: Partial<CatalogItem> = {}): CatalogItem =>
  ({ id, title, type: "f", tmdbId, genres: ["Terror"], streams: [], ...other });

describe("Noites de Tempestade", () => {
  test("opens and expires only on the requested weekend in Brasilia", () => {
    expect(isRainyWeekendActive(RAINY_WEEKEND_START - 1)).toBe(false);
    expect(isRainyWeekendActive(RAINY_WEEKEND_START)).toBe(true);
    expect(isRainyWeekendActive(Date.parse("2026-12-20T23:59:59-03:00"))).toBe(true);
    expect(isRainyWeekendActive(RAINY_WEEKEND_END)).toBe(false);
    expect(isRainyWeekendActive(Date.parse("2026-12-26T22:00:00-03:00"))).toBe(false);
    expect(rainyWeekendNextBoundary(RAINY_WEEKEND_START - 1)).toBe(RAINY_WEEKEND_START);
    expect(rainyWeekendNextBoundary(RAINY_WEEKEND_START)).toBe(RAINY_WEEKEND_END);
    expect(rainyWeekendNextBoundary(RAINY_WEEKEND_END)).toBeNull();
  });

  test("preserves the four requested editions, catalog IDs and editorial order", () => {
    const wrongTurn = movie("wrong-turn-2003", "Pânico na Floresta", 9902);
    const jeepers = movie("jeepers-2", "Olhos Famintos 2", 11351);
    const hitcher = movie("hitcher-2007", "A Morte Pede Carona", 8398);
    const constantine = movie("constantine", "Constantine", 561);
    const items = [movie("remake", "Pânico na Floresta (2021)", 630586), constantine,
      movie("first", "Olhos Famintos", 8922), hitcher, wrongTurn,
      movie("original", "A Morte Pede Carona (1986)"), jeepers,
      movie("constantine-animation", "Constantine: Cidade dos Demônios", 539517)];
    expect(selectRainyWeekendMovies(items).map(entry => entry.item)).toEqual([wrongTurn, jeepers, hitcher, constantine]);
  });

  test("prefers the dated real entry over undated duplicates, excludes aliases and non-films", () => {
    const exact = movie("o-nevoeiro-2007", "O Nevoeiro", 5876, { catalogTitle: "O Nevoeiro (2007)", posterUrl: "cover" });
    const items = [movie("undated", "O Nevoeiro", 5876), exact,
      movie("alias", "O Nevoeiro", 5876, { alias: true }),
      movie("series", "Constantine", 561, { type: "s" })];
    expect(selectRainyWeekendMovies(items).map(entry => entry.item)).toEqual([exact]);
  });

  test("does not invent routes or use the wrong year when the TMDB ID is missing", () => {
    const correct = movie("actual-route", "A Morte Pede Carona (2007)");
    const items = [movie("wrong-year", "A Morte Pede Carona (1986)"), correct,
      movie("no-year", "Pânico na Floresta"), movie("wrong-id", "Constantine (2005)", 539517)];
    expect(selectRainyWeekendMovies(items).map(entry => entry.item)).toEqual([correct]);
    expect(selectRainyWeekendMovies([])).toEqual([]);
    expect(new Set(RAINY_WEEKEND_PICKS.map(pick => pick.tmdbId)).size).toBe(RAINY_WEEKEND_PICKS.length);
  });
});
