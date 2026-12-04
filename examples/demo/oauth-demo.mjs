import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { ITAConnect, ITAOAuth, delegatedTokenSource, ConnectError } from '../../dist/index.js';
const issuer = process.env.ITA_CONNECT_URL ?? 'http://127.0.0.1:3030/api/connect/v1';
if (!['127.0.0.1','localhost','[::1]'].includes(new URL(issuer).hostname)) throw new Error('Local API only');
const clientId = process.env.ITA_CONNECT_CLIENT_ID;
if (!clientId) throw new Error('Set ITA_CONNECT_CLIENT_ID');
const origin = 'http://127.0.0.1:3101';
const oauth = new ITAOAuth({issuer,clientId,clientSecret:process.env.ITA_CONNECT_CLIENT_SECRET,redirectURI:origin+'/oauth/callback'});
const scopes = ['profile','offline_access','community:read','posts:read','wiki:read','comments:read','community:join','posts:write','comments:write','reactions:write'];
const sessions = new Map();
const escape = v => String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const page = (res,status,title,body) => {res.writeHead(status,{'Content-Type':'text/html; charset=utf-8'});res.end('<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>'+escape(title)+'</title><style>body{font:16px system-ui;max-width:720px;margin:30px auto;padding:16px;background:#101923;color:#f4f0e8}a{color:#a6d9b9}article,form{padding:12px;margin:12px 0;background:#1d302f;border-radius:10px}input,textarea{display:block;width:95%;padding:8px;margin:8px 0}button{padding:8px}p{white-space:pre-wrap;overflow-wrap:anywhere}</style><nav><a href="/">Feed</a> · <a href="/wiki">Wiki</a></nav><h1>'+escape(title)+'</h1>'+body+'</html>');};
const hidden=(k,v)=>'<input type="hidden" name="'+escape(k)+'" value="'+escape(v)+'">';
const form=(s,action,body)=>'<form method="post" action="/action">'+hidden('csrf',s.csrf)+hidden('action',action)+hidden('key',randomUUID())+body+'</form>';
const redirect=(res,to)=>{res.writeHead(303,{Location:to});res.end();};
createServer(async(req,res)=>{
 res.setHeader('Cache-Control','no-store');res.setHeader('Referrer-Policy','no-referrer');res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Content-Security-Policy',"default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'");
 if(req.headers.host!=='127.0.0.1:3101'){page(res,400,'Host inválido','');return;}
 const url=new URL(req.url??'/',origin);
 const now=Date.now();
 for(const [k,v] of sessions)if(v.expires<now)sessions.delete(k);
 const sid=(req.headers.cookie??'').match(/(?:^|;\s*)ita_demo=([a-f0-9-]{36})(?:;|$)/)?.[1];
 let s=sid&&sessions.get(sid);
 try{
  if(url.pathname==='/login'&&req.method==='GET'){
   if(sessions.size>=100){page(res,429,'Limite de sessões','');return;}
   const id=randomUUID();s={csrf:randomUUID(),expires:now+3600000,request:await oauth.authorize(scopes)};
   sessions.set(id,s);res.setHeader('Set-Cookie','ita_demo='+id+'; Path=/; HttpOnly; SameSite=Lax; Max-Age=3600');
   redirect(res,s.request.url);return;
  }
  if(url.pathname==='/oauth/callback'&&req.method==='GET'){
   if(!s?.request){page(res,400,'Login expirado','<a href="/login">Tentar novamente</a>');return;}
   const request=s.request;delete s.request;
   const result=await oauth.exchange(url.href,request);
   s.source=delegatedTokenSource(oauth,result.tokens);s.identity=result.identity;
   redirect(res,'/');return;
  }
  if(!s?.source){page(res,200,'ITA Connect · demo','<p>Aplicativo externo local, sem acesso às credenciais do usuário.</p><a href="/login">Entrar com ITA</a>');return;}
  const ita=new ITAConnect({baseURL:issuer,accessToken:s.source.accessToken});
  if(req.method==='POST'&&url.pathname==='/action'){
   if(req.headers.origin!==origin){page(res,403,'Origem inválida','');return;}
   let raw='';for await(const chunk of req){raw+=chunk;if(raw.length>8192){page(res,413,'Payload muito grande','');return;}}
   const data=new URLSearchParams(raw);if(data.get('csrf')!==s.csrf){page(res,403,'Sessão inválida','');return;}
   const options={idempotencyKey:data.get('key')??''};const id=data.get('id')??'';const comment=data.get('comment')??'';
   switch(data.get('action')){
    case 'logout':await s.source.revoke();sessions.delete(sid);res.setHeader('Set-Cookie','ita_demo=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax');redirect(res,'/');return;
    case 'join':await ita.community.join(options);break;
    case 'create':await ita.posts.create({title:data.get('title')??'',body:data.get('body')??''},options);break;
    case 'edit':await ita.posts.edit(id,{title:data.get('title')??'',body:data.get('body')??''},options);break;
    case 'delete':await ita.posts.delete(id,options);break;
    case 'react':await ita.posts.react(id,options);break;
    case 'comment':await ita.comments.create(id,{content:data.get('body')??''},options);break;
    case 'edit_comment':await ita.comments.edit(id,comment,{content:data.get('body')??''},options);break;
    case 'delete_comment':await ita.comments.delete(id,comment,options);break;
    default:page(res,400,'Ação inválida','');return;
   }
   redirect(res,id&&data.get('action')!=='delete'?'/post/'+encodeURIComponent(id):'/');return;
  }
  if(req.method!=='GET'){page(res,405,'Método inválido','');return;}
  const me=await ita.userinfo();
  const account='<p>Conectado como '+escape(me.preferred_username??me.sub)+'</p>'+form(s,'logout','<button>Revogar e sair</button>');
  if(url.pathname==='/'||url.pathname==='/wiki'){
   const wiki=url.pathname==='/wiki';const community=await ita.community.get();const result=await (wiki?ita.wiki:ita.posts).list({cursor:url.searchParams.get('cursor')??undefined});
   const cards=result.items.map(item=>'<article><a href="/'+(wiki?'wiki':'post')+'/'+encodeURIComponent(item.uuid)+'">'+escape(item.title||'Publicação')+'</a><p>'+escape(item.summary)+'</p></article>').join('');
   page(res,200,community.name,account+(wiki?'':form(s,'join','<button>Entrar na comunidade</button>')+form(s,'create','<input name="title" placeholder="Título"><textarea name="body" required placeholder="Publicação"></textarea><button>Publicar</button>'))+cards+(result.next_cursor?'<a href="?cursor='+encodeURIComponent(result.next_cursor)+'">Próxima página</a>':''));return;
  }
  const match=/^\/(post|wiki)\/([a-f0-9-]{36})$/i.exec(url.pathname);
  if(!match){page(res,404,'Não encontrado','');return;}
  const [,kind,id]=match;const post=await (kind==='wiki'?ita.wiki:ita.posts).get(id);const comments=await ita.comments.list(id);
  const actions=form(s,'react',hidden('id',id)+'<button>Alternar curtida</button>')+form(s,'comment',hidden('id',id)+'<textarea name="body" required></textarea><button>Comentar</button>');
  const own=post.author_username===me.preferred_username&&kind==='post'?form(s,'edit',hidden('id',id)+'<input name="title" value="'+escape(post.title)+'"><textarea name="body" required>'+escape(post.body)+'</textarea><button>Editar publicação</button>')+form(s,'delete',hidden('id',id)+'<button>Excluir publicação</button>'):'';
  const list=comments.items.map(c=>'<article><strong>'+escape(c.author_username)+'</strong><p>'+escape(c.content)+'</p>'+(c.author_username===me.preferred_username?form(s,'edit_comment',hidden('id',id)+hidden('comment',c.uuid)+'<textarea name="body">'+escape(c.content)+'</textarea><button>Editar</button>')+form(s,'delete_comment',hidden('id',id)+hidden('comment',c.uuid)+'<button>Excluir comentário</button>'):'')+'</article>').join('');
  page(res,200,post.title,account+'<p>'+escape(post.body)+'</p>'+actions+own+list);
 }catch(e){page(res,e instanceof ConnectError?e.status:400,'Operação não concluída','<p>'+escape(e instanceof ConnectError?e.code:'Falha de autorização ou configuração')+'</p><a href="/">Voltar</a> · <a href="/login">Autorizar novamente</a>');}
}).listen(3101,'127.0.0.1',()=>console.log('Demo OAuth local: '+origin));
