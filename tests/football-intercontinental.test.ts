import {describe,expect,test} from "bun:test";
import {LIGAS_FUTEBOL,parseESPNFixture} from "../src/lib/jogos-match";
import {sportsDbToFixture,mergeProviderFixtures} from "../src/lib/football-backup";
import {verifiedIntercontinentalFixtures} from "../src/lib/football-intercontinental";
import {verifiedBroadcastEvidence} from "../src/lib/broadcast-verified";
import {homeFootballMatches} from "../src/lib/football-home-selection";
import {mergeFootballScores} from "../src/lib/football-ranking";
import {resolveBroadcast} from "../src/lib/broadcast-resolution";
const day="2026-12-09",id="fifa.intercontinental_cup",now=Date.parse(day+"T11:15:00Z");
describe("FIFA Intercontinental Cup",()=>{
 test("registers competition and a verified date-scoped fallback",()=>{
  expect(LIGAS_FUTEBOL.some(l=>l.id===id)).toBe(true);
  expect(verifiedIntercontinentalFixtures("2026-12-10")).toEqual([]);
  const g=verifiedIntercontinentalFixtures(day)[0]!;
  expect(g.horarioLocal).toBe("14:00");expect(g.placarCasa).toBeNull();
  expect(verifiedBroadcastEvidence(g)?.names).toContain("CazéTV");
  expect(verifiedBroadcastEvidence({...g,casa:"SE Palmeiras",fora:"Deportivo Toluca FC"})?.names).toContain("ge TV");
 });
 test("normalizes SportsDB and deduplicates reversed team order with correct scores",()=>{
  const g=verifiedIntercontinentalFixtures(day)[0]!;
  const backup=sportsDbToFixture({idEvent:"123456",strTimestamp:"2026-12-09T17:00:00Z",strHomeTeam:"Toluca FC",strAwayTeam:"Palmeiras",strLeague:"FIFA Intercontinental Cup",idLeague:"123",strStatus:"Finished",intHomeScore:1,intAwayScore:2},day)!;
  expect(backup.ligaId).toBe(id);expect(backup.grupo).toBe("copas");
  const merged=mergeProviderFixtures([g],[backup]);expect(merged).toHaveLength(1);expect(merged[0]?.placarCasa).toBe(2);expect(merged[0]?.placarFora).toBe(1);
 });
 test("shows announced cup fixture on both homes without inventing a playback URL",()=>{
  const g=verifiedIntercontinentalFixtures(day)[0]!;
  const names=verifiedBroadcastEvidence(g)!.names;
  resolveBroadcast(g,names.map(nome=>({nome,origem:"verificada" as const})),[],[],new Date(now).toISOString());
  expect(g.canalId).toBeNull();expect(g.canaisTransmissao).toContain("ge TV");
  expect(homeFootballMatches([g],day,now,6,true)).toHaveLength(1);
  expect(homeFootballMatches([g],day,now,6,false)).toHaveLength(1);
  expect(homeFootballMatches([{...g,status:"encerrado"}],day,now)).toHaveLength(0);
 });
 test("merges real ESPN score updates into verified fallback without duplicate cards",()=>{
  const g=verifiedIntercontinentalFixtures(day)[0]!;
  const league=LIGAS_FUTEBOL.find(l=>l.id===id)!;
  const actual=parseESPNFixture({id:"123456",date:g.inicioIso,competitions:[{competitors:[{homeAway:"home",team:{displayName:"Palmeiras"}},{homeAway:"away",team:{displayName:"Toluca"}}]}]},league,day)!;
  expect(mergeFootballScores([g],[actual],day)).toHaveLength(1);
 });
});
