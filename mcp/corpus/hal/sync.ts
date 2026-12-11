/**
 * Synchronise le corpus `hal` : la doctrine universitaire en accès ouvert
 * (SHS/droit) déposée sur HAL.
 *
 * La liste vient de l'API de recherche, jamais d'un fichier : les termes
 * discriminants de `termes.json` sont cherchés dans le titre, les mots-clés et
 * le résumé, sous les filtres du domaine SHS/droit, des types de dépôt retenus
 * et de l'année de production. Un dépôt n'entre que s'il se rattache à une
 * matière (un terme dans le titre ou les mots-clés, sinon deux termes distincts
 * dans le résumé) et n'est pas exclu par `hal-exclusions.json`.
 *
 * Un texte intégral n'est lu que sous licence CC ouverte, fichier déposé et
 * fichier principal présent ; il est alors téléchargé, vérifié et découpé mot
 * pour mot. Un PDF qui refuse ou ne rend pas de texte est abandonné et déclaré.
 * Tout le reste devient une notice de métadonnées (CC0 1.0), qui garde le
 * résumé de HAL.
 *
 * Le corpus n'est écrit qu'après validation de toutes les unités. `--dry-run`
 * compte sans écrire, sans créer `data/` et sans télécharger aucun PDF.
 */

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { extractText } from "unpdf";
import { estPdf, normaliserTextePdf } from "../cepd/pdf.ts";
import type { Unite } from "../parse.ts";
import { chargerPdf } from "../cnil-doctrine/liste.ts";
import type { FetchPdf, OptionsHttp } from "../cnil-doctrine/liste.ts";
import { validerUnites } from "../doctrine-ue/parse.ts";
import { CHAMPS_HAL, FILTRES_HAL, interrogerHal } from "./client.ts";
import type { DepotHal, FetchHal } from "./client.ts";
import {
  auteursDuDepot,
  dateIsoHal,
  dedoublonner,
  doiDuDepot,
  fichierPrincipal,
  libelleLicence,
  licenceDuDepot,
  lienHal,
  texteIntegralOuvert,
  texteLisibleHal,
  themesDuDepot,
  titreDuDepot,
  uniteNotice,
  unitesTexteIntegral,
} from "./parse.ts";
import type { DoublonHal } from "./parse.ts";
import { lireTermes } from "./termes.ts";

const ICI = dirname(fileURLToPath(import.meta.url));

/** Racine du dépôt, résolue depuis ce fichier et non depuis le répertoire courant. */
export const RACINE = fileURLToPath(new URL("../../../", import.meta.url));

/** Dossier du corpus sous `data/corpus/`. */
export const DOSSIER_CORPUS = join("data", "corpus", "hal");
/** Dossier du cache des PDF, non commité. */
export const DOSSIER_BRUT = join("data", "raw", "hal");

const DATE_ISO = /^\d{4}-\d{2}-\d{2}$/;

/** Descripteur du corpus ; la liste des documents vient de l'API, pas de lui. */
export type DescripteurHal = {
  corpus: string;
  nom: string;
  titre: string;
  source: string;
  mention: string;
  licence: string;
  licence_url: string;
  licence_note: string;
  validite_jours: number;
  tentatives: number;
  delai_ms: number;
  /** Nombre de dépôts par page ; le plafond de l'API est 500. */
  rows: number;
};

/** Une exclusion déclarée : un dépôt écarté et sa raison. */
export type ExclusionHal = { halId: string; raison: string };

/** Dépôt écarté avant toute unité : hors matières, exclu ou sans date. */
export type DocumentEcartHal = { halId: string; titre: string; raison: string };

/** Dépôt dont le PDF n'a pas pu être lu : déclaré, jamais ingéré. */
export type NonRecupereHal = {
  halId: string;
  titre: string;
  url: string;
  raison: string;
};

/** Type de document du manifeste, qui décide de son groupe. */
export type TypeDocumentHal = "notices" | "articles" | "ouvrages" | "chapitres";

/** Document du manifeste, tel que le lit le marquage de doctrine. */
export type DocumentManifesteHal = {
  slug: string;
  titre: string;
  url: string;
  date_extraction: string;
  licence: string;
  licence_url: string;
  source: string;
  auteurs: string[];
  themes: string[];
  mention: string;
  type: TypeDocumentHal;
  date_acte: string;
  /** Fragments du texte intégral ; 0 pour une notice, qui est une unité sans fragment. */
  fragments: number;
  doi?: string;
};

export type ManifesteHal = {
  corpus: string;
  nom: string;
  titre: string;
  consulte_le: string;
  date_extraction: string;
  mention: string;
  source: string;
  licence: string;
  licence_url: string;
  licence_note: string;
  /** Nombre de documents retenus ; la liste détaillée est groupée par type. */
  documents: number;
  unites: number;
  fragments: number;
  notices: number;
  textes_integrals: number;
  documents_par_type: Record<TypeDocumentHal, DocumentManifesteHal[]>;
  doublons: DoublonHal[];
  documents_ecartes: DocumentEcartHal[];
  exclusions_appliquees: ExclusionHal[];
  non_recuperes: NonRecupereHal[];
  couverture: {
    source: string;
    date_extraction: string;
    documents_lus: number;
    documents_retenus: number;
    unites: number;
    notices: number;
    textes_integrals: number;
    doublons: number;
    hors_matieres: number;
    exclusions: number;
    documents_ecartes: number;
    non_recuperes: number;
    requete: {
      champs: readonly string[];
      filtres: readonly string[];
      rows: number;
      tri: string;
      /** Nombre de termes discriminants par matière, lus dans `termes.json`. */
      termes_par_matiere: Record<string, number>;
    };
    /** Règle de rattachement d'un dépôt à une matière. */
    regle_rattachement: string;
    regle_texte: string;
    regle_doublons: string;
    limites: string[];
    licence_note: string;
  };
};

export type SyncHalOptions = {
  rootDir?: string;
  descripteurPath?: string;
  exclusionsPath?: string;
  /** Termes discriminants du corpus ; par défaut `termes.json`, à côté de ce fichier. */
  termesPath?: string;
  /** Jour de la passe et date d'extraction consignée ; par défaut le jour courant. */
  date?: string;
  dryRun?: boolean;
  /** Force la relecture des PDF, sans attendre l'expiration du cache. */
  rafraichir?: boolean;
  fetchHal?: FetchHal;
  fetchPdf?: FetchPdf;
  /** Extraction injectable : les tests la remplacent par un texte de fixture. */
  extraireTexte?: (octets: Uint8Array, url: string) => Promise<string>;
  attendre?: (ms: number) => Promise<void>;
  /** Attente avant chaque requête, 1 000 ms par défaut. */
  pauseEntreMs?: number;
};

export type ResultatHal = {
  requetes: number;
  documents: number;
  /** `null` en projection : le nombre de fragments d'un texte intégral n'est connu qu'après extraction. */
  unites: number | null;
  fragments: number;
  notices: number;
  textes_integrals: number;
  doublons: number;
  hors_matieres: number;
  exclusions: number;
  nonRecuperes: number;
  ecrit: boolean;
  /** Vrai pour un `--dry-run` : les textes intégraux sont comptés, jamais téléchargés. */
  projection: boolean;
};

/** Date du jour en UTC, forme `AAAA-MM-JJ`. */
export function dateDuJour(instant = new Date()): string {
  return instant.toISOString().slice(0, 10);
}

/** Empreinte `sha256` d'octets ou d'un texte. */
function sha256(contenu: Uint8Array | string): string {
  return createHash("sha256").update(contenu).digest("hex");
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

/** Écrit des octets par fichier temporaire puis renommage. */
function ecrireOctets(chemin: string, octets: Uint8Array): void {
  mkdirSync(dirname(chemin), { recursive: true });
  const temporaire = `${chemin}.tmp`;
  try {
    writeFileSync(temporaire, octets);
    renameSync(temporaire, chemin);
  } finally {
    if (existsSync(temporaire)) rmSync(temporaire, { force: true });
  }
}

/** Une entrée du cache : le fichier écrit et l'empreinte de son contenu. */
export type EntreeCache = { fichier: string; sha256: string; consulte_le: string };

export type Cache = Record<string, EntreeCache>;

/** Lit le cache de téléchargement, vide quand il n'existe pas. */
export function lireCache(brutDir: string): Cache {
  const chemin = join(brutDir, "cache.json");
  if (!existsSync(chemin)) return {};
  try {
    const valeur: unknown = JSON.parse(readFileSync(chemin, "utf8"));
    if (typeof valeur !== "object" || valeur === null || Array.isArray(valeur)) return {};
    return valeur as Cache;
  } catch {
    return {};
  }
}

/**
 * Retire les caractères de contrôle qu'un PDF peut laisser dans le texte
 * extrait (NUL, sauts de bloc) : ils polluaient le découpage, l'index et le
 * passage cité, sans rien apporter au texte de l'auteur.
 */
export function sansCaracteresDeControle(texte: string): string {
  return texte
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g, " ")
    .replace(/[ \t]{2,}/g, " ");
}

/** Extrait le texte d'un PDF sans plancher arbitraire ; refuse un PDF sans lettre. */
export async function extraireTextePdf(octets: Uint8Array, url: string): Promise<string> {
  if (!estPdf(octets)) throw new Error(`${url} : le fichier n'est pas un PDF`);
  const resultat = await extractText(new Uint8Array(octets), { mergePages: false });
  const texte = sansCaracteresDeControle(normaliserTextePdf(resultat.text.join("\n\n")));
  if (!/\p{L}/u.test(texte)) throw new Error(`${url} : PDF sans texte (scanné ou vide)`);
  return texte;
}

/** Lit le descripteur et refuse une forme incomplète en nommant le fichier. */
export function lireDescripteurHal(chemin: string): DescripteurHal {
  let valeur: unknown;
  try {
    valeur = JSON.parse(readFileSync(chemin, "utf8"));
  } catch (error) {
    const cause = error instanceof Error ? error.message : String(error);
    throw new Error(`Descripteur HAL illisible ${chemin} : ${cause}`);
  }
  if (typeof valeur !== "object" || valeur === null || Array.isArray(valeur)) {
    throw new Error(`Descripteur HAL invalide ${chemin} : objet attendu`);
  }
  const descripteur = valeur as Record<string, unknown>;
  for (const champ of [
    "corpus",
    "nom",
    "titre",
    "source",
    "mention",
    "licence",
    "licence_url",
    "licence_note",
  ] as const) {
    if (typeof descripteur[champ] !== "string" || (descripteur[champ] as string).trim() === "") {
      throw new Error(`Descripteur HAL invalide ${chemin} : « ${champ} » attendu (chaîne non vide)`);
    }
  }
  for (const champ of ["validite_jours", "tentatives", "delai_ms", "rows"] as const) {
    if (typeof descripteur[champ] !== "number" || !Number.isFinite(descripteur[champ] as number)) {
      throw new Error(`Descripteur HAL invalide ${chemin} : « ${champ} » attendu (nombre)`);
    }
  }
  return descripteur as unknown as DescripteurHal;
}

/** Lit les exclusions déclarées ; absent ou vide, aucune exclusion. */
export function lireExclusions(chemin: string): ExclusionHal[] {
  if (!existsSync(chemin)) return [];
  let valeur: unknown;
  try {
    valeur = JSON.parse(readFileSync(chemin, "utf8"));
  } catch (error) {
    const cause = error instanceof Error ? error.message : String(error);
    throw new Error(`Exclusions HAL illisibles ${chemin} : ${cause}`);
  }
  if (!Array.isArray(valeur)) {
    throw new Error(`Exclusions HAL invalides ${chemin} : tableau attendu`);
  }
  return valeur.map((entree, index) => {
    if (typeof entree !== "object" || entree === null || Array.isArray(entree)) {
      throw new Error(`Exclusions HAL invalides ${chemin} : entrée #${index} non objet`);
    }
    const { halId, raison } = entree as { halId?: unknown; raison?: unknown };
    if (typeof halId !== "string" || halId.trim() === "" || typeof raison !== "string") {
      throw new Error(`Exclusions HAL invalides ${chemin} : entrée #${index} sans halId ou raison`);
    }
    return { halId: halId.trim(), raison };
  });
}

/** Téléchargeur de PDF avec cache par URL, borné par `validite_jours`. */
function creerTelechargeurPdf(
  brutDir: string,
  cache: Cache,
  options: SyncHalOptions,
  ecrire: boolean,
  date: string,
  validite: number,
  tentatives: number,
  delaiMs: number,
): { pdf(url: string): Promise<Uint8Array>; oublier(url: string): void } {
  const http: OptionsHttp = {
    ...(options.fetchPdf === undefined ? {} : { fetchPdf: options.fetchPdf }),
    ...(options.attendre === undefined ? {} : { attendre: options.attendre }),
    pauseEntreMs: options.pauseEntreMs ?? 1000,
    tentatives,
    delaiMs,
  };
  const memoriser = (url: string, fichier: string, empreinte: string): void => {
    cache[url] = { fichier, sha256: empreinte, consulte_le: date };
    if (ecrire) {
      ecrireSiChange(join(brutDir, "cache.json"), `${JSON.stringify(cache, null, 2)}\n`);
    }
  };
  const valide = (url: string): EntreeCache | null => {
    const entree = cache[url];
    if (entree === undefined) return null;
    if (!existsSync(join(brutDir, entree.fichier))) return null;
    const veille = Date.parse(`${entree.consulte_le}T00:00:00Z`);
    if (Number.isNaN(veille)) return null;
    const jour = Date.parse(`${date}T00:00:00Z`);
    return (jour - veille) / 86_400_000 >= validite ? null : entree;
  };

  return {
    async pdf(url) {
      const entree = valide(url);
      if (entree !== null) {
        return new Uint8Array(readFileSync(join(brutDir, entree.fichier)));
      }
      const octets = await chargerPdf(url, http);
      const empreinte = sha256(octets);
      const fichier = join("pdf", `${empreinte}.pdf`);
      if (ecrire) {
        ecrireOctets(join(brutDir, fichier), octets);
        memoriser(url, fichier, empreinte);
      }
      return octets;
    },
    oublier(url) {
      delete cache[url];
      if (ecrire) {
        ecrireSiChange(join(brutDir, "cache.json"), `${JSON.stringify(cache, null, 2)}\n`);
      }
    },
  };
}

/** Raison lisible d'une erreur. */
function raison(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Groupe du manifeste d'un texte intégral selon son type de dépôt. */
function groupeTexteIntegral(depot: DepotHal): TypeDocumentHal {
  const type = (depot.docType_s === undefined
    ? ""
    : Array.isArray(depot.docType_s)
      ? (depot.docType_s[0] ?? "")
      : depot.docType_s
  ).toUpperCase();
  if (type === "OUV") return "ouvrages";
  if (type === "COUV") return "chapitres";
  return "articles";
}

/** Entrée de manifeste d'un document, notice ou texte intégral. */
function entreeManifeste(
  depot: DepotHal,
  type: TypeDocumentHal,
  fragments: number,
  themes: string[],
  descripteur: DescripteurHal,
  date: string,
): DocumentManifesteHal {
  const integral = type !== "notices";
  const licenceSource = licenceDuDepot(depot);
  const mention = integral
    ? `extrait non modifié · ${descripteur.mention}`
    : `notice de métadonnées · ${descripteur.mention}`;
  const doi = doiDuDepot(depot);
  return {
    slug: depot.halId_s,
    titre: titreDuDepot(depot),
    url: lienHal(depot.halId_s),
    date_extraction: date,
    licence: integral ? libelleLicence(licenceSource) : descripteur.licence,
    licence_url: integral ? (licenceSource ?? "") : descripteur.licence_url,
    source: descripteur.source,
    auteurs: auteursDuDepot(depot),
    themes,
    mention,
    type,
    date_acte: dateIsoHal(depot.producedDate_s) ?? date,
    fragments,
    ...(doi === undefined ? {} : { doi }),
  };
}

/**
 * Synchronise le corpus `hal`. Un dépôt exclu, hors matières, sans date ou dont
 * le PDF échoue est déclaré et n'empêche pas les autres. Rien n'est écrit avant
 * validation de toutes les unités retenues.
 */
export async function syncHal(options: SyncHalOptions = {}): Promise<ResultatHal> {
  const rootDir = options.rootDir ?? RACINE;
  const descripteur = lireDescripteurHal(
    options.descripteurPath ?? join(ICI, "descripteur.json"),
  );
  const date = options.date ?? dateDuJour();
  if (!DATE_ISO.test(date) || Number.isNaN(Date.parse(date))) {
    throw new Error(`Date attendue AAAA-MM-JJ ; reçue « ${date} »`);
  }

  // Les termes du corpus vivent dans `termes.json`, à côté de ce fichier : une
  // racine de test n'a donc rien à en porter pour rester hors ligne.
  const matieres = lireTermes(options.termesPath ?? join(ICI, "termes.json"));
  const exclusions = lireExclusions(options.exclusionsPath ?? join(ICI, "hal-exclusions.json"));
  const exclusionsParId = new Map(exclusions.map((exclusion) => [exclusion.halId, exclusion]));

  const ecrire = options.dryRun !== true;
  const brutDir = join(rootDir, DOSSIER_BRUT);
  const cache = lireCache(brutDir);
  const validite =
    options.rafraichir === true
      ? 0
      : Math.max(0, descripteur.validite_jours);
  const telechargeur = creerTelechargeurPdf(
    brutDir,
    cache,
    options,
    ecrire,
    date,
    validite,
    descripteur.tentatives,
    descripteur.delai_ms,
  );
  const extraire = options.extraireTexte ?? extraireTextePdf;

  // 1. Lecture paginée, une matière à la fois : les termes de toutes les
  // matières dans une seule URL dépassent la longueur admise par HAL (HTTP 414).
  // Chaque matière suit son curseur jusqu'à ce que HAL rende le même ; un dépôt
  // qui relève de deux matières n'est gardé qu'une fois.
  const lus: DepotHal[] = [];
  const vus = new Set<string>();
  let requetes = 0;
  for (const matiere of matieres) {
    let cursorMark = "*";
    let attendu: number | null = null;
    let lusMatiere = 0;
    for (;;) {
      const reponse = await interrogerHal({
        termes: matiere.termes,
        rows: descripteur.rows,
        cursorMark,
        ...(options.fetchHal === undefined ? {} : { fetchHal: options.fetchHal }),
        ...(options.attendre === undefined ? {} : { attendre: options.attendre }),
        ...(options.pauseEntreMs === undefined ? {} : { pauseEntreMs: options.pauseEntreMs }),
      });
      requetes += 1;
      attendu ??= reponse.numFound;
      lusMatiere += reponse.docs.length;
      for (const depot of reponse.docs) {
        if (typeof depot.halId_s === "string" && depot.halId_s.trim() !== "") {
          if (vus.has(depot.halId_s)) continue;
          vus.add(depot.halId_s);
        }
        lus.push(depot);
      }
      if (reponse.nextCursorMark === cursorMark) break;
      cursorMark = reponse.nextCursorMark;
      if (requetes > 10_000) {
        throw new Error("HAL : pagination sans fin (10 000 pages), passe interrompue");
      }
    }

    // Une pagination interrompue ou un champ renommé rendrait un corpus partiel
    // en silence : le compte annoncé par HAL est la borne de la matière.
    if (attendu !== null && lusMatiere !== attendu) {
      throw new Error(
        `HAL (${matiere.id}) : ${lusMatiere} dépôt(s) lus pour ${attendu} annoncé(s) ; ` +
          "la pagination est incomplète, rien n'est écrit",
      );
    }
  }

  // 2. Exclusions, rattachement aux matières et date : avant le dédoublonnage.
  const retenus: DepotHal[] = [];
  const themesParId = new Map<string, string[]>();
  const documentsEcartes: DocumentEcartHal[] = [];
  const exclusionsAppliquees: ExclusionHal[] = [];
  let horsMatieres = 0;
  for (const depot of lus) {
    if (typeof depot.halId_s !== "string" || depot.halId_s.trim() === "") {
      documentsEcartes.push({
        halId: "",
        titre: titreDuDepot(depot),
        raison: "identifiant HAL absent",
      });
      continue;
    }
    const exclusion = exclusionsParId.get(depot.halId_s);
    if (exclusion !== undefined) {
      documentsEcartes.push({
        halId: depot.halId_s,
        titre: titreDuDepot(depot),
        raison: exclusion.raison,
      });
      exclusionsAppliquees.push(exclusion);
      continue;
    }
    const themesDu = themesDuDepot(depot, matieres);
    if (themesDu.length === 0) {
      documentsEcartes.push({
        halId: depot.halId_s,
        titre: titreDuDepot(depot),
        raison: "hors matières",
      });
      horsMatieres += 1;
      continue;
    }
    if (dateIsoHal(depot.producedDate_s) === null) {
      documentsEcartes.push({
        halId: depot.halId_s,
        titre: titreDuDepot(depot),
        raison: "date de production absente ou non ISO",
      });
      continue;
    }
    themesParId.set(depot.halId_s, themesDu);
    retenus.push(depot);
  }

  // 3. Un seul document par groupe de versions liées.
  const { retenus: uniques, doublons } = dedoublonner(retenus);

  // 4. Unités : notice ou texte intégral (jamais téléchargé en projection).
  const unites: Unite[] = [];
  const documents: DocumentManifesteHal[] = [];
  const nonRecuperes: NonRecupereHal[] = [];
  let notices = 0;
  let textesIntegrals = 0;
  let documentsProjetes = 0;

  for (const depot of uniques) {
    const themesDu = themesParId.get(depot.halId_s) ?? [];
    if (!texteIntegralOuvert(depot)) {
      unites.push(uniteNotice(depot));
      notices += 1;
      if (ecrire) {
        // Une notice est une unité, pas un fragment : le total des fragments ne
        // compte que les découpages de textes intégraux.
        documents.push(
          entreeManifeste(depot, "notices", 0, themesDu, descripteur, date),
        );
      }
      continue;
    }

    if (!ecrire) {
      // Projection : le PDF n'est ni demandé ni lu, et le nombre de fragments
      // d'un texte intégral ne peut pas être connu sans extraction.
      documentsProjetes += 1;
      textesIntegrals += 1;
      continue;
    }

    const fichier = fichierPrincipal(depot);
    if (fichier === undefined) continue;
    let fragments: Unite[];
    try {
      const octets = await telechargeur.pdf(fichier);
      const texte = await extraire(octets, fichier);
      if (!texteLisibleHal(texte)) {
        throw new Error(`${fichier} : texte extrait illisible (encodage de police)`);
      }
      fragments = unitesTexteIntegral(depot, texte);
    } catch (error) {
      telechargeur.oublier(fichier);
      nonRecuperes.push({
        halId: depot.halId_s,
        titre: titreDuDepot(depot),
        url: lienHal(depot.halId_s),
        raison: raison(error),
      });
      continue;
    }
    unites.push(...fragments);
    textesIntegrals += 1;
    documents.push(
      entreeManifeste(
        depot,
        groupeTexteIntegral(depot),
        fragments.length,
        themesDu,
        descripteur,
        date,
      ),
    );
  }

  if (!ecrire) {
    return {
      requetes,
      documents: notices + documentsProjetes,
      unites: null,
      fragments: notices,
      notices,
      textes_integrals: textesIntegrals,
      doublons: doublons.length,
      hors_matieres: horsMatieres,
      exclusions: exclusionsAppliquees.length,
      nonRecuperes: 0,
      ecrit: false,
      projection: true,
    };
  }

  if (unites.length === 0) {
    throw new Error(
      `Aucune unité HAL produite : ${lus.length} dépôt(s) lu(s), ` +
        `${documentsEcartes.length} écarté(s), ${doublons.length} doublon(s), ` +
        `${nonRecuperes.length} non récupéré(s)`,
    );
  }
  validerUnites(unites, descripteur.corpus);

  const documentsParType: Record<TypeDocumentHal, DocumentManifesteHal[]> = {
    notices: [],
    articles: [],
    ouvrages: [],
    chapitres: [],
  };
  for (const document of documents) documentsParType[document.type].push(document);

  // Un texte intégral donne plusieurs fragments, une notice une seule unité : le
  // manifeste compte les fragments, pas les unités.
  const fragments = unites.filter((unite) => unite.niveau === "fragment").length;

  const manifeste: ManifesteHal = {
    corpus: descripteur.corpus,
    nom: descripteur.nom,
    titre: descripteur.titre,
    consulte_le: date,
    date_extraction: date,
    mention: descripteur.mention,
    source: descripteur.source,
    licence: descripteur.licence,
    licence_url: descripteur.licence_url,
    licence_note: descripteur.licence_note,
    documents: documents.length,
    unites: unites.length,
    fragments,
    notices,
    textes_integrals: textesIntegrals,
    documents_par_type: documentsParType,
    doublons,
    documents_ecartes: documentsEcartes,
    exclusions_appliquees: exclusionsAppliquees,
    non_recuperes: nonRecuperes,
    couverture: {
      source: descripteur.source,
      date_extraction: date,
      documents_lus: lus.length,
      documents_retenus: documents.length,
      unites: unites.length,
      notices,
      textes_integrals: textesIntegrals,
      doublons: doublons.length,
      hors_matieres: horsMatieres,
      exclusions: exclusionsAppliquees.length,
      documents_ecartes: documentsEcartes.length,
      non_recuperes: nonRecuperes.length,
      requete: {
        champs: CHAMPS_HAL,
        filtres: FILTRES_HAL,
        rows: descripteur.rows,
        tri: "docid asc",
        termes_par_matiere: Object.fromEntries(
          matieres.map((matiere) => [matiere.id, matiere.termes.length]),
        ),
      },
      regle_rattachement:
        "les termes discriminants de `mcp/corpus/hal/termes.json` (instruments, expressions et " +
        "notions propres au droit du numérique) sont cherchés dans le titre, les mots-clés et le " +
        "résumé, après retrait des URL et lecture séparée du titre et des mots-clés ; un dépôt se " +
        "rattache à une matière quand un de ses termes est dans le titre ou les mots-clés, sinon " +
        "quand son résumé en porte au moins deux distincts, un terme emboîté dans un autre ne " +
        "comptant qu'une fois",
      regle_texte:
        "texte intégral seulement sous licence CC ouverte, fichier déposé et fichier principal ; " +
        "la page de garde que HAL ajoute à chaque PDF (identifiant, date de soumission, avertissement " +
        "de la plateforme et ligne de licence) est retirée avant découpage, le texte de l'auteur reste " +
        "mot pour mot ; les caractères de contrôle sont retirés ; un PDF sans texte est abandonné et " +
        "déclaré ; tout le reste est une notice de métadonnées",
      regle_doublons:
        "deux dépôts sont la même œuvre quand HAL les lie (`halIdSameAs_s`) ou quand ils portent le " +
        "même titre normalisé, un auteur commun et la même année de production ; une version par " +
        "groupe : la version publiée d'abord, puis celle dont le texte intégral est ouvert, puis la " +
        "plus récente ; le titre seul ne suffit pas, et un préprint non lié par HAL reste distinct",
      limites: [
        "l'en-tête courant de page (titre de revue, pagination) peut rester un fragment court, faute de " +
          "pouvoir le distinguer d'un intertitre sans perdre de texte",
        "un PDF qui assemble plusieurs dépôts peut garder la page de garde d'un autre dépôt, la " +
          "reconnaissance ne portant que sur le début du texte",
        "un PDF dont la police est mal encodée rend un texte illisible : il est refusé et déclaré " +
          "plutôt qu'indexé ; le seuil est calculé sur le document entier, un PDF partiellement " +
          "illisible peut donc garder quelques passages illisibles",
        "un dépôt dont la date de production est postérieure à la passe est conservé tel que HAL le " +
          "déclare, la requête ne portant pas de borne haute",
        "le rattachement suit les termes discriminants de `termes.json` : un terme dans le titre ou " +
          "les mots-clés suffit, un résumé seul doit en porter deux distincts, un terme emboîté dans " +
          "un autre ne comptant qu'une fois et les URL étant retirées ; un dépôt qui ne nomme aucun " +
          "d'eux dans les métadonnées que HAL sert reste hors corpus",
        "les mots-clés de HAL qui rattachent un dépôt ne sont pas republiés au manifeste : celui-ci " +
          "porte les matières et le nombre de termes par matière, pas le motif de chaque rattachement ; " +
          "une relecture d'échantillon redemande les mots-clés à HAL",
      ],
      licence_note: descripteur.licence_note,
    },
  };

  const cheminUnites = join(rootDir, DOSSIER_CORPUS, "unites.jsonl");
  const cheminManifeste = join(rootDir, DOSSIER_CORPUS, "manifest.json");
  const ecritUnites = ecrireSiChange(
    cheminUnites,
    `${unites.map((unite) => JSON.stringify(unite)).join("\n")}\n`,
  );
  const ecritManifeste = ecrireSiChange(
    cheminManifeste,
    `${JSON.stringify(manifeste, null, 2)}\n`,
  );

  return {
    requetes,
    documents: documents.length,
    unites: unites.length,
    fragments,
    notices,
    textes_integrals: textesIntegrals,
    doublons: doublons.length,
    hors_matieres: horsMatieres,
    exclusions: exclusionsAppliquees.length,
    nonRecuperes: nonRecuperes.length,
    ecrit: ecritUnites || ecritManifeste,
    projection: false,
  };
}

/** Valeur qui suit `--nom`, ou `undefined`. */
function valeurDe(nom: string, argv: string[]): string | undefined {
  const index = argv.indexOf(nom);
  return index >= 0 ? argv[index + 1] : undefined;
}

async function main(argv: string[]): Promise<void> {
  const dryRun = argv.includes("--dry-run");
  const rafraichir = argv.includes("--refresh");
  const rootDir = valeurDe("--root", argv);
  const descripteur = valeurDe("--descripteur", argv);
  const exclusions = valeurDe("--exclusions", argv);
  const termes = valeurDe("--termes", argv);
  const date = valeurDe("--date", argv);

  try {
    const resultat = await syncHal({
      ...(rootDir === undefined ? {} : { rootDir }),
      ...(descripteur === undefined ? {} : { descripteurPath: descripteur }),
      ...(exclusions === undefined ? {} : { exclusionsPath: exclusions }),
      ...(termes === undefined ? {} : { termesPath: termes }),
      ...(date === undefined ? {} : { date }),
      dryRun,
      rafraichir,
    });
    process.stderr.write(
      `${resultat.documents} document(s), ` +
        `${resultat.unites === null ? "unités non comptées (projection)" : `${resultat.unites} unité(s)`}, ` +
        `${resultat.notices} notice(s), ${resultat.textes_integrals} texte(s) intégral(aux), ` +
        `${resultat.doublons} doublon(s), ${resultat.hors_matieres} hors matières, ` +
        `${resultat.exclusions} exclu(s), ${resultat.nonRecuperes} non récupéré(s)` +
        `${resultat.projection ? " — projection, rien n'est écrit ni téléchargé" : resultat.ecrit ? " — corpus réécrit" : " — corpus inchangé"}\n`,
    );
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  }
}

const entre = process.argv[1];
if (entre !== undefined && import.meta.url === pathToFileURL(resolve(entre)).href) {
  main(process.argv.slice(2)).catch((error: unknown) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
}
