"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { TouchEvent } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { ArrowLeft, ArrowRight, Bookmark, Check, CloudRain, Play } from "lucide-react";
import type { CatalogItem } from "@/lib/types";
import { horrorSpotlightWindow, horrorSpotlightNext } from "@/lib/horror-spotlight";
import { isRainyWeekendActive, rainyWeekendNextBoundary, selectRainyWeekendMovies } from "@/lib/rainy-weekend";
import type { RainyWeekendMovie } from "@/lib/rainy-weekend";

interface Props {
  items: readonly CatalogItem[];
  savedIds: ReadonlySet<string>;
  onToggleSaved: (id: string) => void;
}

function useRainyWeekend() {
  const [active, setActive] = useState(false);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const sync = () => {
      if (timer) clearTimeout(timer);
      const now = Date.now();
      setActive(isRainyWeekendActive(now));
      const boundary = rainyWeekendNextBoundary(now);
      if (boundary !== null) timer = setTimeout(sync, Math.min(2147483647, Math.max(1, boundary - now + 20)));
    };
    sync();
    document.addEventListener("visibilitychange", sync);
    window.addEventListener("pageshow", sync);
    window.addEventListener("focus", sync);
    return () => {
      if (timer) clearTimeout(timer);
      document.removeEventListener("visibilitychange", sync);
      window.removeEventListener("pageshow", sync);
      window.removeEventListener("focus", sync);
    };
  }, []);
  return active;
}

export function RainyWeekend({ items, savedIds, onToggleSaved }: Props) {
  const active = useRainyWeekend();
  const movies = useMemo(() => active ? selectRainyWeekendMovies(items) : [], [active, items]);
  if (!movies.length) return null;
  return <RainyWeekendShelf movies={movies} savedIds={savedIds} onToggleSaved={onToggleSaved} />;
}

function RainyWeekendShelf({ movies, savedIds, onToggleSaved }: {
  movies: RainyWeekendMovie[];
  savedIds: ReadonlySet<string>;
  onToggleSaved: (id: string) => void;
}) {
  const navigate = useNavigate();
  const [selectedId, setSelectedId] = useState("");
  const [animated, setAnimated] = useState(false);
  const section = useRef<HTMLElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const gesture = useRef<{ x: number; y: number } | null>(null);
  const ignoreClickUntil = useRef(0);
  const selectedIndex = Math.max(0, movies.findIndex(movie => movie.item.id === selectedId));
  const selected = movies[selectedIndex];
  const visible = horrorSpotlightWindow(movies, selectedIndex);
  useEffect(() => {
    // One compositor-only rain layer, active only when the shelf is visible.
    let inView = false;
    const sync = () => setAnimated(inView && !document.hidden);
    const observer = typeof IntersectionObserver !== "undefined"
      ? new IntersectionObserver(entries => { inView = entries.some(entry => entry.isIntersecting); sync(); }, {threshold: 0.08})
      : null;
    if (section.current) observer?.observe(section.current);
    document.addEventListener("visibilitychange", sync);
    return () => { observer?.disconnect(); document.removeEventListener("visibilitychange", sync); };
  }, []);

  const select = useCallback((index: number) => {
    if (movies[index]) setSelectedId(movies[index].item.id);
  }, [movies]);

  const step = (direction: -1 | 1) => select(horrorSpotlightNext(selectedIndex, direction, movies.length));
  const onTouchStart = (event: TouchEvent<HTMLDivElement>) => {
    if (event.touches.length !== 1) { gesture.current = null; return; }
    const touch = event.touches[0];
    gesture.current = { x: touch.clientX, y: touch.clientY };
  };
  const onTouchEnd = (event: TouchEvent<HTMLDivElement>) => {
    const start = gesture.current;
    gesture.current = null;
    const touch = event.changedTouches[0];
    if (!start || !touch || event.touches.length) return;
    const dx = touch.clientX - start.x;
    const dy = touch.clientY - start.y;
    if (Math.abs(dx) > 42 && Math.abs(dx) > Math.abs(dy) * 1.3) {
      ignoreClickUntil.current = Date.now() + 420;
      step(dx < 0 ? 1 : -1);
    }
  };

  if (!selected) return null;
  const { item, pick } = selected;
  const saved = savedIds.has(item.id);

  // Use the existing film artwork as atmosphere; no extra API requests.
  const ambient = posterCandidates(item)[0] || item.tmdb?.backdropUrl
    ?.replace(/(image\.tmdb\.org\/t\/p\/)(?:original|w1280)\//, "$1w780/");

  return (
    <section ref={section} className="zf-rain-weekend" aria-labelledby="zf-rain-weekend-title"
      data-animated={animated ? "true" : "false"}>
      <div className="zf-rain-ambient" aria-hidden="true">
        {ambient && <img key={ambient} src={ambient} alt="" loading="lazy" decoding="async" fetchPriority="low"/>}
      </div>
      <div className="zf-rain-veil" aria-hidden="true"/>
      <div className="zf-rain-streaks" aria-hidden="true"/>
      <div className="zf-rain-content">
        <header className="zf-rain-heading">
          <div className="zf-rain-heading-copy">
            <p className="zf-rain-kicker"><CloudRain size={17} strokeWidth={1.7} aria-hidden="true"/> ESPECIAL DE FIM DE SEMANA</p>
            <h2 id="zf-rain-weekend-title">Noites de <span>Tempestade</span></h2>
            <p className="zf-rain-intro">Chuva lá fora. Terror na tela.</p>
          </div>
          <span className="zf-rain-date">19 — 20 DEZ <span>·</span> {movies.length} FILMES</span>
        </header>

        <div className="zf-rain-layout">
          <div className="zf-rain-feature">
            <div className="zf-rain-feature-copy" aria-live="polite" aria-atomic="true">
              <p className="zf-rain-mood"><span aria-hidden="true"/> {pick.mood} <span className="zf-rain-mood-divider" aria-hidden="true"/> {pick.year}</p>
              <h3>{pick.title}</h3>
              <p className="zf-rain-description">{pick.atmosphere}</p>
            </div>
            <div className="zf-rain-actions">
              <Link to="/filme/$id" params={{ id: item.id }} preload={false} className="zf-rain-watch">
                <Play size={19} fill="currentColor" strokeWidth={1.8} aria-hidden="true" /> Ver filme
              </Link>
              <button type="button" className="zf-rain-save" aria-pressed={saved}
                aria-label={saved ? "Remover " + pick.title + " da minha lista" : "Adicionar " + pick.title + " à minha lista"}
                onClick={() => onToggleSaved(item.id)}>
                {saved ? <Check size={21} aria-hidden="true"/> : <Bookmark size={21} aria-hidden="true"/>}
              </button>
            </div>
          </div>

          <div className="zf-rain-gallery" role="region" aria-roledescription="carrossel" aria-label="Filmes do especial">
            <div ref={stage} className="zf-rain-stage" data-single={movies.length === 1 ? "true" : "false"}
              onTouchStart={onTouchStart} onTouchEnd={onTouchEnd} onTouchCancel={() => { gesture.current = null; }}
              onKeyDown={event => {
                if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
                if (movies.length < 2) return;
                event.preventDefault();
                event.stopPropagation();
                step(event.key === "ArrowRight" ? 1 : -1);
                requestAnimationFrame(() => stage.current?.querySelector<HTMLButtonElement>('[data-offset="0"]')?.focus({ preventScroll: true }));
              }}>
              <div className="zf-rain-stage-glow" aria-hidden="true"/>
              {visible.map(({ item: movie, index, offset }) => (
                <button type="button" key={movie.item.id} className="zf-rain-poster"
                  data-offset={offset} aria-current={offset === 0 ? "true" : undefined}
                  aria-label={offset === 0 ? "Ver filme " + movie.pick.title : "Selecionar " + movie.pick.title}
                  onClick={() => {
                    if (Date.now() < ignoreClickUntil.current) return;
                    if (offset === 0) void navigate({ to: "/filme/$id", params: { id: movie.item.id } });
                    else select(index);
                  }}>
                  <span className="zf-rain-poster-face">
                    <RainyPoster key={movie.item.id + (movie.item.posterUrl || "")} movie={movie}/>
                    <span className="zf-rain-poster-glass" aria-hidden="true"/>
                  </span>
                </button>
              ))}
            </div>
            <div className="zf-rain-navigation">
              <button className="zf-rain-arrow" type="button" disabled={movies.length < 2} aria-label="Filme anterior" onClick={() => step(-1)}>
                <ArrowLeft size={19} strokeWidth={1.8} aria-hidden="true"/>
              </button>
              <div className="zf-rain-progress" aria-label={`Filme ${selectedIndex + 1} de ${movies.length}`}>
                <span className="zf-rain-progress-count">{String(selectedIndex + 1).padStart(2, "0")}</span>
                <div className="zf-rain-progress-steps" aria-hidden="true">
                  {movies.map((movie, index) => <span key={movie.item.id}
                    className="zf-rain-dot" data-current={selectedIndex === index ? "true" : "false"} />)}
                </div>
                <span className="zf-rain-progress-total">{String(movies.length).padStart(2, "0")}</span>
              </div>
              <button className="zf-rain-arrow" type="button" disabled={movies.length < 2} aria-label="Próximo filme" onClick={() => step(1)}>
                <ArrowRight size={19} strokeWidth={1.8} aria-hidden="true"/>
              </button>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

function posterCandidates(item: CatalogItem): string[] {
  const path = item.tmdb?.posterPath || item.posterPath;
  const alternative = path ? (path.startsWith("http") ? path : "https://image.tmdb.org/t/p/w342/" + path.replace(/^\//, "")) : "";
  const compact = item.posterUrl?.replace(/(image\.tmdb\.org\/t\/p\/)w500\//, "$1w342/");
  return [...new Set([compact, alternative, item.posterUrl].filter((value): value is string => Boolean(value)))];
}

function RainyPoster({ movie }: { movie: RainyWeekendMovie }) {
  const [attempt, setAttempt] = useState(0);
  const source = posterCandidates(movie.item)[attempt];
  return source
    ? <img src={source} alt="" width={342} height={513} loading="lazy" decoding="async"
        fetchPriority="low" draggable={false} onError={() => setAttempt(value => value + 1)} />
    : <span className="zf-rain-poster-fallback"><CloudRain size={34} strokeWidth={1.2} aria-hidden="true"/>{movie.pick.title}<small>{movie.pick.year}</small></span>;
}
