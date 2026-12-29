// Loopback-only test identity provider. Chromium does not consistently send
// Playwright's extra HTTP headers on WebSocket upgrades.
import { createServer, request } from "node:http";
import { loadConfig } from "../../src/config.ts";
import { startServer } from "../../src/server.ts";

const host = "127.0.0.1";
const config = loadConfig(process.env);
const app = await startServer({ ...config, port: 0 });

function forward(req) {
  const headers = { ...req.headers };
  delete headers["x-forwarded-user"];
  const user = headers.cookie?.match(/(?:^|;\s*)test_user=(alice|bob|carol)(?:;|$)/)?.[1];
  if (user) headers["x-forwarded-user"] = user;
  return request({ host, port: app.port, method: req.method, path: req.url, headers });
}

const proxy = createServer((req, res) => {
  const upstream = forward(req);
  upstream.on("error", () => res.destroy());
  upstream.on("response", reply => {
    res.writeHead(reply.statusCode, reply.headers);
    reply.pipe(res);
  });
  req.pipe(upstream);
});

proxy.on("upgrade", (req, client, head) => {
  const upstream = forward(req);
  client.on("error", () => upstream.destroy());
  upstream.on("error", () => client.destroy());
  upstream.on("response", reply => {
    console.error("WebSocket upgrade rejected", req.url.split("?")[0], reply.statusCode);
    reply.resume();
    client.end(`HTTP/1.1 ${reply.statusCode} Rejected\r\nConnection: close\r\n\r\n`);
  });
  upstream.on("upgrade", (reply, socket, extra) => {
    client.on("close", () => socket.destroy());
    socket.on("error", () => client.destroy());
    socket.on("close", () => client.destroy());
    client.write("HTTP/1.1 101 Switching Protocols\r\n");
    for (const [key, value] of Object.entries(reply.headers)) client.write(`${key}: ${value}\r\n`);
    client.write("\r\n");
    if (extra.length) client.write(extra);
    if (head.length) socket.write(head);
    socket.pipe(client).pipe(socket);
  });
  upstream.end();
});

proxy.listen(config.port, host, () => console.log(`dropnote listening on port ${config.port} (test proxy)`));
