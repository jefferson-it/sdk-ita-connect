import { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Button, FlatList, Linking, Text, View } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ITAConnect, ITAOAuth, delegatedTokenSource, ConnectError, type AuthorizationRequest, type Publication, type OAuthTokens } from 'sdk-ita-connect';

const requestKey='ita-connect-pending';
type Session=ReturnType<typeof delegatedTokenSource>;

// The hosting app provides a tested WebCrypto implementation and a Fetch
// implementation supporting redirect:"error" (not a permissive XHR adapter).
export default function ConnectFeed({ clientId, issuer, redirectURI, crypto, fetcher }: {
  clientId:string; issuer:string; redirectURI:string; crypto:Crypto; fetcher:typeof globalThis.fetch;
}) {
  const oauth=useMemo(()=>new ITAOAuth({clientId,issuer,redirectURI,crypto,fetch:fetcher}),[clientId,issuer,redirectURI,crypto,fetcher]);
  const [session,setSession]=useState<Session|null>(null);
  const [posts,setPosts]=useState<Publication[]>([]);
  const [cursor,setCursor]=useState('');
  const [busy,setBusy]=useState(true);
  const [error,setError]=useState('');
  const processing=useRef(false);
  const fetchController=useRef<AbortController|null>(null);
  useEffect(()=>{
    let alive=true;
    const create=(tokens:OAuthTokens)=>delegatedTokenSource(oauth,tokens);
    const handle=async(url:string)=>{
      const actual=new URL(url),expected=new URL(redirectURI);
      if(actual.origin!==expected.origin||actual.pathname!==expected.pathname||!actual.searchParams.has('state')||processing.current)return;
      processing.current=true;if(alive)setBusy(true);
      try{
        const stored=await SecureStore.getItemAsync(requestKey);await SecureStore.deleteItemAsync(requestKey);
        if(!stored)throw new Error('authorization_expired');
        const {tokens}=await oauth.exchange(url,JSON.parse(stored) as AuthorizationRequest);
        if(alive)setSession(create(tokens));
      }catch{if(alive)setError('Autorização inválida ou expirada.');}
      finally{processing.current=false;if(alive)setBusy(false);}
    };
    const subscription=Linking.addEventListener('url',({url})=>{void handle(url);});
    void(async()=>{
      try{
        const initial=await Linking.getInitialURL();
        if(initial){await handle(initial);return;}
        // Do not restore potentially expired access tokens with a reset lifetime.
        // Reauthorization is explicit after process restart.
      }catch{if(alive)setError('Não foi possível restaurar a autorização.');}
      finally{if(alive)setBusy(false);}
    })();
    return()=>{alive=false;subscription.remove();};
  },[oauth,redirectURI]);
  const ita=useMemo(()=>session?new ITAConnect({baseURL:issuer,accessToken:session.accessToken,fetch:fetcher}):null,[issuer,session,fetcher]);
  useEffect(()=>{
    if(!ita)return;
    const c=new AbortController();fetchController.current=c;setBusy(true);
    void ita.posts.list({signal:c.signal}).then(p=>{if(!c.signal.aborted){setPosts(p.items);setCursor(p.next_cursor);}}).catch(e=>{if(!c.signal.aborted)setError(e instanceof ConnectError?e.code:'Falha na consulta.');}).finally(()=>{if(!c.signal.aborted)setBusy(false);});
    return()=>c.abort();
  },[ita]);
  const login=async()=>{
    setBusy(true);setError('');
    try{
      const pending=await oauth.authorize(['community:read','posts:read','offline_access']);
      await SecureStore.setItemAsync(requestKey,JSON.stringify(pending));
      await Linking.openURL(pending.url);
    }catch{await SecureStore.deleteItemAsync(requestKey);setError('Não foi possível abrir o login.');}
    finally{setBusy(false);}
  };
  const logout=async()=>{
    fetchController.current?.abort();setBusy(true);
    try{await session?.revoke();}catch{setError('Revogue também nas configurações do ITA.');}
    finally{await SecureStore.deleteItemAsync(requestKey);setSession(null);setPosts([]);setCursor('');setBusy(false);}
  };
  const more=async()=>{
    if(!ita||busy||!cursor)return;setBusy(true);const c=new AbortController();fetchController.current=c;
    try{const next=await ita.posts.list({cursor,signal:c.signal});if(!c.signal.aborted){setPosts(old=>[...old,...next.items]);setCursor(next.next_cursor);}}
    catch(e){if(!c.signal.aborted)setError(e instanceof ConnectError?e.code:'Falha na consulta.');}
    finally{if(!c.signal.aborted)setBusy(false);}
  };
  return <SafeAreaView style={{flex:1,padding:16}}>
    <Text accessibilityRole="header">Comunidade ITA</Text>
    {error?<Text accessibilityRole="alert">{error}</Text>:null}
    {session?<Button title="Revogar e sair" disabled={busy} onPress={()=>void logout()}/>:<Button title="Entrar com ITA" disabled={busy} onPress={()=>void login()}/>}
    {busy&&<ActivityIndicator/>}
    <FlatList data={posts} keyExtractor={item=>item.uuid} renderItem={({item})=><View style={{paddingVertical:12}}><Text>{item.title}</Text><Text>{item.summary}</Text></View>} onEndReached={()=>void more()} />
  </SafeAreaView>;
}
