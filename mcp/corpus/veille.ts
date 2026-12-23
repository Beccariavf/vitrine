/**
 * Correspondance entre une actualité de la veille et un document du corpus.
 *
 * La veille ne stocke que des entrées normalisées, jamais les textes intégraux :
 * le seul lien stable est l'identifiant officiel. Il est porté directement par
 * l'entrée pour le Conseil d'État, le Conseil constitutionnel et la Cour de
 * cassation, par le CELEX de l'URL pour la CJUE, et par les liens Légifrance de
 * la page CNIL conservée en snapshot. Aucune requête réseau n'est faite ici.
 */

import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import type { Entry } from "../../veille/types.ts";
import { slugDe } from "./cnil-doctrine/parse.ts";
import { ID_HAL } from "./hal/client.ts";
import {
  CORPUS_ACTES,
  CORPUS_ACTES_UE,
  CORPUS_PAR_CATEGORIE,
  CORPUS_PAR_DOCUMENT,
  CORPUS_PAR_SOURCE,
  CORPUS_SANS_VEILLE,
  SOURCES_PAR_CORPUS,
  corpusDeclare,
} from "./registre.ts";
import type { CorpusVeille } from "./registre.ts";

export type { CorpusVeille };
export {
  CORPUS_ACTES,
  CORPUS_ACTES_UE,
  CORPUS_PAR_CATEGORIE,
  CORPUS_PAR_DOCUMENT,
  CORPUS_PAR_SOURCE,
  CORPUS_SANS_VEILLE,
  SOURCES_PAR_CORPUS,
};

const ID_CETAT = /^CETATEXT\d+$/;
const ID_CONSTIT = /^CONSTEXT\d+$/;
const ID_JUDILIBRE = /^[0-9a-f]{24}$/;
/** Slug d'un document CEPD ou de doctrine CNIL, tel que `slugDe` l'écrit. */
const SLUG_DOCUMENT = /^[a-z0-9][a-z0-9-]*$/;
const CELEX = /^6\d{4}[A-Z]{2}\d{1,4}(?:\(\d+\))?$/;
const LIEN_CNIL = /https?:\/\/www\.legifrance\.gouv\.fr\/cnil\/id\/(CNILTEXT\d+)/g;

/**
 * Motifs d'exclusion durables : une conclusion d'avocat général, un autre type
 * ou un XHTML absent dans toutes les langues ne seront pas réparés par une
 * nouvelle passe. Un échec de téléchargement, lui, reste transitoire.
 * `version_francaise_absente` est l'ancien nom de `xhtml_absent` : les
 * manifestes déjà écrits le portent et restent durables.
 */
const MOTIFS_DURABLES = new Set([
  "avis_avocat_general",
  "autre_type",
  "xhtml_absent",
  "version_francaise_absente",
]);

/**
 * Motifs d'écart durables de la préparation : un dossier adopté, retiré ou rejeté
 * et une affaire jugée ne redeviendront pas pendants. Les autres motifs
 * (`capture_absente`, `texte_vide`) laissent le document manquant, donc rejoué.
 */
const MOTIFS_DURABLES_PREPARATION = new Set([
  "adoptee",
  "retiree",
  "rejetee",
  "decision_rendue",
]);

/**
 * Motifs d'écart durables du CEPD : une version obsolète, une annexe seule, une
 * page hors sitemap ou un hébergement hors site ne seront pas réparés par une
 * passe. Une page illisible, un PDF absent, une date manquante ou une
 * extraction en échec, eux, peuvent l'être : le document reste manquant.
 */
const MOTIFS_DURABLES_CEPD = new Set([
  "version obsolète",
  "PDF annexe seulement",
  "page CEPD sans PDF ou non listée au sitemap",
]);

/** Motifs CEPD durables dont le message nomme le document : comparaison par préfixe. */
const PREFIXES_DURABLES_CEPD: readonly string[] = [
  "PDF sans rapport avec le document",
  "document hébergé hors du site du CEPD",
  "hébergement hors du site du CEPD",
];

/** Vrai quand un motif d'écart CEPD ne sera pas réparé par une nouvelle passe. */
function motifDurableCePd(motif: string): boolean {
  return (
    MOTIFS_DURABLES_CEPD.has(motif) ||
    PREFIXES_DURABLES_CEPD.some((prefixe) => motif.startsWith(prefixe))
  );
}

/** Corpus visé par une source de veille, ou `null` si elle n'alimente aucun corpus. */
export function corpusDeLEntree(
  entry: Pick<Entry, "source"> & { document?: string; categorie?: Entry["categorie"] },
): CorpusVeille | null {
  if (entry.source === "legi") {
    return entry.document === undefined
      ? null
      : ((CORPUS_PAR_DOCUMENT[entry.document] as CorpusVeille | undefined) ?? null);
  }
  if (entry.source === "eurlex") {
    if (entry.categorie !== undefined) {
      const parCategorie = CORPUS_PAR_CATEGORIE[entry.categorie] as CorpusVeille | undefined;
      if (parCategorie !== undefined) return parCategorie;
    }
    return entry.document === undefined
      ? null
      : ((CORPUS_ACTES_UE[entry.document] as CorpusVeille | undefined) ?? null);
  }
  // Une actualité du flux CEPD ne vise aucun document du corpus ; seule une
  // entrée qui porte son slug y entre.
  if (entry.source === "cepd") return entry.document === undefined ? null : "cepd";
  return (CORPUS_PAR_SOURCE[entry.source] as CorpusVeille | undefined) ?? null;
}

/** Forme comparable d'une URL : sans barre finale, sans fragment ni requête. */
export function normaliserUrl(url: string): string {
  const coupe = url.split("#")[0] ?? url;
  const sansRequete = coupe.split("?")[0] ?? coupe;
  return sansRequete.replace(/\/+$/, "");
}

/** Lit un fichier, ou `null` s'il est absent ou illisible. */
function lireTexte(chemin: string): string | null {
  try {
    return readFileSync(chemin, "utf8");
  } catch {
    return null;
  }
}

/** Date `AAAA-MM-JJ` d'une entrée ISO, ou `null`. */
function dateEntree(entry: Entry): string | null {
  if (typeof entry.publishedAt !== "string") return null;
  const date = entry.publishedAt.slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(date) && !Number.isNaN(Date.parse(date)) ? date : null;
}

function entreesSous(dossier: string): string[] {
  const chemins: string[] = [];
  for (const entree of readdirSync(dossier, { withFileTypes: true })) {
    const chemin = join(dossier, entree.name);
    if (entree.isDirectory()) {
      chemins.push(...entreesSous(chemin));
    } else if (entree.name.endsWith(".json")) {
      chemins.push(chemin);
    }
  }
  return chemins;
}

/**
 * Entrées de veille publiées depuis `depuis` inclus, triées par date puis par
 * identifiant. Un fichier illisible ou une entrée sans date exploitable est
 * ignoré sans faire échouer la lecture.
 */
export function lireEntrees(rootDir: string, depuis?: string): Entry[] {
  const racine = join(rootDir, "data", "entries");
  if (!existsSync(racine)) return [];

  const entrees: Entry[] = [];
  for (const chemin of entreesSous(racine)) {
    const texte = lireTexte(chemin);
    if (texte === null) continue;
    let valeur: unknown;
    try {
      valeur = JSON.parse(texte);
    } catch {
      continue;
    }
    for (const element of Array.isArray(valeur) ? valeur : [valeur]) {
      if (typeof element !== "object" || element === null) continue;
      const entry = element as Partial<Entry>;
      if (
        typeof entry.id !== "string" ||
        typeof entry.source !== "string" ||
        typeof entry.title !== "string" ||
        typeof entry.url !== "string"
      ) {
        continue;
      }
      const date = dateEntree(entry as Entry);
      if (date === null) continue;
      if (depuis !== undefined && date < depuis) continue;
      entrees.push(entry as Entry);
    }
  }

  return entrees.sort((gauche, droite) => {
    const da = dateEntree(gauche) ?? "";
    const db = dateEntree(droite) ?? "";
    return da === db ? gauche.id.localeCompare(droite.id) : da.localeCompare(db);
  });
}

function attribut(balise: string, nom: string): string | null {
  const trouve = new RegExp(`\\b${nom}\\s*=\\s*["']([^"']+)["']`, "i").exec(balise);
  return trouve?.[1] ?? null;
}

/** URL canonique déclarée par une page HTML, ou `null`. */
export function urlCanonique(html: string): string | null {
  for (const balise of html.matchAll(/<link\b[^>]*>/gi)) {
    const texte = balise[0];
    const rel = attribut(texte, "rel");
    if (rel === null || rel.toLowerCase() !== "canonical") continue;
    const href = attribut(texte, "href");
    if (href !== null && href.trim() !== "") return href.trim();
  }
  for (const balise of html.matchAll(/<meta\b[^>]*>/gi)) {
    const texte = balise[0];
    const propriete = attribut(texte, "property");
    if (propriete === null || propriete.toLowerCase() !== "og:url") continue;
    const content = attribut(texte, "content");
    if (content !== null && content.trim() !== "") return content.trim();
  }
  return null;
}

/**
 * Identifiants `CNILTEXT…` d'une page CNIL, par URL canonique. Seules les pages
 * snapshotées par la veille entrent dans la carte : aucune page n'est relue.
 */
export function indexerSnapshots(rootDir: string): Map<string, string[]> {
  const snapshots = new Map<string, string[]>();
  const racine = join(rootDir, "data", "raw");
  if (!existsSync(racine)) return snapshots;

  for (const sousDossier of readdirSync(racine, { withFileTypes: true })) {
    if (!sousDossier.isDirectory()) continue;
    const dossier = join(racine, sousDossier.name);
    for (const fichier of readdirSync(dossier, { withFileTypes: true })) {
      if (!fichier.isFile() || !fichier.name.endsWith(".html")) continue;
      const html = lireTexte(join(dossier, fichier.name));
      if (html === null) continue;
      const canonique = urlCanonique(html);
      if (canonique === null) continue;
      const ids = [...new Set([...html.matchAll(LIEN_CNIL)].map((lien) => lien[1] ?? ""))]
        .filter((id) => id !== "")
        .sort();
      if (ids.length === 0) continue;
      const cle = normaliserUrl(canonique);
      const existants = snapshots.get(cle) ?? [];
      snapshots.set(cle, [...new Set([...existants, ...ids])].sort());
    }
  }
  return snapshots;
}

/** Identifiants de documents d'une entrée, dans la forme du corpus. */
export function documentsDeLEntree(
  entry: Pick<Entry, "source" | "id" | "url"> & { document?: string },
  snapshots: Map<string, string[]>,
): string[] {
  switch (entry.source) {
    case "cnil":
      return snapshots.get(normaliserUrl(entry.url)) ?? [];
    case "cnil_doctrine":
      return entry.document !== undefined && SLUG_DOCUMENT.test(entry.document)
        ? [entry.document]
        : [];
    case "cetat":
      return ID_CETAT.test(entry.id) ? [entry.id] : [];
    case "constit":
      return entry.document !== undefined && ID_CONSTIT.test(entry.document) ? [entry.document] : [];
    case "cepd":
      return entry.document !== undefined && SLUG_DOCUMENT.test(entry.document)
        ? [entry.document]
        : [];
    case "judilibre":
      return ID_JUDILIBRE.test(entry.id) ? [entry.id] : [];
    case "cjeu": {
      const celex = /CELEX:([^/?#&]+)/.exec(entry.url)?.[1];
      if (celex === undefined) return [];
      let decode: string;
      try {
        decode = decodeURIComponent(celex);
      } catch {
        decode = celex;
      }
      return CELEX.test(decode) ? [decode] : [];
    }
    case "legi":
      return entry.document !== undefined && /^LEGITEXT\d+$/.test(entry.document)
        ? [entry.document]
        : [];
    case "eurlex":
      return entry.document !== undefined && /^3\d{4}[A-Z]\d/.test(entry.document)
        ? [entry.document]
        : [];
    case "preparation":
      // Une proposition (`5…PC…`) ou une affaire (`6…CN…`) du corpus de préparation.
      return entry.document !== undefined && /^[56]\d{4}[A-Z]{2}\d/.test(entry.document)
        ? [entry.document]
        : [];
    case "doctrine_ue":
      // Un document nouveau n'a pas encore de clé au descripteur : son entrée
      // porte le nom de sa page, seul identifiant dont elle dispose avant
      // l'ajout manuel au descripteur.
      return entry.document !== undefined && entry.document !== "" ? [entry.document] : [];
    case "hal":
      // Un dépôt HAL est son propre document au corpus : l'entrée porte son
      // `halId`, que `hal:sync` relit dans l'API.
      return entry.document !== undefined && ID_HAL.test(entry.document)
        ? [entry.document]
        : [];
    case "cada":
      // Une entrée de ressource ne nomme aucun avis : elle porte la version du
      // fichier consolidé, et le corpus est resynchronisé en bloc.
      return [];
    default:
      return [];
  }
}

/** Documents distincts présents dans chaque corpus, lus dans `unites.jsonl`. */
export function indexerDocumentsCorpus(rootDir: string): Map<string, Set<string>> {
  const documents = new Map<string, Set<string>>();
  const racine = join(rootDir, "data", "corpus");
  if (!existsSync(racine)) return documents;

  for (const dossier of readdirSync(racine, { withFileTypes: true })) {
    if (!dossier.isDirectory()) continue;
    const chemin = join(racine, dossier.name, "unites.jsonl");
    if (!existsSync(chemin)) continue;
    const ensemble = new Set<string>();
    for (const ligne of (lireTexte(chemin) ?? "").split("\n")) {
      if (ligne.trim() === "") continue;
      try {
        const unite = JSON.parse(ligne) as { document?: unknown };
        if (typeof unite.document === "string" && unite.document !== "") ensemble.add(unite.document);
      } catch {
        // Une ligne illisible ne doit pas masquer les autres documents.
      }
    }
    documents.set(dossier.name, ensemble);
  }
  return documents;
}

/**
 * Versions présentes dans chaque corpus, par document : les `ref` des unités
 * (`LEGIARTI…` d'un article) et la version consolidée déclarée au manifeste
 * (`LEGITEXT…_JJ-MM-AAAA`, `legiPart`). Sert à distinguer un document présent
 * mais périmé d'un document déjà à jour. Le CEPD et la doctrine CNIL déclarent
 * aussi la version de chaque document au manifeste : la `documents_versions` du
 * CEPD, l'URL du PDF pour la doctrine, dont une réédition change de fichier.
 */
export function indexerVersionsCorpus(rootDir: string): Map<string, Set<string>> {
  const versions = new Map<string, Set<string>>();
  const racine = join(rootDir, "data", "corpus");
  if (!existsSync(racine)) return versions;

  const ajouter = (document: unknown, version: unknown): void => {
    if (typeof document !== "string" || document === "") return;
    if (typeof version !== "string" || version === "") return;
    const connues = versions.get(document) ?? new Set<string>();
    connues.add(version);
    versions.set(document, connues);
  };

  for (const dossier of readdirSync(racine, { withFileTypes: true })) {
    if (!dossier.isDirectory()) continue;
    const dossierCorpus = join(racine, dossier.name);

    const chemin = join(dossierCorpus, "unites.jsonl");
    if (existsSync(chemin)) {
      for (const ligne of (lireTexte(chemin) ?? "").split("\n")) {
        if (ligne.trim() === "") continue;
        try {
          const unite = JSON.parse(ligne) as { document?: unknown; ref?: unknown; statut?: unknown };
          ajouter(unite.document, unite.ref);
          // La préparation suit un statut, pas une version : l'unité porte
          // `PROPOSE`/`PENDANT`, que l'entrée de veille compare au statut atteint.
          if (dossier.name === "preparation") ajouter(unite.document, unite.statut);
        } catch {
          // Une ligne illisible ne masque pas les versions des autres.
        }
      }
    }

    const texte = lireTexte(join(dossierCorpus, "manifest.json"));
    if (texte === null) continue;
    try {
      const manifeste = JSON.parse(texte) as {
        document?: unknown;
        text_id?: unknown;
        version?: unknown;
        documents?: unknown;
        textes?: unknown;
        documents_versions?: unknown;
        documents_par_type?: unknown;
      };
      ajouter(manifeste.document, manifeste.version);
      ajouter(manifeste.text_id, manifeste.version);
      // Un corpus à plusieurs documents déclare la version de chacun.
      if (Array.isArray(manifeste.documents)) {
        for (const element of manifeste.documents) {
          if (typeof element !== "object" || element === null) continue;
          const document = element as { document?: unknown; version?: unknown };
          ajouter(document.document, document.version);
        }
      }
      if (Array.isArray(manifeste.textes)) {
        for (const element of manifeste.textes) {
          if (typeof element !== "object" || element === null) continue;
          const texteManifeste = element as { text_id?: unknown; version?: unknown };
          ajouter(texteManifeste.text_id, texteManifeste.version);
        }
      }
      // Le CEPD porte la version de chaque document à côté de son type : c'est
      // elle qu'une entrée de veille compare pour dire une nouvelle version.
      if (dossier.name === "cepd") {
        const documents = manifeste.documents_versions;
        if (typeof documents === "object" && documents !== null) {
          for (const [document, version] of Object.entries(documents)) ajouter(document, version);
        }
      }
      // La doctrine CNIL déclare l'URL de son PDF : une réédition sous le même
      // identifiant porte une autre URL.
      if (
        dossier.name === "cnil_doctrine" &&
        typeof manifeste.documents_par_type === "object" &&
        manifeste.documents_par_type !== null
      ) {
        for (const liste of Object.values(manifeste.documents_par_type)) {
          if (!Array.isArray(liste)) continue;
          for (const element of liste) {
            if (typeof element !== "object" || element === null) continue;
            const document = element as { slug?: unknown; url?: unknown };
            ajouter(document.slug, document.url);
          }
        }
      }
    } catch {
      // Un manifeste illisible ne masque pas les versions des unités.
    }
  }
  return versions;
}

/** Dernier segment décodé du chemin d'une URL, comme la veille `doctrine_ue` nomme un document. */
function nomDePage(url: string): string {
  try {
    return decodeURIComponent(new URL(url).pathname.split("/").filter(Boolean).at(-1) ?? "");
  } catch {
    return "";
  }
}

/**
 * Documents explicitement écartés par un corpus, avec leur motif. La CJUE publie
 * une liste par CELEX, le CEPD une liste par slug, la doctrine CNIL et la
 * doctrine de la Commission une liste par URL, la préparation une liste par CELEX de proposition ou d'affaire ;
 * seuls les motifs durables écartent pour de bon, un échec transitoire laisse le
 * document manquant pour qu'une passe le rejoue. Les comptes des autres corpus
 * ne disent pas quel document a été écarté.
 *
 * Un écart durable ne sera pas réparé par une passe : une mention contraire à
 * la licence, un avis d'avocat général, un XHTML absent, un texte adopté.
 */
export function documentsEcartes(rootDir: string, corpus: string): Map<string, string> {
  const ecartes = new Map<string, string>();
  if (corpusDeclare(corpus)?.publieEcartes !== true) {
    return ecartes;
  }
  const chemin = join(rootDir, "data", "corpus", corpus, "manifest.json");
  const texte = lireTexte(chemin);
  if (texte === null) return ecartes;
  try {
    const manifeste = JSON.parse(texte) as {
      couverture?: {
        documents_ecartes?: {
          celex?: unknown;
          document?: unknown;
          motif?: unknown;
          slug?: unknown;
          raison?: unknown;
        }[];
      };
      documents_ecartes?: { url?: unknown; raison?: unknown }[];
    };
    if (corpus === "cnil_doctrine") {
      // La doctrine écarte par URL ; l'entrée de veille désigne le document par
      // son slug, celui que la synchronisation lui aurait donné. Seule une
      // mention contraire est durable : un PDF en échec est rejoué par
      // `cnil-doctrine:sync`, donc l'entrée doit rester manquante.
      for (const document of manifeste.documents_ecartes ?? []) {
        if (typeof document.url !== "string" || typeof document.raison !== "string") continue;
        if (!document.raison.startsWith("mention contraire")) continue;
        try {
          ecartes.set(slugDe(document.url), document.raison);
        } catch {
          // Une URL sans slug exploitable ne désigne aucun document.
        }
      }
      return ecartes;
    }
    if (corpus === "doctrine_ue") {
      // Les écarts viennent de la liste explicite du descripteur : ils sont
      // durables. L'entrée de veille désigne le document par le dernier segment
      // de l'URL de sa page.
      for (const document of manifeste.documents_ecartes ?? []) {
        if (typeof document.url !== "string" || typeof document.raison !== "string") continue;
        const nom = nomDePage(document.url);
        if (nom !== "") ecartes.set(nom, document.raison);
      }
      return ecartes;
    }
    for (const document of manifeste.couverture?.documents_ecartes ?? []) {
      if (corpus === "preparation") {
        // La préparation écarte par CELEX de proposition ou d'affaire.
        if (
          typeof document.document === "string" &&
          typeof document.motif === "string" &&
          MOTIFS_DURABLES_PREPARATION.has(document.motif)
        ) {
          ecartes.set(document.document, document.motif);
        }
        continue;
      }
      if (corpus === "cepd") {
        if (
          typeof document.slug === "string" &&
          document.slug !== "" &&
          typeof document.raison === "string" &&
          motifDurableCePd(document.raison)
        ) {
          ecartes.set(document.slug, document.raison);
        }
        continue;
      }
      if (
        typeof document.celex === "string" &&
        typeof document.motif === "string" &&
        MOTIFS_DURABLES.has(document.motif)
      ) {
        ecartes.set(document.celex, document.motif);
      }
    }
  } catch {
    // Un manifeste illisible laisse la carte vide : les documents sont alors manquants.
  }
  return ecartes;
}
