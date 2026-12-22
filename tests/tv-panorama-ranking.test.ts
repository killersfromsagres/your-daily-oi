import {describe,expect,test} from "bun:test";
import {tvLibraryPage,tvLibraryScore,compareTvLibrary,type TvLibraryTile} from "../src/lib/tv-library-catalog";
import type {CatalogItem} from "../src/lib/types";
const tile=(id:string,rating?:number,voteCount?:number):TvLibraryTile=>({id,title:id,type:"f",posterUrl:"",genres:["Ação"],...(rating!==undefined?{rating}:{}),...(voteCount!==undefined?{voteCount}:{})});
describe("TV ranking com dados legítimos",()=>{
 test("classifica com nota antes de paginar e mantém todo o catálogo",()=>{
  const items=new Map<string,CatalogItem>();
  for(let i=0;i<30;i++)items.set(String(i),{id:String(i),title:"Título "+i,type:"f",streams:[],genres:["Ação"],tmdb:{overview:"",voteAverage:i===29?9:6,backdropPath:null,backdropUrl:null,trailerId:null,cast:[],releaseYear:null}});
  const first=tvLibraryPage(items,"f","Ação",1,12),second=tvLibraryPage(items,"f","Ação",2,12),third=tvLibraryPage(items,"f","Ação",3,12);
  expect(first.items[0]?.id).toBe("29");
  expect(new Set([...first.items,...second.items,...third.items].map(i=>i.id)).size).toBe(30);
 });
 test("notas ausentes ou inválidas ficam depois de notas reais, sem inventar números",()=>{
  const missing=tile("sem nota");
  expect(tvLibraryScore(missing)).toBe(-1);
  expect([missing,tile("válido",7),tile("inválido",NaN)].sort(compareTvLibrary)[0]?.id).toBe("válido");
  expect(missing.rating).toBeUndefined();expect(missing.voteCount).toBeUndefined();
 });
 test("contagem real de votos reduz a vantagem de uma única avaliação",()=>{
  expect(tvLibraryScore(tile("mil votos",8,1000))).toBeGreaterThan(tvLibraryScore(tile("um voto",10,1)));
 });
 test("empates permanecem estáveis independentemente da ordem de entrada",()=>{
  const a=tile("A",7),b=tile("B",7);
  expect([b,a].sort(compareTvLibrary).map(i=>i.id)).toEqual([a,b].sort(compareTvLibrary).map(i=>i.id));
 });
});
