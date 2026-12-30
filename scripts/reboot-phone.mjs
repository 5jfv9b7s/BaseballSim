import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, createConnection } from 'node:net';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { once } from 'node:events';
import QRCode from 'qrcode';
import { createOrigin } from './reboot-phone-origin.ts';

const root = resolve(import.meta.dirname, '..');
const work = join(root, '.tmp', 'reboot-phone');
const id = createHash('sha256').update(root.toLowerCase()).digest('hex').slice(0, 16);
const pipe = '\\\\.\\pipe\\baseballsim-phone-' + id;
const action = process.argv[2];

function command(mode = action) {
  const socket = createConnection(pipe);
  let answer = '';
  socket.setTimeout(10000, () => socket.destroy(Error('Timeout')));
  socket.on('connect', () => socket.write(mode === 'show' ? 'status' : mode));
  socket.on('data', (chunk) => (answer += chunk));
  socket.on('end', () => {
    if (answer === 'starting') process.exitCode = 4;
    else if (answer.startsWith('error:')) {
      console.error(answer);
      process.exitCode = 1;
    } else if (mode === 'show') void showLink(answer.trim());
    else console.log(answer);
  });
  socket.on('error', (err) => {
    process.exitCode = err.code === 'ENOENT' ? 3 : 1;
  });
}

// 接続完了から公開DNSに反映されるまで時間がかかることがある。
async function showLink(link) {
  let ready = false;
  try {
    const reply = await fetch(link, { redirect: 'manual', signal: AbortSignal.timeout(12000) });
    const location = reply.headers.get('location');
    ready =
      reply.status === 302 && location && new URL(location).hostname === 'login.trycloudflare.com';
    await reply.body?.cancel();
    if (reply.ok) {
      console.error('Unexpected response without sign-in. Stopping the tunnel.');
      command('stop');
      process.exitCode = 1;
      return;
    }
  } catch {
    // 一時的なDNSエラーの場合は同じURLを再確認できるようにする。
  }
  console.log(
    ready
      ? 'HTTPS: Cloudflare Access sign-in available.'
      : 'HTTPS not ready. Run again with -Show to recheck this URL.',
  );
  console.log('URL: ' + link);
  console.log('QR: ' + join(work, 'phone.png'));
  console.log(await QRCode.toString(link, { type: 'terminal', small: true, margin: 4 }));
}

async function serve() {
  const mail = process.env.PENNANT_PHONE_EMAIL?.trim();
  if (!mail || !/^[\w.+-]+@[\w-]+(?:\.[\w-]+)+$/.test(mail)) throw Error('Invalid email');
  const origin = createOrigin(join(root, 'dist-reboot'));
  const config = join(work, 'tunnel.yml');
  const qr = join(work, 'phone.png');
  let tunnel;
  let url;
  let stopping = false;
  const control = createServer((socket) => {
    socket.setTimeout(5000, () => socket.destroy());
    socket.once('data', (buffer) => {
      try {
        const cmd = buffer.toString();
        if (cmd === 'stop') {
          socket.end('stopped');
          stop();
          return;
        }
        if (cmd === 'refresh') origin.refresh();
        socket.end(url || 'starting');
      } catch (err) {
        socket.end('error: ' + err.message);
      }
    });
  });

  function stop() {
    if (stopping) return;
    stopping = true;
    control.close();
    origin.server.close();
    origin.server.closeAllConnections();
    tunnel?.kill();
    rmSync(qr, { force: true });
  }

  control.listen(pipe);
  await once(control, 'listening');
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
  process.on('exit', () => tunnel?.kill());
  try {
    mkdirSync(work, { recursive: true });
    writeFileSync(config, '{}\n');
    origin.server.listen(0, '127.0.0.1');
    await once(origin.server, 'listening');
    const local = 'http://127.0.0.1:' + origin.server.address().port;
    const args = [
      'tunnel',
      '--config',
      config,
      '--no-autoupdate',
      '--protocol',
      'http2',
      '--url',
      local,
    ];
    args.push('--allowed-mail', mail);
    tunnel = spawn(process.env.PENNANT_CLOUDFLARED, args, {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let logs = '';
    let host;
    let connected = false;
    function output(chunk) {
      logs = (logs + chunk.toString()).slice(-16000);
      host ??= logs.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com\b/i)?.[0];
      connected ||= logs.includes('Registered tunnel connection');
      if (/\b(ERR|FTL)\b|Registered tunnel connection/.test(chunk)) {
        console.error(
          chunk
            .toString()
            .replaceAll(mail, '[email]')
            .replace(/https:\/\/\S+/g, '[url]'),
        );
      }
    }
    tunnel.stdout.on('data', output);
    tunnel.stderr.on('data', output);
    tunnel.on('error', (err) => {
      console.error(err.message);
      stop();
    });
    tunnel.on('exit', (code) => {
      if (!stopping) console.error('cloudflared exited: ' + code);
      stop();
    });
    for (let n = 0; n < 180 && !stopping && !(host && connected); n++) await delay(500);
    if (stopping) return;
    if (!host || !connected) throw Error('Quick Tunnel connection timed out');
    const link = host + '/reboot.html';
    await QRCode.toFile(qr, link, { width: 600, margin: 4, errorCorrectionLevel: 'M' });
    if (stopping) {
      rmSync(qr, { force: true });
      return;
    }
    url = link;
    console.log('Quick Tunnel ready. Local port ' + origin.server.address().port);
  } catch (err) {
    stop();
    throw err;
  }
}

if (action === 'serve') await serve();
else if (['status', 'refresh', 'stop', 'show'].includes(action)) command();
else throw Error('Expected serve, status, refresh or stop.');
