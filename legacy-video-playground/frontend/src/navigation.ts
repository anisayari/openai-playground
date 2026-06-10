/** Top bar variant selected from the current URL. */
export function topVariantForPath(pathname: string): 'library' | 'pipeline' | 'editor' | 'health' {
  if (pathname.startsWith('/projects')) return 'library';
  if (pathname.startsWith('/editor')) return 'editor';
  if (pathname.startsWith('/health')) return 'health';
  return 'pipeline';
}
