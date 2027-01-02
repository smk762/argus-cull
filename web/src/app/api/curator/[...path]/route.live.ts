import { request as httpRequest, type IncomingMessage } from "node:http";
import { request as httpsRequest } from "node:https";
import { Readable } from "node:stream";

import { proxyCuratorRead, proxyCuratorWrite, type Send, type Upstream } from "@/lib/curatorProxy";

export const dynamic = "force-dynamic";

/** node:http rather than fetch: undici's fetch drops a body that is quiet for five minutes, and a scan stream can
wait that long for a GPU lease before its first event. */
const send: Send = (url: string, init: Upstream) =>
  new Promise<Response>((resolve, reject) => {
    const target = new URL(url);
    const request = (target.protocol === "https:" ? httpsRequest : httpRequest)(
      target,
      { method: init.method, headers: init.headers, signal: init.signal },
      (reply: IncomingMessage) => {
        const headers = new Headers();
        for (const [name, value] of Object.entries(reply.headers)) {
          if (typeof value === "string") headers.set(name, value);
        }
        const status = reply.statusCode ?? 502;
        const body = status === 204 || status === 304 ? null : (Readable.toWeb(reply) as ReadableStream<Uint8Array>);
        resolve(new Response(body, { status, statusText: reply.statusMessage ?? "", headers }));
      },
    );
    request.on("error", reject);
    request.end(init.body ? Buffer.from(init.body) : undefined);
  });

/** A curator read from this page: scans, thumbnails, source images. Only the images carry the token. */
export function GET(request: Request): Promise<Response> {
  return proxyCuratorRead(request, process.env, send);
}

/** A curator write from this page, sent on with ARGUS_CURATOR_API_TOKEN (see src/lib/curatorProxy.ts). */
export function POST(request: Request): Promise<Response> {
  return proxyCuratorWrite(request, process.env, send);
}

export function DELETE(request: Request): Promise<Response> {
  return proxyCuratorWrite(request, process.env, send);
}
