/**
 * Client de l'API de recherche de HAL pour la doctrine universitaire en accès
 * ouvert (SHS/droit).
 *
 * La requête porte les termes discriminants de `termes.json` (voir `termes.ts`),
 * cherchés dans le titre, les mots-clés et le résumé, et se restreint par trois
 * filtres : le domaine SHS/droit, les types de dépôt retenus (article, ouvrage,
 * chapitre d'ouvrage) et une année de production minimale. La pagination suit
 * `cursorMark` jusqu'à ce que la source rende le même curseur. Aucun filtre par
 * matière n'est fait ici : le client rend les dépôts tels que HAL les sert.
 *
 * Ce module est exporté pour la veille de HAL (#187), qui réutilisera la même
 * construction de requête et la même lecture typée.
 */

import { fetchReseau } from "../reseau.ts";

/** Hôte de l'API de recherche de HAL ; aucune clé n'est nécessaire. */
export const BASE_HAL = "https://api.archives-ouvertes.fr/search/";

/** `User-Agent` générique, identique aux autres corpus. */
export const AGENT =
  "vitrine/0.1 (veille juridique; +https://github.com/Beccariavf/vitrine)";

/**
 * Champs demandés à HAL. `halIdSameAs_s` et `isbn_s` s'ajoutent à la liste
 * vérifiée : sans eux, le regroupement des versions liées et la reconnaissance
 * d'une version publiée par son ISBN ne peuvent pas être lus.
 */
export const CHAMPS_HAL: readonly string[] = [
  "halId_s",
  "docid",
  "title_s",
  "authFullName_s",
  "journalTitle_s",
  "bookTitle_s",
  "producedDate_s",
  "docType_s",
  "licence_s",
  "submitType_s",
  "fileMain_s",
  "abstract_s",
  "keyword_s",
  "doiId_s",
  "uri_s",
  "isbn_s",
  "halIdSameAs_s",
];

/** Filtres fixes : domaine, types de dépôt et année minimale. */
export const FILTRES_HAL: readonly string[] = [
  "domain_s:*shs.droit*",
  "docType_s:(ART OR COUV OR OUV)",
  "producedDateY_i:[2014 TO *]",
];

/** Nombre de dépôts par page, plafond de l'API. */
export const ROWS_HAL = 500;

/**
 * Forme d'un identifiant de dépôt HAL. Le préfixe est celui de la collection de
 * dépôt (`hal-…` pour les dépôts génériques, `halshs-…` pour les SHS, `lirmm-…`
 * pour un laboratoire) : le corpus réel en compte 950 `halshs-*` sur 2 629.
 */
export const ID_HAL = /^[a-z][a-z0-9]*-[0-9]+$/;

/** Une valeur HAL : les champs multivalués arrivent en tableau. */
export type ValeurHal = string | string[] | undefined;

/**
 * Dépôt HAL tel que le lit le corpus. Les champs restent facultatifs sauf
 * l'identifiant : HAL omet un champ absent du dépôt plutôt que de le rendre vide.
 */
export type DepotHal = {
  halId_s: string;
  docid?: ValeurHal;
  title_s?: ValeurHal;
  authFullName_s?: ValeurHal;
  journalTitle_s?: ValeurHal;
  bookTitle_s?: ValeurHal;
  producedDate_s?: ValeurHal;
  docType_s?: ValeurHal;
  licence_s?: ValeurHal;
  submitType_s?: ValeurHal;
  fileMain_s?: ValeurHal;
  abstract_s?: ValeurHal;
  keyword_s?: ValeurHal;
  doiId_s?: ValeurHal;
  uri_s?: ValeurHal;
  isbn_s?: ValeurHal;
  halIdSameAs_s?: ValeurHal;
};

/** Réponse de recherche lue, une page à la fois. */
export type ReponseHal = {
  numFound: number | null;
  docs: DepotHal[];
  nextCursorMark: string;
};

/** Réponse texte minimale d'un `fetch`, injectable en test. */
export type FetchHal = (
  url: string,
  init?: RequestInit,
) => Promise<{ ok: boolean; status: number; text(): Promise<string> }>;

export type OptionsInterrogerHal = {
  termes: readonly string[];
  rows?: number;
  cursorMark?: string;
  /** Filtres ajoutés aux trois filtres fixes (la veille y borne la date de dépôt). */
  filtres?: readonly string[];
  fetchHal?: FetchHal;
  /** Attente injectable : les tests la remplacent par une fonction vide. */
  attendre?: (ms: number) => Promise<void>;
  /** Attente avant chaque requête, 1 000 ms par défaut (une requête par seconde). */
  pauseEntreMs?: number;
};

/** Vrai pour un objet non nul qui n'est pas un tableau. */
function estObjet(valeur: unknown): valeur is Record<string, unknown> {
  return typeof valeur === "object" && valeur !== null && !Array.isArray(valeur);
}

/** Échappe une phrase pour la syntaxe entre guillemets de HAL. */
function echapper(terme: string): string {
  return terme.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

/**
 * Construit l'URL complète d'une page : les termes discriminants sont cherchés
 * dans le titre, les mots-clés et le résumé, avec les trois filtres fixes, un tri
 * stable et un curseur de pagination.
 */
export function construireRequete(options: {
  termes: readonly string[];
  rows?: number;
  cursorMark?: string;
  /** Filtres ajoutés aux trois filtres fixes, dans l'ordre reçu. */
  filtres?: readonly string[];
}): string {
  const termes = options.termes.map((terme) => terme.trim()).filter((terme) => terme !== "");
  if (termes.length === 0) {
    throw new Error("Requête HAL sans terme : `termes.json` est vide");
  }
  const groupe = (champ: string): string =>
    `${champ}:(${termes.map((terme) => `"${echapper(terme)}"`).join(" OR ")})`;
  const q = `${groupe("title_t")} OR ${groupe("keyword_t")} OR ${groupe("abstract_t")}`;

  const url = new URL(BASE_HAL);
  url.searchParams.set("q", q);
  for (const filtre of [...FILTRES_HAL, ...(options.filtres ?? [])]) {
    url.searchParams.append("fq", filtre);
  }
  url.searchParams.set("fl", CHAMPS_HAL.join(","));
  url.searchParams.set("rows", String(options.rows ?? ROWS_HAL));
  url.searchParams.set("cursorMark", options.cursorMark ?? "*");
  url.searchParams.set("sort", "docid asc");
  return url.toString();
}

/**
 * Interroge HAL une fois. Une réponse non 2xx, un corps illisible ou un `docs`
 * qui n'est pas un tableau arrêtent la lecture en nommant l'URL : le corpus ne
 * devine jamais une page manquante.
 */
export async function interrogerHal(
  options: OptionsInterrogerHal,
): Promise<ReponseHal> {
  const cursorMark = options.cursorMark ?? "*";
  const url = construireRequete({
    termes: options.termes,
    ...(options.rows === undefined ? {} : { rows: options.rows }),
    ...(options.filtres === undefined ? {} : { filtres: options.filtres }),
    cursorMark,
  });
  const pause = options.pauseEntreMs ?? 1000;
  if (pause > 0) await (options.attendre ?? attendreMs)(pause);

  const fetchImpl =
    options.fetchHal ??
    ((adresse: string, init?: RequestInit) =>
      fetchReseau()(adresse, init) as unknown as ReturnType<FetchHal>);
  const reponse = await fetchImpl(url, {
    headers: { "user-agent": AGENT, accept: "application/json" },
  });
  if (!reponse.ok) {
    throw new Error(`HAL ${url} : HTTP ${reponse.status}`);
  }
  let texte: string;
  try {
    texte = await reponse.text();
  } catch (error) {
    const cause = error instanceof Error ? error.message : String(error);
    throw new Error(`HAL ${url} : corps illisible (${cause})`);
  }
  let valeur: unknown;
  try {
    valeur = JSON.parse(texte);
  } catch {
    throw new Error(`HAL ${url} : réponse illisible (JSON invalide)`);
  }
  // HAL enveloppe la page dans `response` (`{ response: { numFound, docs }, nextCursorMark }`) ;
  // le curseur de la page suivante, lui, est à la racine de la réponse.
  const racine = estObjet(valeur) ? valeur : undefined;
  const enveloppe = racine?.response;
  if (racine === undefined || !estObjet(enveloppe) || !Array.isArray(enveloppe.docs)) {
    throw new Error(`HAL ${url} : réponse illisible (response.docs absent ou non tableau)`);
  }
  const docs = enveloppe.docs.filter(estObjet).map((doc) => doc as unknown as DepotHal);
  const numFound = typeof enveloppe.numFound === "number" ? enveloppe.numFound : null;
  const suivant =
    typeof racine.nextCursorMark === "string" && racine.nextCursorMark !== ""
      ? racine.nextCursorMark
      : cursorMark;
  return { numFound, docs, nextCursorMark: suivant };
}

function attendreMs(ms: number): Promise<void> {
  return new Promise((reussir) => setTimeout(reussir, ms));
}
