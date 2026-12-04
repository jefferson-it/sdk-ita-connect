import { useEffect, useMemo, useRef, useState } from 'react';
import { ITAConnect, ITAOAuth, ConnectError, delegatedTokenSource, type AuthorizationRequest, type Page, type Publication } from 'sdk-ita-connect';

type Session = ReturnType<typeof delegatedTokenSource>;
const pendingKey = 'ita-connect:pending';

export default function ConnectApp({ clientId, issuer, redirectURI }: {
  clientId: string; issuer: string; redirectURI: string;
}) {
  const oauth = useMemo(() => new ITAOAuth({ clientId, issuer, redirectURI }), [clientId, issuer, redirectURI]);
  const [session, setSession] = useState<Session | null>(null);
  const [page, setPage] = useState<Page<Publication> | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const processing = useRef(false);
  const request = useRef<AbortController | null>(null);
  useEffect(() => {
    if (processing.current) return;
    const current = new URL(window.location.href);
    const expected = new URL(redirectURI);
    if (current.origin !== expected.origin || current.pathname !== expected.pathname || !current.searchParams.has('state')) return;
    processing.current = true;
    const saved = sessionStorage.getItem(pendingKey);
    sessionStorage.removeItem(pendingKey);
    const callback = current.href;
    history.replaceState(null, '', expected.pathname + expected.search);
    if (!saved) { setError('Solicitação de login expirada.'); return; }
    setBusy(true);
    void Promise.resolve().then(() => oauth.exchange(callback, JSON.parse(saved) as AuthorizationRequest))
      .then(({tokens}) => setSession(delegatedTokenSource(oauth,tokens)))
      .catch(() => setError('Não foi possível entrar.'))
      .finally(() => setBusy(false));
  }, [oauth, redirectURI]);
  const ita = useMemo(() => session ? new ITAConnect({ baseURL: issuer, accessToken: session.accessToken }) : null, [issuer,session]);
  useEffect(() => {
    if (!ita) return;
    const controller = new AbortController();
    request.current = controller; setBusy(true);
    void ita.posts.list({signal:controller.signal}).then(setPage).catch(e => { if(!controller.signal.aborted)setError(e instanceof ConnectError ? e.code : 'Falha na consulta.'); }).finally(() => {if(!controller.signal.aborted)setBusy(false);});
    return () => controller.abort();
  }, [ita]);
  const login = async () => {
    setBusy(true);setError('');
    try {
      const auth = await oauth.authorize(['community:read','posts:read','offline_access']);
      sessionStorage.setItem(pendingKey, JSON.stringify(auth));
      window.location.assign(auth.url);
    } catch { setError('Não foi possível iniciar a autorização.');setBusy(false); }
  };
  const logout = async () => {
    request.current?.abort();setBusy(true);
    try {await session?.revoke();}catch{setError('Revogue também nas configurações do ITA.');}
    finally{setSession(null);setPage(null);setBusy(false);}
  };
  const more = async () => {
    if(!ita||!page?.next_cursor||busy)return;
    setBusy(true);setError('');const controller=new AbortController();request.current=controller;
    try{const next=await ita.posts.list({cursor:page.next_cursor,signal:controller.signal});setPage({items:[...page.items,...next.items],next_cursor:next.next_cursor});}
    catch(e){if(!controller.signal.aborted)setError(e instanceof ConnectError?e.code:'Falha na consulta.');}finally{setBusy(false);}
  };
  return <main>
    <h1>Comunidade ITA</h1>
    {error&&<p role="alert">{error}</p>}
    {!session?<button disabled={busy} onClick={()=>void login()}>Entrar com ITA</button>:<button disabled={busy} onClick={()=>void logout()}>Revogar e sair</button>}
    {page?.items.map(item=><article key={item.uuid}><h2>{item.title}</h2><p>{item.summary}</p></article>)}
    {page?.next_cursor&&<button disabled={busy} onClick={()=>void more()}>Carregar mais</button>}
    {busy&&<p aria-live="polite">Carregando…</p>}
  </main>;
}
