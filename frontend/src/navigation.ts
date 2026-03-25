/** Variante de la barre du haut selon l’URL. */
export function topVariantForPath(pathname: string): 'library' | 'pipeline' | 'editor' | 'health' {
  if (pathname.startsWith('/projets')) return 'library';
  if (pathname.startsWith('/editor')) return 'editor';
  if (pathname.startsWith('/health')) return 'health';
  return 'pipeline';
}
