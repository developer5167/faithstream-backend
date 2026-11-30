/**
 * Every API route, mounted once on one router. app.js serves it at both
 * /api/v1 (current version) and /api (kept for installed app builds).
 * scripts/openapi.js reads MOUNTS to generate docs/openapi.json.
 */
const express = require('express');
const { looseLimiter, contentLimiter, adminLimiter } = require('../middlewares/rateLimiter');

/** [path, rate limiter or null, router] */
const MOUNTS = [
  ['/auth',             looseLimiter,   require('./auth.routes')],
  ['/advertiser-auth',  looseLimiter,   require('./advertiser_auth.routes')],
  ['/home',             looseLimiter,   require('./home.routes')],
  ['/search',           looseLimiter,   require('./search.routes')],
  ['/users',            looseLimiter,   require('./user.routes')],
  ['/artist',           contentLimiter, require('./artist.routes')],
  ['/artists',          contentLimiter, require('./artist.routes')],
  ['/songs',            contentLimiter, require('./song.routes')],
  ['/albums',           contentLimiter, require('./album.routes')],
  ['/admin',            adminLimiter,   require('./admin.routes')],
  ['/subscriptions',    contentLimiter, require('./subscription.routes')],
  ['/stream',           looseLimiter,   require('./stream.routes')],
  ['/payouts',          adminLimiter,   require('./payout.routes')],
  ['/complaints',       contentLimiter, require('./complaint.routes')],
  ['/support',          contentLimiter, require('./supportTicket.routes')],
  ['/disputes',         adminLimiter,   require('./dispute.routes')],
  ['/favorites',        contentLimiter, require('./favorite.routes')],
  ['/notifications',    contentLimiter, require('./notification.routes')],
  ['/notification',     contentLimiter, require('./notification.routes')],
  ['/library',          contentLimiter, require('./library.routes')],
  ['/playlists',        contentLimiter, require('./playlist.routes')],
  ['/upload',           contentLimiter, require('./upload.routes')],
  ['/albums/tracks',    contentLimiter, require('./tracks.routes')],
  ['/artist/verified',  contentLimiter, require('./verified_artist.routes')],
  ['/follow',           contentLimiter, require('./follow.routes')],
  ['/share',            looseLimiter,   require('./redirect.routes')],
  ['/ads',              looseLimiter,   require('./ad.routes')],
  ['/wallet',           contentLimiter, require('./wallet.routes')],
  ['/app',              looseLimiter,   require('./app.routes')],
  ['/song-suggestions', contentLimiter, require('./songSuggestion.routes')],
  // Health: no rate limiter, load balancers and uptime monitors poll it.
  //   /health/live   process is up
  //   /health/ready  can serve traffic (database + Redis, not shutting down)
  //   /health        full report incl. background worker and queue backlogs
  ['/health',           null,           require('./health.routes')],
];

function buildApiRouter() {
  const api = express.Router();
  for (const [path, limiter, router] of MOUNTS) {
    if (limiter) api.use(path, limiter, router);
    else api.use(path, router);
  }
  return api;
}

/**
 * Every route as { mount, method, path (full, Express syntax), routePath, handles },
 * handles including the router-level middlewares that run before it.
 * Used by scripts/openapi.js and the route-rule tests.
 */
function routeTable() {
  const out = [];
  for (const [mount, , router] of MOUNTS) {
    const shared = [];
    for (const layer of router.stack) {
      if (!layer.route) { shared.push(layer.handle); continue; }
      const { route } = layer;
      for (const method of Object.keys(route.methods)) {
        if (method === '_all') continue;
        const path = (mount + route.path).replace(/\/$/, '') || '/';
        out.push({ mount, method, path, routePath: route.path, handles: [...shared, ...route.stack.map((l) => l.handle)] });
      }
    }
  }
  return out;
}

module.exports = { MOUNTS, buildApiRouter, routeTable };
