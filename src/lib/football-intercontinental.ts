import type { JogoBrasileirao } from "./jogos-match";
// Official club fixture, only used when the live schedule providers omit it.
// https://www.palmeiras.com.br/noticias/palmeiras-x-toluca-mex-informacoes-estatisticas-e-curiosidades/
export function verifiedIntercontinentalFixtures(date:string):JogoBrasileirao[]{
  if(date!=="2026-12-09")return [];
  return [{
    id:"verified:intercontinental:20261209-palmeiras-toluca",
    casa:"Palmeiras",fora:"Toluca",escudoCasa:undefined,escudoFora:undefined,
    horarioLocal:"14:00",inicioIso:"2026-12-09T17:00:00.000Z",dataLocal:date,
    rodada:"Dérbi das Américas",estadio:"Jassim Bin Hamad",cidadeEstadio:"Doha",paisEstadio:"QAT",
    liga:"Copa Intercontinental de Clubes FIFA",ligaId:"fifa.intercontinental_cup",ligaLogo:null,grupo:"copas",
    status:"agendado",fase:"agendado",minuto:null,placarCasa:null,placarFora:null,destaque:true,
    canalId:null,canalNome:null,canalLogo:null,transmissao:"nao-confirmada",
  }];
}
