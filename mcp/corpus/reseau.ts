/**
 * Délais par défaut des appels réseau du corpus.
 *
 * Un appel ordinaire (liste, page, API, document) est borné à 60 s. Les
 * archives et gros fichiers (DILA, CADA, parquet CNIL) peuvent durer jusqu'à
 * 30 min. Un `signal` déjà fourni par l'appelant reste maître.
 */

/** Délai d'un appel réseau ordinaire, en millisecondes. */
export const DELAI_RESEAU_MS = 60_000;

/** Délai d'un téléchargement d'archive ou de gros fichier, en millisecondes. */
export const DELAI_GROS_FICHIER_MS = 30 * 60_000;

export type FetchReseau = (url: string, init?: RequestInit) => Promise<Response>;

/** `fetch` global borné dans le temps ; un `signal` déjà fourni est respecté. */
export function fetchReseau(delaiMs: number = DELAI_RESEAU_MS): FetchReseau {
  return (url, init = {}) =>
    fetch(url, {
      ...init,
      signal: init.signal ?? AbortSignal.timeout(delaiMs),
    });
}
