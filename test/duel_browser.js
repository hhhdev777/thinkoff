/* Run with Node 18+ and Playwright Chromium. CHROME_PATH can select local Chrome. */
'use strict';

const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs/promises');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

const games = ['odd-tile', 'twin-tiles'];
const root = path.resolve(__dirname, '..');
const desktop = { viewport: { width: 1160, height: 750 } };
const mobile = { viewport: { width: 390, height: 805 }, hasTouch: true, isMobile: true };

function press(locator, touch) {
  return touch ? locator.tap() : locator.click();
}

async function solve(page, game, touch, count = 5) {
  let minHeight = Infinity;
  const tiles = page.locator('#board button.tile');
  for (let round = 0; round < count; round++) {
    await tiles.first().waitFor();
    const cells = await tiles.evaluateAll((nodes, gameId) => nodes.map((tile) => ({
      height: tile.offsetHeight,
      key: gameId === 'odd-tile' ? getComputedStyle(tile).backgroundColor
        : [...tile.querySelectorAll('.mini b')].map((cell) => +cell.classList.contains('on')).join('')
    })), game);
    minHeight = Math.min(minHeight, ...cells.map((cell) => cell.height));
    assert.ok(minHeight >= 44, `${game}, puzzle ${round + 1}: ${minHeight}px tile`);
    const matches = cells.map(({ key }, index) => ({
      index, count: cells.filter((cell) => cell.key === key).length
    })).filter((cell) => cell.count === (game === 'odd-tile' ? 1 : 2));
    assert.equal(matches.length, game === 'odd-tile' ? 1 : 2, 'one visible answer');
    for (const { index } of matches) await press(tiles.nth(index), touch);
    if (round < 4) assert.equal(await page.locator('#dots i.on').count(), round + 1);
  }
  return minHeight;
}

async function phase(page, expected, round) {
  await page.waitForFunction(([expected, round]) => {
    const room = window.Thinkoff?.online.state.room;
    return room?.phase === expected && (round == null || room.round === round);
  }, [expected, round]);
}

async function enter(page, url, name, returning = false) {
  await page.goto(url);
  await page.locator(returning ? '#signin' : '#create').click();
  await page.locator('#nm').fill(name);
  await page.locator('#pw').fill('local-test-only');
  if (!returning) await page.locator('#pw2').fill('local-test-only');
  await page.locator('#go').click();
  await page.waitForFunction(() => Boolean(window.Thinkoff?.online.state.me));
}

function watch(context, errors) {
  context.on('page', (page) => page.on('pageerror', (error) => errors.push(error.message)));
  context.setDefaultTimeout(15000);
}

async function checkSolo(browser, url, options, errors) {
  const context = await browser.newContext(options);
  watch(context, errors);
  try {
    const page = await context.newPage();
    await page.goto(url);
    await press(page.locator('#solo'), options.hasTouch);
    assert.equal(await page.locator('.gcard').count(), 24);
    for (const game of games) {
      await press(page.locator(`[data-game="${game}"]`), options.hasTouch);
      const height = await solve(page, game, options.hasTouch);
      await page.locator('.page.soloresult').waitFor();
      console.log(`${options.viewport.width}×${options.viewport.height} ${game}: 5 solved, min tile ${height}px`);
      await press(page.locator('#back'), options.hasTouch);
    }
  } finally {
    await context.close();
  }
}

async function checkDuel(browser, url, errors) {
  const hostContext = await browser.newContext(desktop);
  const guestContext = await browser.newContext(mobile);
  watch(hostContext, errors);
  watch(guestContext, errors);
  // Add a contradictory client time to a real finish. It must have no effect.
  await hostContext.addInitScript(() => {
    const send = WebSocket.prototype.send;
    WebSocket.prototype.send = function (raw) {
      const message = JSON.parse(raw);
      send.call(this, message.t === 'done' ? JSON.stringify({ ...message, ms: 1 }) : raw);
    };
  });
  try {
    const host = await hostContext.newPage();
    let guest = await guestContext.newPage();
    await Promise.all([enter(host, url, 'Duel Host'), enter(guest, url, 'Duel Guest')]);
    const room = () => host.evaluate(() => Thinkoff.online.state.room);
    const send = (msg) => host.evaluate((data) => Thinkoff.net.send(data), msg);
    await host.locator('#mkffa').click();
    await phase(host, 'lobby');
    const { code } = await room();
    await guest.locator('#join').tap();
    await guest.getByRole('textbox').fill(code);
    await guest.locator('#go').tap();
    await phase(guest, 'lobby');
    await host.locator('#start').click();

    let firstRun;
    for (let index = 0; index < games.length; index++) {
      const game = games[index], round = index + 1;
      await Promise.all([phase(host, 'select', round), phase(guest, 'select', round)]);
      await host.locator(`[data-game="${game}"]`).click();
      await guest.locator(`[data-game="${game}"]`).tap();
      await Promise.all([phase(host, 'play', round), phase(guest, 'play', round)]);
      const { seeds, seats } = await room();
      const guestId = seats.find((seat) => seat.name === 'Duel Guest').id;

      if (index === 0) {
        firstRun = seeds[0];
        await solve(guest, game, true, 1);
        await host.waitForFunction(() => document.querySelector('#rail .pc')?.textContent === '1/5');
        await guest.close();
        const connected = ([id, status]) =>
          Thinkoff.online.state.room.seats.some((seat) => seat.id === id && seat.connected === status);
        await host.waitForFunction(connected, [guestId, false]);
        guest = await guestContext.newPage();
        await guest.goto(url);
        await phase(guest, 'play', round);
        await host.waitForFunction(connected, [guestId, true]);
        const restored = await room();
        assert.equal(restored.code, code);
        assert.deepEqual(restored.seeds, seeds);
        assert.equal(restored.seats.find((seat) => seat.id === guestId).progress, 1);
      } else {
        for (let idx = 1; idx <= 5; idx++) await send({ t: 'progress', runId: firstRun, idx });
        await send({ t: 'done', runId: firstRun, misses: 0 });
      }

      await solve(host, game, false);
      await host.waitForFunction(() => {
        const state = Thinkoff.online.state;
        return state.room.seats.some((seat) => seat.id === state.me.id && seat.done);
      });
      await send({ t: 'done', runId: seeds[0], misses: 100 });
      await solve(guest, game, true);
      await phase(host, 'round', round);
      const { result } = await room();
      assert.equal(result.winnerName, 'Duel Host');
      assert.equal(result.rows[0].score, round);
      assert.equal(result.rows[0].misses, 0);
      assert.ok(result.rows[0].ms > 1 && result.rows[0].ms < result.rows[1].ms);
    }
    await Promise.all([phase(host, 'over', 2), phase(guest, 'over', 2)]);
    const { summary } = await room();
    assert.equal(summary.history.length, 2);
    assert.deepEqual(summary.standings.map(({ name, score, wins }) => [name, score, wins]), [
      ['Duel Host', 2, 1], ['Duel Guest', 0, 0]
    ]);
    await send({ t: 'done', runId: firstRun, misses: 0 });
    await host.reload();
    await phase(host, 'over', 2);
    assert.equal(await host.evaluate(() => Thinkoff.online.state.me.wins), 1);
    assert.equal(await guest.evaluate(() => Thinkoff.online.state.me.losses), 1);
    const loginContext = await browser.newContext(desktop);
    watch(loginContext, errors);
    try {
      const newDevice = await loginContext.newPage();
      await enter(newDevice, url, 'Duel Host', true);
      assert.equal(await newDevice.evaluate(() => Thinkoff.online.state.me.wins), 1);
    } finally {
      await loginContext.close();
    }
    console.log('Duel: rejoined original round, rejected replays, awarded 2 round points and 1 saved win');
  } finally {
    await guestContext.close();
    await hostContext.close();
  }
}

async function main() {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'thinkoff-duel-'));
  const probe = net.createServer();
  await new Promise((resolve, reject) => probe.once('error', reject).listen(0, '127.0.0.1', resolve));
  const { port } = probe.address();
  await new Promise((resolve) => probe.close(resolve));
  const url = `http://127.0.0.1:${port}/`;
  const server = spawn(process.env.PYTHON || 'python3', ['server/thinkoff.py', '--host', '127.0.0.1', '--port', port], {
    cwd: root,
    env: { ...process.env, THINKOFF_DATA: path.join(directory, 'record.json'), THINKOFF_KV_URL: '', THINKOFF_KV_TOKEN: '' },
    stdio: ['ignore', 'inherit', 'inherit']
  });
  const serverStopped = new Promise((resolve) => server.once('close', resolve));
  const deadline = setTimeout(() => {
    console.error('Thinkoff browser test timed out');
    server.kill();
    process.exit(1);
  }, 90000);
  let browser;
  try {
    let ready = false;
    for (let attempt = 0; attempt < 50 && !ready; attempt++) {
      ready = await fetch(url + 'api/health').then((res) => res.ok, () => false);
      if (!ready) await delay(100);
    }
    assert.ok(ready, 'local Thinkoff server failed to start');
    browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
    const errors = [];
    await checkSolo(browser, url, desktop, errors);
    await checkSolo(browser, url, mobile, errors);
    await checkDuel(browser, url, errors);
    const record = JSON.parse(await fs.readFile(path.join(directory, 'record.json'), 'utf8'));
    const players = Object.values(record.players).sort((a, b) => b.wins - a.wins);
    assert.deepEqual(players.map(({ name, wins, losses, duels }) => [name, wins, losses, duels]), [
      ['Duel Host', 1, 0, 1], ['Duel Guest', 0, 1, 1]
    ]);
    assert.deepEqual(errors, []);
  } finally {
    server.kill();
    try {
      if (browser) await browser.close();
    } finally {
      await serverStopped;
      await fs.rm(path.join(directory, 'record.json'), { force: true });
      await fs.rmdir(directory);
      clearTimeout(deadline);
    }
  }
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
