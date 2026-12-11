/**
 * Termes discriminants du corpus `hal`, par matière.
 *
 * `veille/themes.json` porte les termes de la veille généraliste : plusieurs y
 * sont des mots du droit commun (« consentement », « portabilité »,
 * « sous-traitant », « vie privée »…), qui ramenaient au corpus des dépôts hors
 * sujet. Ce fichier-ci ne garde que des termes propres au droit du numérique :
 * noms d'instruments, expressions multi-mots et notions techniques. La requête
 * HAL et le rattachement d'un dépôt n'utilisent que lui.
 *
 * `termes.json` n'est pas modifié par la synchronisation : une passe ne fait que
 * le lire.
 */

import { readFileSync } from "node:fs";

/** Les termes d'une matière ; `id` est celui de `veille/themes.json`. */
export type TermesMatiere = { id: string; termes: string[] };

/**
 * Lit et valide `termes.json`. Une entrée vide, un identifiant dupliqué ou un
 * terme dupliqué dans une matière est une erreur : la requête en dépend.
 */
export function lireTermes(chemin: string): TermesMatiere[] {
  let valeur: unknown;
  try {
    valeur = JSON.parse(readFileSync(chemin, "utf8"));
  } catch (error) {
    const cause = error instanceof Error ? error.message : String(error);
    throw new Error(`Termes HAL illisibles ${chemin} : ${cause}`);
  }
  if (typeof valeur !== "object" || valeur === null || Array.isArray(valeur)) {
    throw new Error(`Termes HAL invalides ${chemin} : objet attendu`);
  }
  const entrees = (valeur as { termes?: unknown }).termes;
  if (!Array.isArray(entrees) || entrees.length === 0) {
    throw new Error(`Termes HAL invalides ${chemin} : tableau « termes » attendu`);
  }

  const ids = new Set<string>();
  return entrees.map((entree, index) => {
    if (typeof entree !== "object" || entree === null || Array.isArray(entree)) {
      throw new Error(`Termes HAL invalides ${chemin} : entrée #${index} non objet`);
    }
    const { id, termes } = entree as { id?: unknown; termes?: unknown };
    if (typeof id !== "string" || !/^[a-z0-9-]+$/.test(id)) {
      throw new Error(`Termes HAL invalides ${chemin} : entrée #${index} sans id valide`);
    }
    if (ids.has(id)) {
      throw new Error(`Termes HAL invalides ${chemin} : id dupliqué « ${id} »`);
    }
    ids.add(id);
    if (!Array.isArray(termes) || termes.length === 0) {
      throw new Error(`Termes HAL invalides ${chemin} : « ${id} » sans terme`);
    }
    const lus: string[] = [];
    const vus = new Set<string>();
    for (const terme of termes) {
      if (typeof terme !== "string" || terme.trim() === "") {
        throw new Error(`Termes HAL invalides ${chemin} : « ${id} » porte un terme vide`);
      }
      const propre = terme.trim();
      if (vus.has(propre)) {
        throw new Error(`Termes HAL invalides ${chemin} : « ${id} » répète « ${propre} »`);
      }
      vus.add(propre);
      lus.push(propre);
    }
    return { id, termes: lus };
  });
}

/** Termes de toutes les matières, dédoublonnés dans l'ordre du fichier. */
export function termesDeRequete(matieres: readonly TermesMatiere[]): string[] {
  const termes: string[] = [];
  const vus = new Set<string>();
  for (const matiere of matieres) {
    for (const terme of matiere.termes) {
      const propre = terme.trim();
      if (propre === "" || vus.has(propre)) continue;
      vus.add(propre);
      termes.push(propre);
    }
  }
  return termes;
}
