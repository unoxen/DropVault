export function getPathname(url: string): string {
  const qIndex = url.indexOf('?');
  return qIndex === -1 ? url : url.slice(0, qIndex);
}

export function matchesPathPrefix(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

export function isApiPath(url: string): boolean {
  return matchesPathPrefix(getPathname(url), '/api');
}

export function isApiOrTestPath(url: string): boolean {
  const pathname = getPathname(url);
  return matchesPathPrefix(pathname, '/api') || matchesPathPrefix(pathname, '/__test');
}
