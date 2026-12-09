// GET /api/hwo: shared snapshot of the latest NWS Peachtree City Hazardous
// Weather Outlook (drives the Spotter Activation card). See _snapshot.js.
import { serveSnapshot } from './_snapshot.js';

export function onRequestGet(context) {
  return serveSnapshot('hwo', context);
}
