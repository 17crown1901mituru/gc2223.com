export class MailNotifier {
  state: any;
  constructor(state: any) {
    this.state = state;
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    // Android アプリからの WebSocket 接続受付
    if (request.headers.get("Upgrade") === "websocket") {
      const pair = new (globalThis as any).WebSocketPair();
      const [client, server] = Object.values(pair) as [any, any];
      this.state.acceptWebSocket(server);
      return new Response(null, { status: 101, webSocket: client });
    }

    // メールワーカーからの新着ブロードキャスト通知
    if (url.pathname === "/broadcast" && request.method === "POST") {
      const payload = await request.text();
      for (const ws of this.state.getWebSockets()) {
        try {
          ws.send(payload);
        } catch {}
      }
      return new Response("ok");
    }

    return new Response("Not found", { status: 404 });
  }

  webSocketMessage(ws: any, message: string | ArrayBuffer) {
    if (message === "ping") {
      try { ws.send("pong"); } catch {}
    }
  }

  webSocketClose() {}
  webSocketError() {}
}