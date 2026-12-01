import type { SeasonItem } from "./types";
/** Use only actual episode numbering in the selected season. */
export function firstCatalogEpisode(season:SeasonItem|undefined):number|null {
  const numbers=(season?.episodes||[]).map(e=>e.episodeNumber).filter(n=>Number.isSafeInteger(n)&&n>0);
  return numbers.length?Math.min(...numbers):null;
}
/** A silent stall is not evidence of an invalid video, and pauses/seeks are exempt. */
export function vodPlaybackFrozen(input:{elapsedMs:number;paused:boolean;seeking:boolean;ended:boolean;visible:boolean;online:boolean}):boolean{
  return input.visible&&input.online&&!input.paused&&!input.seeking&&!input.ended&&input.elapsedMs>=18000;
}
