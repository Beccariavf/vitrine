/**
 * Veille des nouveaux dépôts de doctrine universitaire HAL (#187).
 *
 * La source interroge l'API de recherche de HAL avec la même construction de
 * requête et la même règle de rattachement que le corpus `hal`
 * (`mcp/corpus/hal/client.ts`, `parse.ts`, `termes.json`) : les termes
 * discriminants sont cherchés dans le titre, les mots-clés et le résumé, et un
 * dépôt n'est retenu que s'il se rattache à une matière. La seule différence est
 * la fenêtre : `submittedDate_tdate` borne la requête aux dépôts récents (trente
 * jours, ou depuis la dernière passe réussie si elle est plus récente), pour ne
 * pas relire les 2 629 dépôts déjà au corpus à chaque passe.
 *
 * Un dépôt absent du manifeste `data/corpus/hal/manifest.json` produit une
 * entrée `source: "hal"`. Les dépôts de `hal-exclusions.json` sont ignorés, et
 * une entrée déjà écrite pour un dépôt exclu est retirée par la passe suivante :
 * c'est le seul mécanisme de retrait, `writeEntries` ne supprimant jamais une
 * entrée qui disparaît d'une source. Une entrée rejetée à la revue se déclare
 * donc en ajoutant son `halId` et sa raison à `hal-exclusions.json`.
 *
 * Politesse : une requête par seconde au plus, `User-Agent` générique du
 * client HAL. Aucun PDF n'est téléchargé : la veille ne lit que des métadonnées.
 */

import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { interrogerHal, ID_HAL } from "../../mcp/corpus/hal/client.ts";
import type { DepotHal, FetchHal } from "../../mcp/corpus/hal/client.ts";
import {
  auteursDuDepot,
  dateIsoHal,
  dedoublonner,
  lienHal,
  ouvrageDuDepot,
  resumeDuDepot,
  revueDuDepot,
  themesDuDepot,
  titreDuDepot,
  typeDuDepot,
} from "../../mcp/corpus/hal/parse.ts";
import { lireExclusions } from "../../mcp/corpus/hal/sync.ts";
import type { ExclusionHal } from "../../mcp/corpus/hal/sync.ts";
import { lireTermes } from "../../mcp/corpus/hal/termes.ts";
import type { TermesMatiere } from "../../mcp/corpus/hal/termes.ts";
import { dateValide, lireLectures } from "../../mcp/corpus/lectures.ts";
import { toSummary } from "../summary.ts";
import type { Entry } from "../types.ts";

/** Identifiant stable de la source, écrit dans chaque entrée. */
export const SOURCE_ID = "hal";

/** Hôte canonique des entrées, lu par le test du contrat des entrées. */
export const HOTE_ENTREES = "hal.science";

/** Fenêtre par défaut, en jours, quand aucune passe n'a encore réussi. */
export const FENETRE_JOURS = 30;

/** Termes discriminants du corpus, partagés avec `hal:sync`. */
export const TERMES = fileURLToPath(
  new URL("../../mcp/corpus/hal/termes.json", import.meta.url),
);

/** Exclusions déclarées par la revue, partagées avec `hal:sync`. */
export const EXCLUSIONS = fileURLToPath(
  new URL("../../mcp/corpus/hal/hal-exclusions.json", import.meta.url),
);

/** Manifeste du corpus : il dit quels dépôts y sont déjà connus. */
export const MANIFESTE = join("data", "corpus", "hal", "manifest.json");

const DATE_ISO = /^\d{4}-\d{2}-\d{2}$/;

const TYPES = new Set(["ART", "COUV", "OUV"]);

/** Manifeste lu : identifiants de dépôts déjà connus, toutes sections confondues. */
export function lireManifesteHal(chemin: string): Set<string> {
  const connus = new Set<string>();
  if (!existsSync(chemin)) return connus;

  let valeur: unknown;
  try {
    valeur = JSON.parse(readFileSync(chemin, "utf8"));
  } catch (error) {
    const cause = error instanceof Error ? error.message : String(error);
    throw new Error(`Manifeste HAL illisible ${chemin} : ${cause}`);
  }
  if (typeof valeur !== "object" || valeur === null || Array.isArray(valeur)) {
    throw new Error(`Manifeste HAL illisible ${chemin} : objet attendu`);
  }

  const noter = (candidat: unknown): void => {
    if (typeof candidat === "string" && candidat !== "") connus.add(candidat);
  };
  const noterListe = (liste: unknown, champs: readonly string[]): void => {
    if (!Array.isArray(liste)) return;
    for (const element of liste) {
      if (typeof element !== "object" || element === null) continue;
      const record = element as Record<string, unknown>;
      for (const champ of champs) noter(record[champ]);
    }
  };

  const documents = (valeur as { documents_par_type?: unknown }).documents_par_type;
  if (typeof documents === "object" && documents !== null && !Array.isArray(documents)) {
    for (const liste of Object.values(documents)) noterListe(liste, ["slug", "halId"]);
  }
  noterListe((valeur as { doublons?: unknown }).doublons, ["halId", "retenu"]);
  noterListe((valeur as { documents_ecartes?: unknown }).documents_ecartes, ["halId"]);
  noterListe((valeur as { non_recuperes?: unknown }).non_recuperes, ["halId"]);
  noterListe((valeur as { exclusions_appliquees?: unknown }).exclusions_appliquees, ["halId"]);
  return connus;
}

/** Identifiant d'entrée : stable, adressé par le `halId`. */
export function identifiant(halId: string): string {
  return createHash("sha256")
    .update(`${SOURCE_ID}|${halId}`, "utf8")
    .digest("hex")
    .slice(0, 16);
}

/** Date `AAAA-MM-JJ` reculée de `jours`, sans dépendre du fuseau local. */
function joursAvant(date: string, jours: number): string {
  const instant = Date.parse(`${date}T00:00:00Z`);
  return new Date(instant - jours * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

/**
 * Début de la fenêtre : trente jours en arrière, ou la dernière lecture réussie
 * si elle est plus récente. Une date inconnue ou invalide ne borne rien de plus.
 */
export function debutFenetre(datePasse: string, derniereLecture: string | null): string {
  const defaut = joursAvant(datePasse, FENETRE_JOURS);
  const derniere = dateValide(derniereLecture);
  return derniere !== null && derniere > defaut ? derniere : defaut;
}

/** Filtre HAL de la fenêtre, borné à la passe. */
export function filtreFenetre(debut: string): string {
  return `submittedDate_tdate:[${debut}T00:00:00Z TO NOW]`;
}

/**
 * Résumé de l'entrée : « Auteurs — revue », puis le résumé de HAL, le tout
 * nettoyé et tronqué par `veille/summary.ts`. L'ouvrage remplace la revue quand
 * le dépôt n'en déclare pas.
 */
export function synthese(depot: DepotHal): string | null {
  const tete = [auteursDuDepot(depot).join(", "), revueDuDepot(depot) ?? ouvrageDuDepot(depot)]
    .filter((partie): partie is string => partie !== undefined && partie !== "")
    .join(" — ");
  const resume = resumeDuDepot(depot);
  const texte = [tete, resume].filter((partie) => partie !== "").join(" — ");
  return toSummary(texte === "" ? null : texte);
}

/** Entrée d'un dépôt retenu ; lève plutôt que de produire une entrée sans date. */
export function entreeDeDepot(depot: DepotHal, themes: readonly string[]): Entry {
  const date = dateIsoHal(depot.producedDate_s);
  if (date === null) {
    throw new Error(`${depot.halId_s} : date de production absente ou non ISO`);
  }
  const type = typeDuDepot(depot);
  if (type === undefined || !TYPES.has(type)) {
    throw new Error(`${depot.halId_s} : type de dépôt absent ou hors ART/COUV/OUV`);
  }
  return {
    id: identifiant(depot.halId_s),
    title: titreDuDepot(depot),
    officialTitle: titreDuDepot(depot),
    url: lienHal(depot.halId_s),
    publishedAt: `${date}T12:00:00.000Z`,
    summary: synthese(depot),
    references: [],
    themes: [...themes],
    source: SOURCE_ID,
    document: depot.halId_s,
    type,
    motif: "nouveau",
  };
}

/** Liste récursivement les fichiers `.json` sous `dir`. */
function fichiersJson(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const chemins: string[] = [];
  for (const element of readdirSync(dir, { withFileTypes: true })) {
    const chemin = join(dir, element.name);
    if (element.isDirectory()) chemins.push(...fichiersJson(chemin));
    else if (element.isFile() && element.name.endsWith(".json")) chemins.push(chemin);
  }
  return chemins;
}

/**
 * Retire les entrées déjà écrites des dépôts que la revue a exclus. Aucune autre
 * entrée n'est touchée : le nom du fichier suffit à retrouver l'entrée, dont la
 * source est vérifiée avant suppression.
 */
export function retirerEntreesExclues(
  rootDir: string,
  halIds: ReadonlySet<string>,
): number {
  if (halIds.size === 0) return 0;
  const noms = new Set([...halIds].map((halId) => `${identifiant(halId)}.json`));
  let retirees = 0;
  for (const chemin of fichiersJson(join(rootDir, "data", "entries"))) {
    const nom = basename(chemin);
    if (!noms.has(nom)) continue;
    try {
      const valeur = JSON.parse(readFileSync(chemin, "utf8")) as { source?: unknown };
      if (valeur.source !== SOURCE_ID) continue;
    } catch {
      continue;
    }
    rmSync(chemin, { force: true });
    retirees += 1;
  }
  return retirees;
}

export type PasseHalOptions = {
  /** Racine du dépôt : `data/` y est lu et les entrées exclues y sont retirées. */
  rootDir?: string;
  /** Réponses de l'API, simulées en test. */
  fetchHal?: FetchHal;
  /** Attente injectable : les tests la remplacent par une fonction vide. */
  attendre?: (ms: number) => Promise<void>;
  /** Attente avant chaque requête, 1 000 ms par défaut (une requête par seconde). */
  pauseEntreMs?: number;
  /** Date de la passe. */
  maintenant?: Date;
  termesPath?: string;
  exclusionsPath?: string;
  manifestePath?: string;
  /** Dernière lecture réussie ; par défaut lue dans `data/veille/etat.json`. */
  derniereLecture?: string | null;
};

export type ResultatPasseHal = {
  raw: string[];
  entries: Entry[];
  warnings: string[];
  notes: string[];
};

/**
 * Une passe : les dépôts déposés dans la fenêtre sont lus matière par matière,
 * filtrés (exclusions, manifeste, rattachement, date), dédoublonnés, puis rendus
 * en entrées. Les nouvelles entrées sont listées pour la revue.
 */
export async function passeHal(options: PasseHalOptions = {}): Promise<ResultatPasseHal> {
  const rootDir = options.rootDir ?? process.cwd();
  const instant = options.maintenant ?? new Date();
  const datePasse = Number.isNaN(instant.getTime()) ? "" : instant.toISOString().slice(0, 10);
  if (!DATE_ISO.test(datePasse) || Number.isNaN(Date.parse(datePasse))) {
    throw new Error(`Date de passe attendue AAAA-MM-JJ ; reçue « ${datePasse} »`);
  }

  const matieres: TermesMatiere[] = lireTermes(options.termesPath ?? TERMES);
  const exclusions: ExclusionHal[] = lireExclusions(options.exclusionsPath ?? EXCLUSIONS);
  const exclusionsParId = new Map(exclusions.map((exclusion) => [exclusion.halId, exclusion]));
  const connus = lireManifesteHal(options.manifestePath ?? join(rootDir, MANIFESTE));

  const derniere =
    options.derniereLecture !== undefined
      ? options.derniereLecture
      : (lireLectures(rootDir).get(SOURCE_ID) ?? null);
  const debut = debutFenetre(datePasse, derniere);
  const filtre = filtreFenetre(debut);

  const lus: DepotHal[] = [];
  const vus = new Set<string>();
  const warnings: string[] = [];
  let sansIdentifiant = 0;
  let requetes = 0;
  for (const matiere of matieres) {
    let cursorMark = "*";
    for (;;) {
      const reponse = await interrogerHal({
        termes: matiere.termes,
        filtres: [filtre],
        cursorMark,
        ...(options.fetchHal === undefined ? {} : { fetchHal: options.fetchHal }),
        ...(options.attendre === undefined ? {} : { attendre: options.attendre }),
        ...(options.pauseEntreMs === undefined ? {} : { pauseEntreMs: options.pauseEntreMs }),
      });
      requetes += 1;
      for (const depot of reponse.docs) {
        if (typeof depot.halId_s !== "string" || !ID_HAL.test(depot.halId_s)) {
          // Un identifiant absent ou d'une forme inconnue ne peut pas être
          // comparé au manifeste : il est signalé, jamais perdu en silence.
          sansIdentifiant += 1;
          warnings.push(
            `${SOURCE_ID} : dépôt sans identifiant HAL exploitable (« ${titreDuDepot(depot)} »), ignoré`,
          );
          continue;
        }
        if (vus.has(depot.halId_s)) continue;
        vus.add(depot.halId_s);
        lus.push(depot);
      }
      if (reponse.nextCursorMark === cursorMark) break;
      cursorMark = reponse.nextCursorMark;
      if (requetes > 10_000) {
        throw new Error("HAL : pagination sans fin (10 000 pages), passe interrompue");
      }
    }
  }

  // Une entrée déjà écrite pour un dépôt exclu disparaît : `writeEntries` ne
  // supprime jamais rien, c'est donc la passe qui retire le fichier.
  const retirees = retirerEntreesExclues(rootDir, new Set(exclusionsParId.keys()));

  const candidats: DepotHal[] = [];
  const themesParId = new Map<string, string[]>();
  let dejaConnus = 0;
  let exclus = 0;
  let horsMatieres = 0;
  let sansDate = 0;

  for (const depot of lus) {
    const halId = depot.halId_s;
    if (exclusionsParId.has(halId)) {
      exclus += 1;
      continue;
    }
    if (connus.has(halId)) {
      dejaConnus += 1;
      continue;
    }
    const themesDu = themesDuDepot(depot, matieres);
    if (themesDu.length === 0) {
      horsMatieres += 1;
      continue;
    }
    if (dateIsoHal(depot.producedDate_s) === null) {
      sansDate += 1;
      warnings.push(`${SOURCE_ID} ${halId} : date de production absente ou non ISO, dépôt ignoré`);
      continue;
    }
    const type = typeDuDepot(depot);
    if (type === undefined || !TYPES.has(type)) {
      warnings.push(`${SOURCE_ID} ${halId} : type de dépôt absent ou hors ART/COUV/OUV, dépôt ignoré`);
      continue;
    }
    themesParId.set(halId, themesDu);
    candidats.push(depot);
  }

  // Deux dépôts de la même œuvre ne produisent qu'une entrée, comme au corpus.
  const { retenus, doublons } = dedoublonner(candidats);
  const entries = retenus.map((depot) =>
    entreeDeDepot(depot, themesParId.get(depot.halId_s) ?? []),
  );

  const notes = [
    `${SOURCE_ID} : ${requetes} requête(s), ${lus.length} dépôt(s) lu(s) depuis le ${debut}, ` +
      `${entries.length} nouvelle(s) entrée(s), ${dejaConnus} déjà au manifeste, ` +
      `${exclus} exclu(s), ${horsMatieres} hors matières, ${sansDate} sans date, ` +
      `${sansIdentifiant} sans identifiant, ` +
      `${doublons.length} doublon(s), ${retirees} entrée(s) retirée(s)`,
    ...entries.map(
      (entry) =>
        `${SOURCE_ID} : à revoir — ${entry.document} — ${entry.title} — ` +
        `matières : ${entry.themes.join(", ")}`,
    ),
  ];

  return { raw: [], entries, warnings, notes };
}
