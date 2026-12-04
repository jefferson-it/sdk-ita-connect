import {createServer} from 'node:http';
import {verifyWebhook} from '../dist/webhooks.js';
// Local demo only. Replace Set with UNIQUE(event_id) and persist the
// event and its effects in a single DB transaction in your application.
const seen = new Map();
const secret=process.env.ITA_CONNECT_WEBHOOK_SECRET;
if(!secret)throw new Error('Set ITA_CONNECT_WEBHOOK_SECRET');
createServer(async(req,res)=>{
  if(req.method!=='POST'||req.url!=='/webhook'){res.writeHead(404).end();return;}
  const chunks=[];let size=0;
  try {
    for await(const chunk of req){size+=chunk.length;if(size>8192){res.writeHead(413).end();return;}chunks.push(chunk);}
    const headers=new Headers();
    for(const name of ['x-ita-signature','x-ita-timestamp','x-ita-event-id']){
      const value=req.headers[name];if(typeof value!=='string')throw new Error('invalid_header');headers.set(name,value);
    }
    const event=await verifyWebhook(Uint8Array.from(Buffer.concat(chunks)),headers,secret);
    const now=Date.now();
    for(const [id,expires] of seen)if(expires<=now)seen.delete(id);
    if(!seen.has(event.event_id)){
      if(seen.size>=10000){res.writeHead(503).end();return;}
      seen.set(event.event_id,now+24*3600000);
      console.log(event.event,event.event_id);
    }
    res.writeHead(204).end();
  }catch{res.writeHead(400).end();}
}).listen(3103,'127.0.0.1');
