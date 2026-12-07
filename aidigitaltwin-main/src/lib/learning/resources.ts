import { safeExternalUrl } from '@/lib/security/safe-url';

export function presentLearningResources<T extends { url: string | null }>(resources: T[]) {
  const safe = resources.map((resource) => ({ ...resource, url: resource.url ? safeExternalUrl(resource.url) : null }));
  return { resources: safe, resourceState: safe.length ? 'available' as const : 'empty' as const };
}
