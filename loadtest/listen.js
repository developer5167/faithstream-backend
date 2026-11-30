/**
 * k6 load test: listeners using the app.
 *
 *   APP_ENV=staging node scripts/loadtest-seed.js --yes        # once, writes loadtest/tokens.json
 *   k6 run -e BASE_URL=https://api-staging.faithstream.sotersystems.in loadtest/listen.js
 *
 * Each virtual user is a signed-in listener: opens the app, loads home,
 * searches, starts a song, logs the play. Never run this against
 * production. Thresholds below are the targets; k6 exits non-zero if one
 * is missed. Rate limits are per IP, so from one machine expect 429s
 * above ~200 requests/min per route group unless the API trusts an
 * X-Forwarded-For you set (only on a local stack).
 */
import http from 'k6/http';
import { check, group, sleep } from 'k6';
import { SharedArray } from 'k6/data';

const BASE = `${(__ENV.BASE_URL || 'http://localhost:9000').replace(/\/$/, '')}/api/v1`;
const data = new SharedArray('seed', () => [JSON.parse(open('./tokens.json'))]);

export const options = {
  scenarios: {
    listeners: {
      executor: 'ramping-vus',
      stages: [
        { duration: '1m', target: Number(__ENV.VUS || 50) },
        { duration: __ENV.HOLD || '3m', target: Number(__ENV.VUS || 50) },
        { duration: '30s', target: 0 },
      ],
    },
  },
  thresholds: {
    http_req_failed: ['rate<0.01'],
    'http_req_duration{name:bootstrap}': ['p(95)<300'],
    'http_req_duration{name:home}': ['p(95)<500'],
    'http_req_duration{name:search}': ['p(95)<500'],
    'http_req_duration{name:stream-url}': ['p(95)<300'],
    'http_req_duration{name:log}': ['p(95)<200'],
  },
};

const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

export default function () {
  const { tokens, songIds, words } = data[0];
  const headers = { Authorization: `Bearer ${tokens[(__VU - 1) % tokens.length]}`, 'Content-Type': 'application/json' };
  if (__ENV.SPOOF_IP) headers['X-Forwarded-For'] = `10.${__VU % 250}.${Math.floor(__VU / 250)}.1`;
  const get = (path, name, extra = {}) => http.get(`${BASE}${path}`, { headers, tags: { name }, ...extra });

  group('open app', () => {
    check(get('/app/bootstrap', 'bootstrap'), { 'bootstrap 200': (r) => r.status === 200 });
    check(get('/home', 'home'), { 'home 200': (r) => r.status === 200 });
  });
  sleep(1 + Math.random() * 2);

  group('search', () => {
    check(get(`/search?q=${pick(words)}`, 'search'), { 'search 200': (r) => r.status === 200 });
  });
  sleep(1 + Math.random() * 2);

  group('play', () => {
    const song = pick(songIds);
    const url = get(`/stream/${song}/url`, 'stream-url', { responseCallback: http.expectedStatuses(200, 403) });
    // Free listeners hit the daily limit (403) on repeats: expected, not an error.
    check(url, { 'stream url 200/403': (r) => r.status === 200 || r.status === 403 });
    const log = http.post(`${BASE}/stream/log`, JSON.stringify({ song_id: song, duration_listened: 31 }), { headers, tags: { name: 'log' } });
    check(log, { 'log 200': (r) => r.status === 200 });
  });
  sleep(2 + Math.random() * 3);
}
