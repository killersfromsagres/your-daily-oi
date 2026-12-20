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
  if (getComputedStyle(el).visibility === "hidden") return false;
  return true;
}

function focusTarget(el: HTMLElement | undefined) {
  if (!el) return false;
  if(document.activeElement===el)return true;
  try{el.focus({preventScroll:true});}catch{el.focus();}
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
    let remembered = tvReadFocus(route);
    let pendingRestore = true;
    let restoring = false;
    let frame = 0;
    let marked:HTMLElement|null=null;
    const mark=(el:HTMLElement|null)=>{
      if(marked===el)return;
      marked?.removeAttribute("data-tv-focused");
      marked=el;
      marked?.setAttribute("data-tv-focused","true");
    };
    const controlsFor=()=>{
      const dialog=container.querySelector<HTMLElement>('[data-tv-modal="true"]');
      if(dialog)return [...dialog.querySelectorAll<HTMLElement>(TV_FOCUS_SELECTOR)].filter(canFocus);
      return cached??(cached=[...container.querySelectorAll<HTMLElement>(TV_FOCUS_SELECTOR)].filter(canFocus));
    };
    const initial=(controls:HTMLElement[])=>controls.find(el=>el.hasAttribute("data-tv-start"))??controls[0];
    const restore=()=>{
      frame=0;
      if(playerOpenRef.current)return;
      const controls=controlsFor();
      const active=document.activeElement;
      if(!controls.length)return;
      const modal=container.querySelector('[data-tv-modal="true"]');
      const target=!modal&&pendingRestore?(remembered?controls.find(el=>el.dataset["tvFocus"]===remembered):controls.find(el=>el.hasAttribute("data-tv-start"))):undefined;
      if(target){pendingRestore=false;focusTarget(target);mark(target);return;}
      // Keep the remembered card until async shelves/episodes arrive; never
      // overwrite it with a temporary menu or loading-state focus.
      if(active instanceof HTMLElement&&controls.includes(active)){mark(active);return;}
      if(active instanceof HTMLElement&&container.contains(active)&&active.matches("video,iframe"))return;
      restoring=true;focusTarget(initial(controls));restoring=false;
    };
    const invalidate=()=>{
      cached=null;
      if(!frame)frame=requestAnimationFrame(restore);
    };
    const observer=new MutationObserver(invalidate);
    observer.observe(container,{childList:true,subtree:true,attributes:true,attributeFilter:["hidden","disabled","aria-hidden","inert","class","data-tv-row"]});
    window.addEventListener("resize",invalidate);
    frame=requestAnimationFrame(restore);
    const remember = (ev: FocusEvent) => {
      const node=ev.target;
      if (node instanceof HTMLElement && node.dataset["tvFocus"]){
        mark(node);
        if(!restoring&&!node.closest('[data-tv-modal="true"]')){
          pendingRestore=false;
          remembered=node.dataset["tvFocus"];
          // Temporary search/dialog controls do not replace the last catalog item.
          if(!node.closest(".zf-tenfoot-search"))tvPersistFocus(route, remembered);
        }
      }else mark(null);
    };
    const loseFocus=(ev:FocusEvent)=>{
      if(ev.target===marked)mark(null);
    };
    const pointer=()=>{pendingRestore=false;};
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.ctrlKey || event.altKey || event.metaKey) return;
      const key = remoteKey(event);
      const active = document.activeElement;
      const editable=active instanceof HTMLElement&&active.matches("input,textarea,[contenteditable='true']");
      if (key === "BrowserBack" || key === "Escape" || (key === "Backspace" && !editable)) {
        if (!onBackRef.current) return;
        pendingRestore=false;
        event.preventDefault(); event.stopImmediatePropagation(); onBackRef.current();
        return;
      }
      if (playerOpenRef.current) return;
      if (editable && (key === "Select" || key === "Enter")) return;
      if (key === "Select" || key === "Enter") {
        if (active instanceof HTMLElement && container.contains(active) && active.hasAttribute("data-tv-focus")) {
          pendingRestore=false;
          event.preventDefault(); event.stopImmediatePropagation(); if(!event.repeat&&!active.hasAttribute("disabled"))active.click();
        }
        return;
      }
      if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(key)) return;
      if (editable && (key==="ArrowLeft"||key==="ArrowRight")) return;
      pendingRestore=false;
      const controls = controlsFor();
      if (!controls.length) return;
      event.preventDefault(); event.stopImmediatePropagation();
      if (!(active instanceof HTMLElement) || !controls.includes(active)) {
        focusTarget(initial(controls));return;
      }
      const targetId=(id:string|undefined)=>controls.find(el=>id&&el.dataset["tvFocus"]===id);
      const attribute = key==="ArrowRight"?"tvRightTarget":key==="ArrowLeft"?"tvLeftTarget":key==="ArrowUp"?"tvUpTarget":"tvDownTarget";
      const directed=targetId(active.dataset[attribute]);
      if(directed){focusTarget(directed);return;}
      const rail=container.querySelector(".zf-tv-sidemenu");
      const isMenu=(el:HTMLElement)=>!!rail?.contains(el);
      const menu=controls.filter(isMenu);
      const inMenu=isMenu(active);
      const portrait=window.innerWidth<=650&&window.innerHeight>window.innerWidth;
      const selectedMenu=menu.find(el=>el.getAttribute("aria-pressed")==="true")??menu.find(el=>el.hasAttribute("data-tv-start"))??menu[0];
      const main=controls.filter(el=>!isMenu(el));
      if(inMenu){
        if(!portrait&&key==="ArrowRight"||portrait&&key==="ArrowUp"){
          focusTarget(targetId("hero-play")??main[0]);return;
        }
        if((!portrait&&(key==="ArrowUp"||key==="ArrowDown"))||(portrait&&(key==="ArrowLeft"||key==="ArrowRight"))){
          const i=menu.indexOf(active)+(key==="ArrowUp"||key==="ArrowLeft"?-1:1);
          focusTarget(menu[Math.max(0,Math.min(menu.length-1,i))]);
        }
        return;
      }
      const rows = new Map<string, HTMLElement[]>();
      for (const element of main) {
        const name = element.closest<HTMLElement>("[data-tv-row]")?.dataset["tvRow"] ?? "header";
        if (!rows.has(name)) rows.set(name, []);
        rows.get(name)!.push(element);
      }
      const groups = [...rows.values()];
      const currentRow = groups.findIndex(group => group.includes(active));
      if (currentRow < 0) return;
      const group=groups[currentRow]!;
      const column=group.indexOf(active);
      if(key==="ArrowLeft"||key==="ArrowRight"){
        if(key==="ArrowLeft"&&column===0&&menu.length&&!portrait){focusTarget(selectedMenu);return;}
        focusTarget(group[Math.max(0,Math.min(group.length-1,column+(key==="ArrowRight"?1:-1)))]);return;
      }
      const next=groups[currentRow+(key==="ArrowDown"?1:-1)];
      if(!next){if(portrait&&key==="ArrowDown"&&menu.length)focusTarget(selectedMenu);return;}
      // Adjacent rows can have different card widths, or independent scroll
      // positions. Prefer the nearest horizontal screen position, not index.
      const rect=active.getBoundingClientRect();
      const center=rect.left+rect.width/2;
      let destination=next[0],distance=Infinity;
      for(const candidate of next){
        const r=candidate.getBoundingClientRect();
        const d=Math.abs(r.left+r.width/2-center);
        if(d<distance){destination=candidate;distance=d;}
      }
      focusTarget(destination);
    };
    container.addEventListener("focusin", remember);
    container.addEventListener("focusout", loseFocus);
    container.addEventListener("pointerdown",pointer,true);
    document.addEventListener("keydown", onKey, true);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();window.removeEventListener("resize",invalidate);mark(null);
      container.removeEventListener("focusin", remember);
      container.removeEventListener("focusout",loseFocus);
      container.removeEventListener("pointerdown",pointer,true);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [route, root]);
}
