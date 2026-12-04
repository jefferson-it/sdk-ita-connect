import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { ITAConnect, ITAOAuth, delegatedTokenSource } from '../../dist/index.js';

const origin='http://127.0.0.1:3102';
const issuer=process.env.ITA_CONNECT_URL??'http://127.0.0.1:3030/api/connect/v1';
if(!['localhost','127.0.0.1','[::1]'].includes(new URL(issuer).hostname))throw Error('Local test API only');
const clientId=process.env.ITA_CONNECT_CLIENT_ID;
if(!clientId)throw Error('Configure the local test client ID');
const oauth=new ITAOAuth({issuer,clientId,redirectURI:origin+'/callback',clientSecret:process.env.ITA_CONNECT_CLIENT_SECRET||undefined});
const sessions=new Map();
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const form=(action,csrf,fields,label)=>'<form method="post" action="'+action+'"><input type="hidden" name="csrf" value="'+esc(csrf)+'">'+fields+'<button>'+label+'</button></form>';
const input=(name,value='')=>'<input name="'+name+'" value="'+esc(value)+'">';
const scopes=['profile','offline_access','community:read','posts:read','wiki:read','comments:read','community:join','posts:write','comments:write','reactions:write','reports:write'];
async function fields(req){
 let body='';for await(const chunk of req){body+=chunk;if(body.length>8192)throw Error('Invalid body');}
 return new URLSearchParams(body);
}
createServer(async(req,res)=>{
 res.setHeader('Content-Type','text/html; charset=utf-8');
 res.setHeader('Cache-Control','no-store');res.setHeader('Referrer-Policy','no-referrer');
 res.setHeader('Content-Security-Policy',"default-src 'none'; form-action 'self'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'");
 const send=(status,title,body)=>{res.statusCode=status;res.end('<!doctype html><html lang="pt-BR"><meta charset="utf-8"><title>'+esc(title)+'</title><style>body{font:16px system-ui;max-width:720px;margin:32px auto;padding:12px}input,textarea,button{display:block;margin:8px 0;padding:8px}article{border-bottom:1px solid #ddd;padding:12px 0}p{white-space:pre-wrap}</style><nav><a href="/">Feed</a> · <a href="/wiki">Wiki</a></nav><h1>'+esc(title)+'</h1>'+body+'</html>');};
 const redirect=url=>{res.writeHead(303,{Location:url});res.end();};
 try{
  if(req.headers.host!=='127.0.0.1:3102'){send(400,'Host inválido','');return;}
  const url=new URL(req.url??'/',origin);
  for(const [id,s] of sessions)if(Date.now()>s.expires)sessions.delete(id);
  let sid=/\bita_demo=([a-f0-9-]{36})\b/.exec(req.headers.cookie??'')?.[1];
  let session=sid&&sessions.get(sid);
  if(!session){if(sessions.size>=100){send(503,'Limite de sessões','');return;}sid=randomUUID();session={csrf:randomUUID(),expires:Date.now()+3600000};sessions.set(sid,session);res.setHeader('Set-Cookie','ita_demo='+sid+'; HttpOnly; SameSite=Lax; Path=/; Max-Age=3600');}
  if(req.method==='POST'){
   if(req.headers.origin!==origin){send(403,'Origem inválida','');return;}
   const body=await fields(req);
   if(body.get('csrf')!==session.csrf){send(403,'Solicitação inválida','');return;}
   if(url.pathname==='/login'){session.pending=await oauth.authorize(scopes);redirect(session.pending.url);return;}
   if(!session.source){send(401,'Entre com ITA','');return;}
   if(url.pathname==='/logout'){await session.source.revoke();sessions.delete(sid);redirect('/');return;}
   const ita=new ITAConnect({baseURL:issuer,accessToken:session.source.accessToken});
   const opt={idempotencyKey:randomUUID()};const post=body.get('post')??'',comment=body.get('comment')??'';
   switch(url.pathname){
    case '/join': await ita.community.join(opt);break;
    case '/create': await ita.posts.create({title:body.get('title')??'',body:body.get('body')??''},opt);break;
    case '/edit': await ita.posts.edit(post,{title:body.get('title')??'',body:body.get('body')??''},opt);break;
    case '/delete': await ita.posts.delete(post,opt);break;
    case '/react': await ita.posts.react(post,opt);break;
    case '/comment': await ita.comments.create(post,{content:body.get('content')??''},opt);break;
    case '/edit-comment': await ita.comments.edit(post,comment,{content:body.get('content')??''},opt);break;
    case '/delete-comment': await ita.comments.delete(post,comment,opt);break;
    case '/report': await ita.posts.report(post,{category:body.get('category')??'',description:body.get('description')??''},opt);break;
    default: send(404,'Não encontrado','');return;
   }
   redirect('/');return;
  }
  if(req.method!=='GET'){send(405,'Método inválido','');return;}
  if(url.pathname==='/callback'){
   if(!session.pending){send(400,'Solicitação expirada','');return;}
   const pending=session.pending;delete session.pending;
   const result=await oauth.exchange(url.href,pending);
   session.source=delegatedTokenSource(oauth,result.tokens);redirect('/');return;
  }
  if(!session.source){send(200,'Entrar com ITA',form('/login',session.csrf,'','Autorizar aplicativo'));return;}
  const ita=new ITAConnect({baseURL:issuer,accessToken:session.source.accessToken});
  const user=await ita.userinfo();const token=session.csrf;
  const match=/^\/(post|wiki)\/([a-f0-9-]{36})$/i.exec(url.pathname);
  if(match){
   const id=match[2];const post=await(match[1]==='wiki'?ita.wiki.get(id):ita.posts.get(id));const comments=await ita.comments.list(id);
   const target='<input type="hidden" name="post" value="'+esc(id)+'">';
   send(200,post.title,'<p>'+esc(post.body||post.summary)+'</p>'+form('/react',token,target,'Alternar curtida')+form('/comment',token,target+'<textarea name="content"></textarea>','Comentar')+comments.items.map(c=>'<article>'+esc(c.author_username)+'<p>'+esc(c.content)+'</p></article>').join(''));return;
  }
  const wiki=url.pathname==='/wiki';const page=await(wiki?ita.wiki.list():ita.posts.list());
  const community=await ita.community.get();
  send(200,community.name,'<p>Usuário: '+esc(user.preferred_username??user.sub)+'</p>'+form('/logout',token,'','Revogar acesso e sair')+form('/join',token,'','Entrar na comunidade')+form('/create',token,input('title')+'<textarea name="body"></textarea>','Publicar nota')+page.items.map(p=>'<article><a href="/'+(wiki?'wiki':'post')+'/'+esc(p.uuid)+'">'+esc(p.title)+'</a><p>'+esc(p.summary)+'</p></article>').join('')+'<h2>Operações adicionais</h2>'+form('/edit',token,input('post')+input('title')+'<textarea name="body"></textarea>','Editar publicação própria')+form('/delete',token,input('post'),'Excluir publicação própria')+form('/edit-comment',token,input('post')+input('comment')+input('content'),'Editar comentário próprio')+form('/delete-comment',token,input('post')+input('comment'),'Excluir comentário próprio')+form('/report',token,input('post')+input('category')+input('description'),'Denunciar publicação'));
 }catch(e){send(400,'Operação indisponível','<p>'+esc(e?.message??'Falha na integração')+'</p><a href="/">Voltar</a>');}
}).listen(3102,'127.0.0.1',()=>console.log('Demo OAuth: '+origin));
