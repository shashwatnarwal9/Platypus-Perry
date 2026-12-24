// Keep-alive for the eval hooks. If the work takes longer than `ms`, start a 200 response and send a newline
// every `ms`, then the JSON. Leading newlines are valid JSON and keep Fly's proxy from cutting a silent request.
// The work keeps running if the client leaves. Check the body, ids and flags BEFORE calling this: once streaming
// has started the status is already 200, so an error can only go in the body. Work that resolves to a Response
// keeps its status when it is quick; after that only its body is sent.
export async function jsonKeepAlive(work: Promise<unknown>, ms = 10_000): Promise<Response> {
  const quick = await Promise.race([
    work.then((value) => ({ value })),
    new Promise<undefined>((resolve) => setTimeout(resolve, ms)),
  ]);
  if (quick) return quick.value instanceof Response ? quick.value : Response.json(quick.value);
  const enc = new TextEncoder();
  let timer: ReturnType<typeof setInterval> | undefined;
  return new Response(
    new ReadableStream({
      start(c) {
        const send = (t: string) => {
          try {
            c.enqueue(enc.encode(t));
          } catch {
            /* client left; the turn goes on */
          }
        };
        send("\n");
        timer = setInterval(send, ms, "\n");
        work
          .then(
            async (v) => send(v instanceof Response ? await v.text() : JSON.stringify(v)),
            () => send(JSON.stringify({ error: { code: "INTERNAL" } })),
          )
          .finally(() => {
            clearInterval(timer);
            try {
              c.close();
            } catch {
              /* already closed */
            }
          });
      },
      cancel() {
        clearInterval(timer);
      },
    }),
    { headers: { "content-type": "application/json" } },
  );
}
