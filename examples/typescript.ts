import { ITAConnect, type Publication, type PageOptions } from 'sdk-ita-connect';

export async function readCommunityFeed(accessToken: string, signal: AbortSignal): Promise<Publication[]> {
  const client = new ITAConnect({accessToken});
  const result: Publication[] = [];
  for await (const publication of client.paginate((options: PageOptions) => client.posts.list(options), {limit:20,signal})) {
    result.push(publication);
    if (result.length===50) break;
  }
  return result;
}
