export function clientIp(req: Request): string {
  if (process.env.TRUST_PROXY !== 'false') {
    const forwarded = req.headers.get('x-forwarded-for');
    const candidate = forwarded?.split(',')[0]?.trim();
    if (candidate) return candidate;
  }
  return 'socket';
}
