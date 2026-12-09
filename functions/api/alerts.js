// GET /api/alerts: shared snapshot of active NWS Peachtree City alerts.
// See functions/api/_snapshot.js.
import { serveSnapshot } from './_snapshot.js';

export function onRequestGet(context) {
  return serveSnapshot('alerts', context);
}
