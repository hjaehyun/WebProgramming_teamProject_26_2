import { cartoonJob } from "@/server/cartoon-handlers";
import { cronAuthorized } from "@/server/core/http";
import { purgeAllExpiredTrash } from "@/server/trash-purge";
export const runtime = "nodejs";
export const maxDuration = 300;
// The daily cron always runs, while the picture worker is only called when a picture is waiting,
// so expired trash is purged here too. Start both together and await cleanup before responding:
// its budget must not be added to the cartoon's news and image generation budgets.
async function daily(request: Request) {
  if (!cronAuthorized(request)) return cartoonJob(request);
  const cleanup = purgeAllExpiredTrash().catch(() => { console.warn("Trash purge deferred"); });
  try { return await cartoonJob(request); }
  finally { await cleanup; }
}
export const GET = daily;
export const POST = daily;
