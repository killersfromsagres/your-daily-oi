import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowRight, Delete, RefreshCw } from "lucide-react";
import { useTvFocus } from "@/lib/tv-focus";

type GateState = "checking" | "locked" | "open" | "offline" | "success";
const ENDPOINT = "/api/tv/access";
const POLL_MS = 10_000;

async function requestAccess(init?: RequestInit) {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch(ENDPOINT, { ...init, credentials: "same-origin", cache: "no-store", signal: controller.signal });
    const data: unknown = await response.json();
    if (!data || typeof data !== "object" || typeof (data as {locked?:unknown}).locked !== "boolean") throw Error("invalid");
    return { ...(data as {locked:boolean;configured?:boolean;error?:string}), ok:response.ok };
  } finally { clearTimeout(timer); }
}

/** Mounted outside Outlet: revocation unmounts the player and every TV view. */
export function TvAccessGate({ required, children }: {required:boolean;children:ReactNode}) {
  const [state,setState] = useState<GateState>("checking");
  const [pin,setPin] = useState("");
  const [error,setError] = useState("");
  const [submitting,setSubmitting] = useState(false);
  const busy = useRef(false);
  const lifetime = useRef(0);
  const checking = useRef(false);
  const confirmedDisabled=useRef(false);

  const refresh = useCallback(async () => {
    if (busy.current || checking.current) return;
    const current = lifetime.current;
    checking.current = true;
    try {
      const result = await requestAccess();
      if (current !== lifetime.current || busy.current) return;
      if(result.ok){
        confirmedDisabled.current=result.configured===false&&!result.locked;
        setState(result.locked?"locked":"open");
      }else if(!confirmedDisabled.current)setState("offline");
    } catch {
      // A temporary outage must not tear down playback when the server last
      // confirmed entitlement checking is disabled. Configured locks still fail closed.
      if(current===lifetime.current&&!busy.current&&!confirmedDisabled.current)setState("offline");
    }
    finally { if (current === lifetime.current) checking.current = false; }
  }, []);
  useEffect(() => {
    if (!required) { confirmedDisabled.current=false;setState("checking"); return; }
    lifetime.current++;
    void refresh();
    const timer = window.setInterval(() => {if(document.visibilityState==="visible")void refresh();}, POLL_MS);
    const resume = () => { if (document.visibilityState === "visible") void refresh(); };
    window.addEventListener("online", resume);
    window.addEventListener("pageshow", resume);
    window.addEventListener("zf-tv-resume", resume);
    document.addEventListener("visibilitychange", resume);
    return () => {
      lifetime.current++;
      checking.current = false;
      clearInterval(timer);
      window.removeEventListener("online", resume);
      window.removeEventListener("pageshow", resume);
      window.removeEventListener("zf-tv-resume", resume);
      document.removeEventListener("visibilitychange", resume);
    };
  }, [required, refresh]);
  useEffect(() => {
    if (!required || state === "open") return;
    document.querySelectorAll("video,audio").forEach(node => (node as HTMLMediaElement).pause());
    if (document.fullscreenElement) void document.exitFullscreen?.().catch(() => {});
  }, [required,state]);

  const digit = useCallback((n:string) => {
    if (busy.current) return;
    setError("");
    setPin(p => (p+n).slice(0,6));
  }, []);
  const remove = useCallback(() => {
    if (busy.current) return;
    setError("");
    setPin(p => p.slice(0,-1));
  }, []);
  const submit = useCallback(async () => {
    if (busy.current || pin.length !== 6) return;
    busy.current = true;
    // Ignore any status response that was started before this unlock attempt.
    const current = ++lifetime.current;
    checking.current = false;
    setSubmitting(true); setError("");
    try {
      const response = await requestAccess({method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({pin})});
      if (current !== lifetime.current) return;
      if (!response.ok || response.locked) {
        setError(response.error || "Código não autorizado.");
        setPin("");
      } else {
        const verified = await requestAccess();
        if (current !== lifetime.current) return;
        if (verified.ok && !verified.locked) {
          setPin(""); setState("success");
          // Keep the lock visible until the verified green opening animation ends.
          await new Promise<void>(resolve => window.setTimeout(resolve, 950));
          if (current === lifetime.current) setState("open");
        }
        else { setPin(""); setError("Não foi possível salvar a autorização neste dispositivo."); }
      }
    } catch { if (current === lifetime.current) { setError("Sem conexão com o servidor. Tente novamente."); setPin(""); } }
    finally { busy.current = false; setSubmitting(false); }
  }, [pin]);

  // TV remotes with physical number keys can enter the entire code directly.
  useEffect(() => { if (required && state === "locked" && pin.length === 6 && !submitting) void submit(); }, [required,state,pin,submitting,submit]);

  if (!required || state === "open") return <>{children}</>;
  return <LockPanel state={state} pin={pin} error={error} submitting={submitting} digit={digit} remove={remove} submit={submit} refresh={refresh} />;
}

function AnimatedLock({state}:{state:GateState}) {
  return <div className="zf-zangs-emblem" aria-hidden="true">
    <div className="zf-zangs-orbit" />
    <svg viewBox="0 0 112 112" width="112" height="112" className="zf-zangs-lock-svg" fill="none" aria-hidden="true">
      <defs><linearGradient id="zf-lock-glass" x1="0" y1="0" x2="1" y2="1"><stop stopColor="currentColor" stopOpacity=".36"/><stop offset="1" stopColor="currentColor" stopOpacity=".05"/></linearGradient></defs>
      <path className="zf-zangs-shackle" d="M33 52V37a23 23 0 0 1 46 0v15" stroke="currentColor" strokeWidth="6" strokeLinecap="round"/>
      <rect x="23" y="50" width="66" height="43" rx="16" fill="url(#zf-lock-glass)" stroke="currentColor" strokeWidth="2.5"/>
      <path d="M34 59h17" stroke="white" strokeOpacity=".4" strokeWidth="2" strokeLinecap="round"/>
      {state==="success"?<path className="zf-zangs-check" d="m45 72 7 7 15-15" stroke="currentColor" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round"/>:<><circle cx="56" cy="69" r="4" fill="currentColor"/><path d="M56 72v8" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round"/></>}
    </svg>
  </div>;
}

function LockPanel({state,pin,error,submitting,digit,remove,submit,refresh}: {
  state: GateState;pin:string;error:string;submitting:boolean;digit:(n:string)=>void;remove:()=>void;submit:()=>void;refresh:()=>void
}) {
  const root = useRef<HTMLElement>(null);
  useTvFocus({route:"zangs-access",root});
  useEffect(() => {
    if (state !== "locked") return;
    const keys = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey || event.repeat) return;
      const code = event.keyCode;
      const n = /^\d$/.test(event.key) ? event.key : code >= 48 && code <= 57 ? String(code-48) : code >= 96 && code <= 105 ? String(code-96) : "";
      if (n) { event.preventDefault(); event.stopImmediatePropagation(); digit(n); }
      else if (event.key === "Backspace" || event.key === "Delete") { event.preventDefault(); event.stopImmediatePropagation(); remove(); }
    };
    window.addEventListener("keydown",keys,true);
    return () => window.removeEventListener("keydown",keys,true);
  },[state,digit,remove]);
  useEffect(() => {
    const id = requestAnimationFrame(() => root.current?.querySelector<HTMLElement>("[data-tv-start]")?.focus({preventScroll:true}));
    return () => cancelAnimationFrame(id);
  },[state]);
  return (
    <main className={"zf-zangs-lock zf-zangs-"+state} ref={root} aria-label="Segurança do ZangFlix TV">
      <div className="zf-zangs-ambient" aria-hidden="true"><i/><i/><i/></div>
      <div className={"zf-zangs-card"+(state==="locked"?" zf-zangs-entry":"")} role="dialog" aria-modal="true" aria-labelledby="zf-zangs-title" data-tv-modal="true">
        <section className="zf-zangs-intro">
          <div className="zf-zangs-brand">ZANGFLIX <span>TV</span></div>
          <AnimatedLock state={state}/>
          <h1 id="zf-zangs-title">{state==="success"?"Acesso liberado":state==="locked"?"Bloqueio Zangs":state==="offline"?"Conexão indisponível":"Verificando acesso"}</h1>
          <p>{state==="success"?"Seu aparelho está autorizado. Aproveite o ZangFlix.":state==="locked"?"Entre em contato com o administrador para obter o código de acesso.":state==="offline"?"Verifique sua conexão com a internet e tente novamente.":"Validando a autorização deste aparelho."}</p>
          {state==="offline"?<button type="button" className="zf-zangs-retry" data-tv-focus="lock-retry" data-tv-start onClick={refresh}><RefreshCw size={18}/> Tentar novamente</button>:state==="checking"?<div className="zf-zangs-spinner" role="status" aria-label="Carregando"/>:null}
        </section>
        {state==="locked"?<section className="zf-zangs-controls" aria-label="Código de acesso">
          <div className="zf-zangs-slots" role="status" aria-label={pin.length+" de 6 números digitados"}>
            {Array.from({length:6},(_,i)=><span key={i} aria-hidden="true" className={i<pin.length?"filled":i===pin.length?"current":""}/>)}
          </div>
          <div className="zf-zangs-keypad" aria-label="Teclado numérico">
            {[["1","2","3"],["4","5","6"],["7","8","9"],["delete","0","confirm"]].map((row,i)=>
              <div className="zf-zangs-keyrow" data-tv-row={"lock-"+i} key={i}>
                {row.map(n=>n==="delete"?<button key={n} type="button" data-tv-focus="lock-delete" disabled={submitting} aria-label="Apagar último número" onClick={remove}><Delete size={24}/></button>:
                  n==="confirm"?<button key={n} type="button" className="zf-zangs-confirm" data-tv-focus="lock-confirm" disabled={pin.length!==6||submitting} aria-label="Liberar aplicativo" onClick={()=>void submit()}><ArrowRight size={25}/></button>:
                  <button key={n} type="button" data-tv-focus={"lock-"+n} data-tv-start={n==="1"?true:undefined} disabled={submitting} onClick={()=>digit(n)}>{n}</button>)}
              </div>)}
          </div>
          <p className={"zf-zangs-feedback"+(error?" zf-zangs-error":"")} aria-live="polite">{submitting?"Validando código…":error||"Digite os seis números."}</p>
        </section>:null}
      </div>
    </main>
  );
}

