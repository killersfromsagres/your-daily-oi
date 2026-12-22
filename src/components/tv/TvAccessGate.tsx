import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowRight, Delete, LockKeyhole, RefreshCw, ShieldCheck } from "lucide-react";
import { useTvFocus } from "@/lib/tv-focus";

type GateState = "checking" | "locked" | "open" | "offline";
const ENDPOINT = "/api/tv/access";
const POLL_MS = 10_000;

async function requestAccess(init?: RequestInit) {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch(ENDPOINT, { ...init, credentials: "same-origin", cache: "no-store", signal: controller.signal });
    const data: unknown = await response.json();
    if (!data || typeof data !== "object" || typeof (data as {locked?:unknown}).locked !== "boolean") throw Error("invalid");
    return { ...(data as {locked:boolean;error?:string}), ok:response.ok };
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

  const refresh = useCallback(async () => {
    if (busy.current || checking.current) return;
    const current = lifetime.current;
    checking.current = true;
    try {
      const result = await requestAccess();
      if (current !== lifetime.current || busy.current) return;
      setState(result.ok ? result.locked ? "locked" : "open" : "offline");
    } catch { if (current === lifetime.current && !busy.current) setState("offline"); }
    finally { if (current === lifetime.current) checking.current = false; }
  }, []);
  useEffect(() => {
    if (!required) { setState("checking"); return; }
    lifetime.current++;
    void refresh();
    const timer = window.setInterval(() => void refresh(), POLL_MS);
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
        if (verified.ok && !verified.locked) { setPin(""); setState("open"); }
        else { setPin(""); setError("Não foi possível salvar a autorização neste dispositivo."); }
      }
    } catch { if (current === lifetime.current) setError("Sem conexão com o servidor. Tente novamente."); }
    finally { busy.current = false; setSubmitting(false); }
  }, [pin]);

  if (!required || state === "open") return <>{children}</>;
  return <LockPanel state={state} pin={pin} error={error} submitting={submitting} digit={digit} remove={remove} submit={submit} refresh={refresh} />;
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
    <main className="zf-zangs-lock" ref={root} aria-label="Segurança do ZangFlix TV">
      <div className="zf-zangs-card" role="dialog" aria-modal="true" aria-labelledby="zf-zangs-title" data-tv-modal="true">
        <div className="zf-zangs-brand"><ShieldCheck size={18} aria-hidden="true"/> ZANGFLIX TV</div>
        <div className="zf-zangs-emblem" aria-hidden="true"><LockKeyhole size={35} strokeWidth={1.65}/></div>
        <h1 id="zf-zangs-title">{state === "locked" ? "Bloqueio Zangs" : state === "offline" ? "Conexão indisponível" : "Verificando acesso"}</h1>
        <p>{state === "locked" ? "O acesso a este aplicativo foi bloqueado pelo administrador. Entre em contato com ele para obter o código de liberação." : state === "offline" ? "Não foi possível verificar a autorização deste aparelho. Verifique a internet e tente novamente." : "Validando a autorização deste aparelho com segurança."}</p>
        {state === "locked" ? <>
          <div className="zf-zangs-slots" role="status" aria-label={pin.length+" de 6 números digitados"}>
            {Array.from({length:6},(_,i)=><span key={i} aria-hidden="true" className={i===pin.length?"current":i<pin.length?"filled":""}>{i<pin.length?"●":""}</span>)}
          </div>
          <div className="zf-zangs-keypad" aria-label="Teclado numérico">
            {[["1","2","3"],["4","5","6"],["7","8","9"],["delete","0","confirm"]].map((row,i)=>
              <div className="zf-zangs-keyrow" data-tv-row={"lock-"+i} key={i}>
                {row.map(n=>n==="delete"?<button key={n} type="button" data-tv-focus="lock-delete" disabled={submitting} aria-label="Apagar último número" onClick={remove}><Delete size={23}/></button>:
                  n==="confirm"?<button key={n} type="button" className="zf-zangs-confirm" data-tv-focus="lock-confirm" disabled={pin.length!==6||submitting} aria-label="Liberar aplicativo" onClick={()=>void submit()}><ArrowRight size={24}/></button>:
                  <button key={n} type="button" data-tv-focus={"lock-"+n} data-tv-start={n==="1"?true:undefined} disabled={submitting} onClick={()=>digit(n)}>{n}</button>)}
              </div>)}
          </div>
          <p className="zf-zangs-feedback" aria-live="polite">{submitting?"Validando código…":error||"Digite os seis números para liberar este aparelho."}</p>
        </> : state==="offline"?<button type="button" className="zf-zangs-retry" data-tv-focus="lock-retry" data-tv-start onClick={refresh}><RefreshCw size={18}/> Tentar novamente</button>:<div className="zf-zangs-spinner" role="status" aria-label="Carregando"/>}
      </div>
    </main>
  );
}
