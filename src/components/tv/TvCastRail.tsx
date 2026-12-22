import {useState} from "react";
import {UserRound} from "lucide-react";
import type {CastMember} from "@/lib/types";
import {tvCastProfile} from "@/lib/tv-card-metadata";
function Portrait({member}:{member:CastMember}){
  const src=tvCastProfile(member.profilePath);
  const [failed,setFailed]=useState(false);
  return <div className="zf-studio-cast-photo">{src&&!failed?
    <img src={src} srcSet={src+" 1x, "+src.replace("/w185/","/h632/")+" 2x"} width={185} height={278} alt={member.name} loading="lazy" decoding="async" onError={()=>setFailed(true)}/>
    :<span className="zf-studio-cast-empty" aria-label="Foto não disponível"><UserRound size={40}/></span>}</div>
}
export function TvCastRail({cast}:{cast:CastMember[]}){
  const members=cast.filter(member=>member.name.trim()).slice(0,10);
  if(!members.length)return null;
  return <section className="zf-studio-cast-section" aria-label="Elenco">
    <div className="zf-shelf-heading"><h2>Elenco</h2></div>
    <div className="zf-studio-cast-track" data-tv-row="detail-cast">
      {members.map((member,index)=><article key={member.id+":"+index} className="zf-studio-cast-card" tabIndex={0} data-tv-focus={"cast-"+member.id+"-"+index}
        aria-label={member.name+(member.character?", "+member.character:"")}>
        <Portrait member={member}/><strong>{member.name}</strong>{member.character&&<small>{member.character}</small>}
      </article>)}
    </div>
  </section>
}
