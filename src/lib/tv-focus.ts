/** Deterministic D-pad focus manager for the TV-only routes.
 * Uses one capture listener; never participates in the desktop/mobile UI.
 */
import { useEffect, useRef, type RefObject } from "react";
import { remoteKey } from "@/lib/tv-remote";

export type TvDirection = "ArrowLeft" | "ArrowRight" | "ArrowUp" | "ArrowDown";
export interface TvPosition { row: number; column: number }
export const TV_FOCUS_SELECTOR = "[data-tv-focus]:not([disabled])";

export function tvNextPosition(position: TvPosition, lengths: readonly number[], key: TvDirection): TvPosition {
  const row = Math.max(0, Math.min(lengths.length - 1, position.row));
  const col = Math.max(0, Math.min((lengths[row] ?? 1) - 1, position.column));
  if (key === "ArrowLeft") return { row, column: Math.max(0, col - 1) };
  if (key === "ArrowRight") return { row, column: Math.min((lengths[row] ?? 1) - 1, col + 1) };
  const next = Math.max(0, Math.min(lengths.length - 1, row + (key === "ArrowDown" ? 1 : -1)));
  return { row: next, column: Math.max(0, Math.min((lengths[next] ?? 1) - 1, col)) };
}

export function tvPersistFocus(route: string, id: string) {
  try { window.sessionStorage.setItem("zf-tv-focus:" + route, id); } catch { /* private mode */ }
}
export function tvReadFocus(route: string) {
  try { return window.sessionStorage.getItem("zf-tv-focus:" + route) ?? ""; } catch { return ""; }
}

function canFocus(el: HTMLElement) {
  if (!el.getClientRects().length || el.closest("[inert],[hidden],[aria-hidden='true']")) return false;
  return true;
}

function focusTarget(el: HTMLElement | undefined) {
  if (!el) return false;
  if(document.activeElement!==el){
    try{el.focus({preventScroll:true});}catch{el.focus();}
  }
  // Synchronous, nonanimated scroll: no queued work for repeated D-pad events.
  if(document.activeElement===el){
    try{el.scrollIntoView({behavior:"auto",block:"nearest",inline:"nearest"});}
    catch{el.scrollIntoView(false);}
  }
  return document.activeElement===el;
}

export interface TvFocusOptions {
  route: string;
  root: RefObject<HTMLElement | null>;
  onBack?: () => void;
  /** When a player is open, let it handle its own control bar. */
  playerOpen?: boolean;
}

export function useTvFocus({ route, root, onBack, playerOpen = false }: TvFocusOptions) {
  const onBackRef=useRef(onBack);
  const playerOpenRef=useRef(playerOpen);
  onBackRef.current=onBack;playerOpenRef.current=playerOpen;
  useEffect(() => {
    const container = root.current;
    if (!container) return;
    let cached:HTMLElement[]|null=null;
    const invalidate=()=>{cached=null;};
    const observer=new MutationObserver(invalidate);
    observer.observe(container,{childList:true,subtree:true,attributes:true,attributeFilter:["hidden","disabled","aria-hidden","inert","class","data-tv-row"]});
    window.addEventListener("resize",invalidate);
    const controlsFor=()=>{
      const dialog=container.querySelector<HTMLElement>('[data-tv-modal="true"]');
      if(dialog)return [...dialog.querySelectorAll<HTMLElement>(TV_FOCUS_SELECTOR)].filter(canFocus);
      return cached??(cached=[...container.querySelectorAll<HTMLElement>(TV_FOCUS_SELECTOR)].filter(canFocus));
    };
    let marked:HTMLElement|null=null;
    const mark=(el:HTMLElement|null)=>{
      if(marked===el)return;
      marked?.removeAttribute("data-tv-focused");
      marked=el;
      marked?.setAttribute("data-tv-focused","true");
    };
    const frame = requestAnimationFrame(() => {
      const remembered = tvReadFocus(route);
      const controls = controlsFor();
      const target = controls.find(el => el.dataset["tvFocus"] === remembered) ??
        controls.find(el => el.hasAttribute("data-tv-start")) ?? controls[0];
      focusTarget(target);
    });
    const remember = (ev: FocusEvent) => {
      if (ev.target instanceof HTMLElement && ev.target.dataset["tvFocus"]){
        mark(ev.target);
        if(!ev.target.closest('[data-tv-modal="true"]'))tvPersistFocus(route, ev.target.dataset["tvFocus"]!);
      }else mark(null);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.ctrlKey || event.altKey || event.metaKey) return;
      const key = remoteKey(event);
      if (key === "BrowserBack" || key === "Escape" ||
        (key === "Backspace" && !(event.target instanceof HTMLInputElement))) {
        if (!onBackRef.current) return;
        event.preventDefault(); event.stopImmediatePropagation(); onBackRef.current();
        return;
      }
      if (playerOpenRef.current) return;
      const active = document.activeElement;
      if (active instanceof HTMLInputElement && (key === "Select" || key === "Enter")) return;
      if (key === "Select" || key === "Enter") {
        if (active instanceof HTMLElement && container.contains(active)) {
          event.preventDefault(); event.stopImmediatePropagation(); if(!event.repeat)active.click();
        }
        return;
      }
      if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(key)) return;
      if (active instanceof HTMLElement && active.matches("input,textarea,[contenteditable='true']")) {
        // TV keyboard owns horizontal arrows; Down can enter the suggestions list.
        if (key !== "ArrowDown") return;
      }
      // Cached DOM rows are invalidated only by structural or visibility changes.
      const controls = controlsFor();
      if (!controls.length) return;
      if (!(active instanceof HTMLElement) || !controls.includes(active)) {
        event.preventDefault(); event.stopImmediatePropagation();
        focusTarget(controls.find(el => el.hasAttribute("data-tv-start")) ?? controls[0]);
        return;
      }
      const rows = new Map<string, HTMLElement[]>();
      for (const element of controls) {
        const name = element.closest<HTMLElement>("[data-tv-row]")?.dataset["tvRow"] ?? "header";
        if (!rows.has(name)) rows.set(name, []);
        rows.get(name)!.push(element);
      }
      // TV-only rail menu may request a precise hand-off to the banner.
      const attribute = key==="ArrowRight"?"tvRightTarget":
        key==="ArrowLeft"?"tvLeftTarget":key==="ArrowUp"?"tvUpTarget":"tvDownTarget";
      const directed=active.dataset[attribute];
      if(directed){
        const target=controls.find(el=>el.dataset["tvFocus"]===directed);
        if(target){event.preventDefault();event.stopImmediatePropagation();focusTarget(target);return;}
      }
      const groups = [...rows.values()];
      const currentRow = groups.findIndex(group => group.includes(active));
      if (currentRow < 0) return;
      const position: TvPosition = { row: currentRow, column: groups[currentRow]!.indexOf(active) };
      const next = tvNextPosition(position, groups.map(group => group.length), key as TvDirection);
      const destination = groups[next.row]?.[next.column];
      // Trap end-of-row: do not jump from a card to an unrelated menu item.
      event.preventDefault(); event.stopImmediatePropagation();
      focusTarget(destination);
    };
    container.addEventListener("focusin", remember);
    document.addEventListener("keydown", onKey, true);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();window.removeEventListener("resize",invalidate);mark(null);
      container.removeEventListener("focusin", remember);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [route, root]);
}
