import {describe,expect,test} from "bun:test";
import {firstCatalogEpisode,vodPlaybackFrozen} from "../src/lib/vod-navigation-health";
import type {SeasonItem} from "../src/lib/types";
const season=(numbers:number[])=>({seasonNumber:3,episodes:numbers.map(episodeNumber=>({seasonNumber:3,episodeNumber,streams:[]}))} as SeasonItem);
describe("catalog episode navigation and playback monitoring",()=>{
 test("starts with the first real episode, including absolute anime numbering",()=>{
  expect(firstCatalogEpisode(season([51,49,50]))).toBe(49);
  expect(firstCatalogEpisode(season([]))).toBeNull();
  expect(firstCatalogEpisode(undefined)).toBeNull();
 });
 test("only reports a sustained foreground freeze",()=>{
  const state={elapsedMs:18000,paused:false,seeking:false,ended:false,visible:true,online:true};
  expect(vodPlaybackFrozen(state)).toBe(true);
  expect(vodPlaybackFrozen({...state,elapsedMs:17999})).toBe(false);
  for(const key of ["paused","seeking","ended"] as const)expect(vodPlaybackFrozen({...state,[key]:true})).toBe(false);
  expect(vodPlaybackFrozen({...state,visible:false})).toBe(false);
  expect(vodPlaybackFrozen({...state,online:false})).toBe(false);
 });
});
