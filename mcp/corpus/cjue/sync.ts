/**
 * Synchronise le corpus CJUE depuis CELLAR.
 *
 * La liste vient d'une requête SPARQL sur la matière « protection des données
 * personnelles » et deux notions fines ; chaque décision est ensuite lue en
 * XHTML, puis en HTML patrimonial pour les arrêts anciens, en français d'abord
 * puis en anglais, et mise en cache sous `data/raw/cjue/`. Une décision absente
 * dans toutes les formes et langues (404) ou vide est écartée et comptée ; une
 * panne d'un document n'emporte pas les autres. Le corpus n'est écrit qu'après
 * validation de toutes ses unités.
 */

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { resolve } from "node:path";
import type { FetchLike } from "../../../veille/fetch.ts";
import { fetchReseau } from "../reseau.ts";
import { validerUnitesCorpus } from "../parse.ts";
import type { Unite } from "../parse.ts";
import {
  ECARTES_CJUE_VIDES,
  classerEntree,
  typeCelex,
  fetchListe,
  lireListe,
} from "./liste.ts";
import type { DescripteurCjue, EcartesCjue, EntreeCjue, MotifEcartCjue } from "./liste.ts";
import { dateDecisionCjue, formatCapture, langueCapture, unitesCjue } from "./parse.ts";
import { acteCiteRetenu } from "./pertinence.ts";

const ICI = dirname(fileURLToPath(import.meta.url));

/** Racine du dépôt, résolue depuis ce fichier et non depuis le répertoire courant. */
export const RACINE = fileURLToPath(new URL("../../..", import.meta.url));

/** Dossier du corpus sous `data/corpus/`. */
export const DOSSIER_CORPUS = join("data", "corpus", "cjue");
/** Dossier du cache des représentations, non commité. */
export const DOSSIER_BRUT = join("data", "raw", "cjue");

const DATE_ISO = /^\d{4}-\d{2}-\d{2}$/;
const CELEX = /^6[a-zA-Z0-9()]+$/;

/** Provenance écrite au manifeste. */
const SOURCE = "CELLAR / EUR-Lex — SPARQL, rendu XHTML puis HTML patrimonial, français puis anglais";

export type EtatCjue = {
  liste_sha256: string;
  lu_le: string | null;
  date_extraction: string | null;
  cache: number;
};

export type DocumentEcartCjue = { celex: string; motif: MotifEcartCjue };

export type CouvertureCjue = {
  source: string;
  matiere: { uri: string; libelle: string };
  notions: Array<{ uri: string; libelle: string }>;
  /** Filtre historique et filtre élargi, avec leurs comptes (#143). */
  filtre: {
    historique: { matiere: string; notions: string[] };
    elargi: { actes_cites: string[]; regle: string };
    union: string;
    /** Décisions retenues par le seul critère élargi. */
    ajouts_par_critere: Record<string, number>;
    /** Décisions déjà retenues par le filtre historique qui portent aussi le critère. */
    deja_presents_par_critere: Record<string, number>;
    /** Décisions retenues par origine, une décision comptée par origine. */
    decisions_par_origine: Record<string, number>;
  };
  /** CELEX ajoutés hors classement CELLAR, et combien ont été retenus. */
  celex_complementaires: string[];
  complementaires_ajoutes: number;
  /** Langue de lecture préférée, la première du descripteur. */
  langue: string;
  /** Décisions retenues par langue du texte capturé. */
  langues: Record<string, number>;
  /** Décisions dont le texte n'est pas français, par CELEX. */
  documents_langues: Record<string, string>;
  types_retenus: Record<string, string>;
  /** Période observée sur les unités : aucune borne n'est demandée. */
  periode: { date_min: string; date_max: string | null };
  exclusions: EcartesCjue;
  veille: { entrees: number; ajoutees: number };
  documents_ecartes: DocumentEcartCjue[];
  limite: number | null;
};

export type ManifesteCjue = {
  corpus: string;
  nom: string;
  titre: string;
  source: string;
  date_extraction: string;
  licence: string;
  langue: string;
  documents: number;
  fragments: number;
  documents_lus: number;
  exclusions: EcartesCjue;
  couverture: CouvertureCjue;
};

export type SyncCjueOptions = {
  rootDir?: string;
  descripteurPath?: string;
  date?: string;
  /** Ne lit que les N premières décisions retenues, pour un essai. */
  limite?: number;
  dryRun?: boolean;
  fetchImpl?: FetchLike;
  /** Réponse SPARQL déjà lue : les tests remplacent le réseau. */
  reponseListe?: unknown;
  /** XHTML ou HTML patrimonial par CELEX, quand l'appelant connaît déjà les captures. */
  reponsesXhtml?: Record<string, string>;
  /** Remplace la liste de CELEX complémentaires du descripteur (tests). */
  complementaires?: string[];
};

export type ResultatCjue = {
  documents: number;
  fragments: number;
  documentsLus: number;
  ecartes: EcartesCjue;
  documentsEcartes: DocumentEcartCjue[];
  appels: { liste: number; documents: number };
  ecrit: boolean;
  manifestPath: string;
  unitesPath: string;
  /** Décisions retenues par le seul critère élargi (citation d'un acte). */
  ajoutsParCritere: Record<string, number>;
  /** Décisions déjà présentes (matière, notion, veille ou complémentaire) qui portent aussi le critère. */
  dejaPresentsParCritere: Record<string, number>;
};

/** Identifiants CELEX des décisions CJUE publiées par la veille. */
export function entreesVeilleCjue(rootDir: string): Array<{ celex: string; date: string }> {
  const racine = join(rootDir, "data", "entries");
  if (!existsSync(racine)) return [];
  const sortie: Array<{ celex: string; date: string }> = [];
  const visiter = (dossier: string): void => {
    for (const entree of readdirSync(dossier, { withFileTypes: true })) {
      const chemin = join(dossier, entree.name);
      if (entree.isDirectory()) {
        visiter(chemin);
        continue;
      }
      if (!entree.name.endsWith(".json")) continue;
      try {
        const valeur: unknown = JSON.parse(readFileSync(chemin, "utf8"));
        const liste = Array.isArray(valeur) ? valeur : [valeur];
        for (const element of liste) {
          if (typeof element !== "object" || element === null) continue;
          const { source, url, publishedAt } = element as {
            source?: unknown;
            url?: unknown;
            publishedAt?: unknown;
          };
          if (source !== "cjue" || typeof url !== "string") continue;
          const celex = /CELEX:([^/?#]+)/.exec(url)?.[1];
          const date = typeof publishedAt === "string" ? publishedAt.slice(0, 10) : "";
          if (celex !== undefined && DATE_ISO.test(date)) sortie.push({ celex, date });
        }
      } catch {
        // Une entrée illisible ne bloque pas la collecte.
      }
    }
  };
  visiter(racine);
  return sortie;
}

/** Lit le descripteur CJUE. */
export function lireDescripteurCjue(chemin: string): DescripteurCjue {
  return JSON.parse(readFileSync(chemin, "utf8")) as DescripteurCjue;
}

/** Nombre de lignes non vides d'un fichier ; `0` s'il est absent. */
function lireNombreLignes(chemin: string): number {
  try {
    return readFileSync(chemin, "utf8").split("\n").filter((ligne) => ligne.trim() !== "").length;
  } catch {
    return 0;
  }
}

/** Écrit un fichier UTF-8 s'il n'a pas déjà exactement ce contenu. */
function ecrireSiChange(chemin: string, contenu: string): boolean {
  try {
    if (readFileSync(chemin, "utf8") === contenu) return false;
  } catch {
    // Absent : on l'écrit plus bas.
  }
  mkdirSync(dirname(chemin), { recursive: true });
  const temporaire = `${chemin}.tmp`;
  try {
    writeFileSync(temporaire, contenu, "utf8");
    renameSync(temporaire, chemin);
  } finally {
    if (existsSync(temporaire)) rmSync(temporaire, { force: true });
  }
  return true;
}

function dateDuJour(instant = new Date()): string {
  return instant.toISOString().slice(0, 10);
}

/** Empreinte de la liste lue : elle décide de l'inutilité d'une seconde passe. */
export function empreinteListe(
  entrees: readonly EntreeCjue[],
  complementaires: readonly string[] = [],
): string {
  return createHash("sha256")
    .update(
      [
        ...entrees.map((entree) => `${entree.celex}\t${entree.date}`),
        ...complementaires.map((celex) => `${celex}\tmanuel`),
      ].join("\n"),
    )
    .digest("hex");
}

function cheminCache(rootDir: string, celex: string, extension: "xhtml" | "html"): string {
  return join(rootDir, DOSSIER_BRUT, `${celex}.${extension}`);
}

/** Lit la capture en cache d'un CELEX, XHTML moderne ou HTML patrimonial. */
export function lireCapture(rootDir: string, celex: string): string | null {
  for (const extension of ["xhtml", "html"] as const) {
    try {
      return readFileSync(cheminCache(rootDir, celex, extension), "utf8");
    } catch {
      // Essayer l'autre forme.
    }
  }
  return null;
}

/** Marqueur d'une décision absente dans toutes les formes et langues : elle n'est pas redemandée. */
function cheminRefus(rootDir: string, celex: string): string {
  return join(rootDir, DOSSIER_BRUT, `${celex}.absente.json`);
}

/** Représentations demandées, dans l'ordre : XHTML moderne puis HTML patrimonial. */
const FORMES = ["application/xhtml+xml", "text/html"] as const;

/** Marqueurs acceptés : `xhtml_absent`, et son ancien nom, rejoué s'il est antérieur au repli HTML. */
const MOTIFS_REFUS = new Set(["xhtml_absent", "version_francaise_absente"]);

/**
 * Motif d'un refus déjà consigné pour ce CELEX, `null` sinon. Un marqueur écrit
 * avant le repli HTML ne porte pas les formes demandées : il est rejoué, sans
 * quoi une décision servie en HTML patrimonial resterait exclue pour toujours.
 */
export function lireRefus(rootDir: string, celex: string): "xhtml_absent" | null {
  try {
    const valeur = JSON.parse(readFileSync(cheminRefus(rootDir, celex), "utf8")) as {
      motif?: unknown;
      formes?: unknown;
    };
    const formes = valeur.formes;
    const durable =
      typeof valeur.motif === "string" &&
      MOTIFS_REFUS.has(valeur.motif) &&
      Array.isArray(formes) &&
      formes.length === FORMES.length &&
      formes.every((forme, index) => forme === FORMES[index]);
    return durable ? "xhtml_absent" : null;
  } catch {
    return null;
  }
}

/** Nombre de captures déjà en cache, XHTML moderne et HTML patrimonial. */
export function compterCache(rootDir: string): number {
  const dossier = join(rootDir, DOSSIER_BRUT);
  if (!existsSync(dossier)) return 0;
  return readdirSync(dossier).filter(
    (nom) =>
      (nom.endsWith(".xhtml") || nom.endsWith(".html")) &&
      CELEX.test(nom.slice(0, nom.lastIndexOf("."))),
  ).length;
}

/**
 * Télécharge la représentation d'un CELEX dans l'ordre des langues : le rendu
 * XHTML moderne d'abord, puis le HTML patrimonial servi aux arrêts anciens,
 * avant de passer à la langue suivante. Un 404 ou un texte vide fait essayer
 * la suite ; seul un 404 sur les deux formes dans toutes les langues vaut
 * `xhtml_absent`. Une panne réseau ou un 5xx rend `echec_telechargement` sans
 * rien consigner de durable : la décision est redemandée à la passe suivante,
 * et un français momentanément en panne n'est jamais remplacé par l'anglais. Un
 * `429` interrompt la passe : le quota CELLAR est transitoire et ne doit pas
 * passer pour un échec de document.
 */
export async function telechargerCjue(
  celex: string,
  langues: readonly string[],
  fetchImpl: FetchLike = fetchReseau(),
): Promise<
  | { texte: string; langue: string }
  | { motif: "xhtml_absent" | "echec_telechargement" }
> {
  const formes = FORMES;
  let absences = 0;
  for (const langue of langues) {
    for (const accept of formes) {
      const reponse = await fetchImpl(`https://publications.europa.eu/resource/celex/${celex}`, {
        headers: { Accept: accept, "Accept-Language": langue },
      }).catch(() => null);
      if (reponse === null) return { motif: "echec_telechargement" };
      if (reponse.status === 429) {
        throw new Error(
          "CELLAR : HTTP 429 (quota) — le corpus existant reste intact, relancez plus tard",
        );
      }
      if (reponse.status === 404) {
        absences += 1;
        continue;
      }
      if (!reponse.ok) return { motif: "echec_telechargement" };
      const texte = await reponse.text();
      if (texte.trim() === "") continue;
      return { texte, langue };
    }
  }
  return absences === langues.length * formes.length
    ? { motif: "xhtml_absent" }
    : { motif: "echec_telechargement" };
}

/**
 * Synchronise le corpus. Une liste inchangée et un cache complet ne déclenchent
 * aucune lecture de décision ; la liste, elle, est toujours redemandée.
 */
export async function syncCjue(options: SyncCjueOptions = {}): Promise<ResultatCjue> {
  const rootDir = options.rootDir ?? RACINE;
  const descripteur = lireDescripteurCjue(
    options.descripteurPath ?? join(ICI, "descripteur.json"),
  );
  const dateExtraction = options.date ?? dateDuJour();
  if (!DATE_ISO.test(dateExtraction) || Number.isNaN(Date.parse(dateExtraction))) {
    throw new Error(`Date d'extraction attendue AAAA-MM-JJ ; reçue « ${dateExtraction} »`);
  }
  const limite =
    options.limite === undefined ? null : Math.max(0, Math.trunc(options.limite));

  const cheminEtat = join(rootDir, DOSSIER_CORPUS, "etat.json");
  const etat = lireEtat(cheminEtat);

  let reponseListe = options.reponseListe;
  let appelsListe = 0;
  if (reponseListe === undefined) {
    reponseListe = await fetchListe(descripteur, options.fetchImpl ?? fetchReseau());
    appelsListe = 1;
  }
  const entrees = lireListe(reponseListe);
  const complementaires = options.complementaires ?? descripteur.celex_complementaires ?? [];
  const sha = empreinteListe(entrees, complementaires);

  const ecartes: EcartesCjue = { ...ECARTES_CJUE_VIDES };
  const documentsEcartes: DocumentEcartCjue[] = [];
  const retenues: EntreeCjue[] = [];
  for (const entree of entrees) {
    const verdict = classerEntree(entree, descripteur);
    if (!verdict.retenue) {
      ecartes[verdict.motif] += 1;
      if (verdict.motif === "avis_avocat_general" || verdict.motif === "autre_type") {
        documentsEcartes.push({ celex: entree.celex, motif: verdict.motif });
      }
      continue;
    }
    retenues.push(entree);
  }
  const veille = entreesVeilleCjue(rootDir);
  const dejaListes = new Set(retenues.map((entree) => entree.celex));
  let veilleAjoutees = 0;  for (const entree of veille) {
    if (dejaListes.has(entree.celex)) continue;
    const type = typeCelex(entree.celex);
    const verdict = classerEntree({ celex: entree.celex, date: entree.date, type }, descripteur);
    if (!verdict.retenue) {
      ecartes[verdict.motif] += 1;
      if (verdict.motif === "avis_avocat_general" || verdict.motif === "autre_type") {
        documentsEcartes.push({ celex: entree.celex, motif: verdict.motif });
      }
      continue;
    }
    retenues.push({ celex: entree.celex, date: entree.date, type });
    dejaListes.add(entree.celex);
    veilleAjoutees += 1;
  }

  let complementairesAjoutes = 0;
  let complementairesLus = 0;
  for (const celex of complementaires) {
    if (dejaListes.has(celex)) continue;
    complementairesLus += 1;
    const type = typeCelex(celex);
    if (type === "CC" || type === "autre") {
      const motif: MotifEcartCjue =
        type === "CC" ? "avis_avocat_general" : "autre_type";
      ecartes[motif] += 1;
      documentsEcartes.push({ celex, motif });
      continue;
    }
    retenues.push({ celex, date: "", type });
    dejaListes.add(celex);
    complementairesAjoutes += 1;
  }
  const lues = limite === null ? retenues : retenues.slice(0, limite);

  const decisionsParOrigine: Record<string, number> = { matiere: 0, notion: 0, acte_cite: 0, liste: 0 };
  const dansLaVeille = new Set(veille.map((entree) => entree.celex));
  const complementairesConnus = new Set(complementaires);
  let ajoutsActeCite = 0;
  let dejaActeCite = 0;
  /** Vrai quand la décision n'est listée que par la citation d'un acte, hors veille et compléments. */
  const acteCiteSeul = (entree: EntreeCjue): boolean => {
    const origines = entree.origines ?? [];
    return (
      origines.includes("acte_cite") &&
      origines.every((origine) => origine === "acte_cite") &&
      !dansLaVeille.has(entree.celex) &&
      !complementairesConnus.has(entree.celex)
    );
  };
  if (options.dryRun === true) {
    for (const entree of retenues) {
      const origines = entree.origines ?? [];
      for (const origine of origines) {
        decisionsParOrigine[origine] = (decisionsParOrigine[origine] ?? 0) + 1;
      }
      if (origines.includes("acte_cite")) {
        const deja =
          origines.includes("matiere") ||
          origines.includes("notion") ||
          dansLaVeille.has(entree.celex) ||
          complementairesConnus.has(entree.celex);
        if (deja) dejaActeCite += 1;
        else ajoutsActeCite += 1;
      }
    }
    const ajoutsParCritere = { acte_cite: ajoutsActeCite };
    const dejaPresentsParCritere = { acte_cite: dejaActeCite };
    return {
      documents: 0,
      fragments: 0,
      documentsLus: lues.length,
      ecartes,
      documentsEcartes,
      appels: { liste: appelsListe, documents: 0 },
      ecrit: false,
      manifestPath: join(rootDir, DOSSIER_CORPUS, "manifest.json"),
      unitesPath: join(rootDir, DOSSIER_CORPUS, "unites.jsonl"),
      ajoutsParCritere,
      dejaPresentsParCritere,
    };
  }

  let appelsDocuments = 0;
  for (const entree of lues) {
    if (lireCapture(rootDir, entree.celex) !== null) {
      // Une capture en cache rend caduc un marqueur de refus laissé par une
      // passe antérieure.
      rmSync(cheminRefus(rootDir, entree.celex), { force: true });
      continue;
    }
    if (lireRefus(rootDir, entree.celex) !== null) {
      ecartes.xhtml_absent += 1;
      documentsEcartes.push({ celex: entree.celex, motif: "xhtml_absent" });
      continue;
    }
    let capture: string;
    if (options.reponsesXhtml !== undefined) {
      const fournie = options.reponsesXhtml[entree.celex];
      if (fournie === undefined) {
        ecartes.echec_telechargement += 1;
        documentsEcartes.push({ celex: entree.celex, motif: "echec_telechargement" });
        continue;
      }
      capture = fournie;
    } else {
      const resultat = await telechargerCjue(
        entree.celex,
        descripteur.langues,
        options.fetchImpl ?? fetchReseau(),
      );
      appelsDocuments += 1;
      if ("motif" in resultat) {
        ecartes[resultat.motif] += 1;
        documentsEcartes.push({ celex: entree.celex, motif: resultat.motif });
        if (resultat.motif === "xhtml_absent") {
          ecrireSiChange(
            cheminRefus(rootDir, entree.celex),
            `${JSON.stringify(
              {
                celex: entree.celex,
                motif: resultat.motif,
                formes: [...FORMES],
                date: dateExtraction,
              },
              null,
              2,
            )}\n`,
          );
        }
        continue;
      }
      capture = resultat.texte;
    }
    ecrireSiChange(
      cheminCache(rootDir, entree.celex, formatCapture(capture) === "xhtml" ? "xhtml" : "html"),
      capture,
    );
    // Un marqueur de refus hérité ne doit pas survivre à une capture trouvée.
    rmSync(cheminRefus(rootDir, entree.celex), { force: true });
  }

  const cheminUnites = join(rootDir, DOSSIER_CORPUS, "unites.jsonl");
  if (ecartes.echec_telechargement > 0 && lireNombreLignes(cheminUnites) > 0) {
    throw new Error(
      `${ecartes.echec_telechargement} téléchargement(s) en échec alors que le corpus existe : ` +
        "il reste intact, relancez quand CELLAR répond.",
    );
  }

  const unites: Unite[] = [];
  let dateMax: string | null = null;
  let dateMinObserve: string | null = null;
  const langues: Record<string, number> = { fra: 0, eng: 0 };
  const documentsLangues: Record<string, string> = {};
  const documentsRetenus: EntreeCjue[] = [];

  for (const entree of lues) {
    const capture = lireCapture(rootDir, entree.celex);
    if (capture === null) {
      // Le téléchargement a échoué plus haut et a déjà été compté.
      continue;
    }
    if (acteCiteSeul(entree) && !acteCiteRetenu(capture, descripteur)) {
      ecartes.acte_sans_rapport += 1;
      documentsEcartes.push({ celex: entree.celex, motif: "acte_sans_rapport" });
      continue;
    }
    try {
      // La date de l'en-tête XHTML fait foi ; la liste ne sert que de repli.
      // Le HTML patrimonial, lui, porte la date des conclusions avant celle de
      // l'arrêt : la date CELLAR y fait foi.
      const date =
        formatCapture(capture) === "heritage" && DATE_ISO.test(entree.date)
          ? entree.date
          : (dateDecisionCjue(capture) ?? entree.date);
      if (!DATE_ISO.test(date)) {
        ecartes.date_invalide += 1;
        documentsEcartes.push({ celex: entree.celex, motif: "date_invalide" });
        continue;
      }
      const nouvelles = unitesCjue(capture, entree.celex, date, descripteur);
      if (nouvelles.length === 0) {
        ecartes.texte_vide += 1;
        documentsEcartes.push({ celex: entree.celex, motif: "texte_vide" });
        continue;
      }
      documentsRetenus.push(entree);
      const langue = langueCapture(capture);
      langues[langue] = (langues[langue] ?? 0) + 1;
      if (langue !== "fra") documentsLangues[entree.celex] = langue;
      for (const unite of nouvelles) {
        unites.push(unite);
        if (dateMax === null || unite.date_acte > dateMax) dateMax = unite.date_acte;
        if (dateMinObserve === null || unite.date_acte < dateMinObserve) {
          dateMinObserve = unite.date_acte;
        }
      }
    } catch {
      ecartes.texte_vide += 1;
      documentsEcartes.push({ celex: entree.celex, motif: "texte_vide" });
    }
  }

  validerUnitesCorpus(unites, "CJUE");
  if (unites.length === 0 && lireNombreLignes(cheminUnites) > 0) {
    throw new Error(
      "Aucune unité produite alors que le corpus existant n'est pas vide : " +
        "le corpus reste intact, vérifiez la liste CELLAR et les captures.",
    );
  }
  const documents = new Set(unites.map((unite) => unite.document)).size;

  for (const entree of documentsRetenus) {
    const origines = entree.origines ?? [];
    for (const origine of origines) {
      decisionsParOrigine[origine] = (decisionsParOrigine[origine] ?? 0) + 1;
    }
    if (origines.includes("acte_cite")) {
      if (acteCiteSeul(entree)) ajoutsActeCite += 1;
      else dejaActeCite += 1;
    }
  }
  const ajoutsParCritere = { acte_cite: ajoutsActeCite };
  const dejaPresentsParCritere = { acte_cite: dejaActeCite };

  const manifeste: ManifesteCjue = {
    corpus: descripteur.corpus,
    nom: descripteur.nom,
    titre: descripteur.titre,
    source: SOURCE,
    date_extraction:
      etat.liste_sha256 === sha && etat.date_extraction !== null
        ? etat.date_extraction
        : dateExtraction,
    licence: descripteur.licence,
    langue: descripteur.langues[0] ?? "",
    documents,
    fragments: unites.length,
    documents_lus:
      limite === null
        ? entrees.length + veilleAjoutees + complementairesLus
        : lues.length,
    exclusions: ecartes,
    couverture: {
      source: SOURCE,
      matiere: { uri: descripteur.matiere, libelle: descripteur.matiere_libelle },
      notions: descripteur.notions.map((notion) => ({ ...notion })),
      filtre: {
        historique: {
          matiere: descripteur.matiere,
          notions: descripteur.notions.map((notion) => notion.uri),
        },
        elargi: {
          actes_cites: [...(descripteur.actes_cites ?? [])],
          regle:
            "acte visé dans le titre ou les mots-clés, ou cité au moins deux fois " +
            "dans les motifs hors du rappel du cadre juridique",
        },
        union:
          "décision listée par la matière ou une notion fine, ou parce qu'elle cite un acte " +
          "visé qui figure dans son titre, ses mots-clés ou ses motifs",
        ajouts_par_critere: ajoutsParCritere,
        deja_presents_par_critere: dejaPresentsParCritere,
        decisions_par_origine: decisionsParOrigine,
      },
      celex_complementaires: [...complementaires],
      complementaires_ajoutes: complementairesAjoutes,
      langue: descripteur.langues[0] ?? "",
      langues,
      documents_langues: documentsLangues,
      types_retenus: descripteur.types_retenus,
      periode: { date_min: dateMinObserve ?? "", date_max: dateMax },
      exclusions: ecartes,
      veille: { entrees: veille.length, ajoutees: veilleAjoutees },
      documents_ecartes: documentsEcartes,
      limite,
    },
  };

  const unitesPath = join(rootDir, DOSSIER_CORPUS, "unites.jsonl");
  const manifestPath = join(rootDir, DOSSIER_CORPUS, "manifest.json");
  const ecritUnites = ecrireSiChange(
    unitesPath,
    `${unites.map((unite) => JSON.stringify(unite)).join("\n")}${unites.length === 0 ? "" : "\n"}`,
  );
  const ecritManifeste = ecrireSiChange(manifestPath, `${JSON.stringify(manifeste, null, 2)}\n`);
  const etatEcrit: EtatCjue = {
    liste_sha256: sha,
    lu_le: ecritUnites || ecritManifeste ? dateExtraction : etat.lu_le ?? dateExtraction,
    date_extraction: manifeste.date_extraction,
    cache: compterCache(rootDir),
  };
  const ecritEtat = ecrireSiChange(cheminEtat, `${JSON.stringify(etatEcrit, null, 2)}\n`);

  return {
    documents,
    fragments: unites.length,
    documentsLus:
      limite === null
        ? entrees.length + veilleAjoutees + complementairesLus
        : lues.length,
    ecartes,
    documentsEcartes,
    appels: { liste: appelsListe, documents: appelsDocuments },
    ecrit: ecritUnites || ecritManifeste || ecritEtat,
    manifestPath,
    unitesPath,
    ajoutsParCritere,
    dejaPresentsParCritere,
  };
}

/** Lit l'état de reprise ; un état absent vaut l'état vide. */
function lireEtat(chemin: string): EtatCjue {
  try {
    const valeur = JSON.parse(readFileSync(chemin, "utf8")) as Partial<EtatCjue>;
    return {
      liste_sha256: valeur.liste_sha256 ?? "",
      lu_le: valeur.lu_le ?? null,
      date_extraction: valeur.date_extraction ?? null,
      cache: valeur.cache ?? 0,
    };
  } catch {
    return { liste_sha256: "", lu_le: null, date_extraction: null, cache: 0 };
  }
}

/** Valeur qui suit `--nom`, ou `undefined`. */
function valeurDe(nom: string, argv: string[]): string | undefined {
  const index = argv.indexOf(nom);
  return index >= 0 ? argv[index + 1] : undefined;
}

async function main(argv: string[]): Promise<void> {
  const dryRun = argv.includes("--dry-run");
  const limite = valeurDe("--limite", argv);
  const rootDir = valeurDe("--root", argv);
  const descripteur = valeurDe("--descripteur", argv);
  const date = valeurDe("--date", argv);

  const resultat = await syncCjue({
    ...(rootDir === undefined ? {} : { rootDir }),
    ...(descripteur === undefined ? {} : { descripteurPath: descripteur }),
    ...(date === undefined ? {} : { date }),
    ...(limite === undefined ? {} : { limite: Number(limite) }),
    dryRun,
  });

  process.stderr.write(
    dryRun
      ? `dry-run : ${resultat.documentsLus} décision(s) à lire, ` +
        `${resultat.ajoutsParCritere.acte_cite ?? 0} ajout(s) par citation d'acte, rien n'est écrit\n`
      : `${resultat.documentsLus} décision(s) lue(s), ${resultat.documents} retenue(s), ` +
        `${resultat.fragments} fragments, ${resultat.appels.documents} téléchargement(s) ; ` +
        `filtre élargi ${resultat.ajoutsParCritere.acte_cite ?? 0} décision(s) par citation d'acte ; ` +
        `écartées ${Object.entries(resultat.ecartes)
          .filter(([, compte]) => compte > 0)
          .map(([motif, compte]) => `${motif}=${compte}`)
          .join(", ") || "aucune"}` +
        `${resultat.ecrit ? " — corpus réécrit" : " — corpus inchangé"}\n`,
  );
}

const entre = process.argv[1];
if (entre !== undefined && import.meta.url === pathToFileURL(resolve(entre)).href) {
  main(process.argv.slice(2)).catch((error: unknown) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
}
