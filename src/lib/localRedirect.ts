import { NextResponse } from "next/server";

/**
 * Redirect to a path on whatever address the browser is using.
 *
 * Behind a reverse proxy `request.url` holds the server's internal address
 * (localhost:3000), so an absolute URL built from it sends people there.
 */
export function localRedirect(path: string): NextResponse {
  return new NextResponse(null, { status: 307, headers: { Location: path } });
}
