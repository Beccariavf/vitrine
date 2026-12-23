/**
 * Lit l'archive globale JADE et ses incréments quotidiens en flux.
 *
 * Le fichier `Freemium_jade_global_*.tar.gz` pèse plus d'un gigaoctet et son
 * contenu décompressé davantage : le lecteur tar incrémental vit dans
 * `../tar.ts` et n'est pas répété ici. Seules les entrées
 * `jade/global/publie/**\/*.xml` et `jade/global/inedit/**\/*.xml` sont rendues ;
 * les autres sont sautées sans être matérialisées. Un incrément range les mêmes
 * chemins sous un dossier daté (`20261204-215915/jade/global/…`) et peut porter
 * une liste de suppressions (`liste_suppression_jade.dat`).
 */

import { Readable } from "node:stream";
import type { EntreeTar } from "../tar.ts";
import { lireEntreesTar } from "../tar.ts";
import type { OptionsTar, ReponseFlux } from "../tar.ts";

export type { FetchFlux, ReponseFlux } from "../tar.ts";
export { MAX_ENTREE_OCTETS, lireEntreesTar } from "../tar.ts";

/** Fonds JADE : une décision publiée au recueil ou inédite. */
export type Fonds = "publie" | "inedit";

/** Une entrée XML retenue de l'archive. */
export type EntreeJade = EntreeTar & {
  /** Fonds d'origine, `publie` ou `inedit`. */
  fonds: Fonds;
};

export type OptionsArchive = OptionsTar;

/** Dossier daté qui préfixe les chemins d'un incrément. */
const PREFIXE_INCREMENT = /^\d{8}-\d{6}\//;

/** Motif par défaut : les XML publiés et inédits de `jade/global`, préfixés ou non. */
export const MOTIF_XML_JADE =
  /^(?:\d{8}-\d{6}\/)?jade\/global\/(?:publie|inedit)\/(?:.+\/)?[^/]+\.xml$/i;

/** Liste des décisions retirées par un incrément. */
export const MOTIF_SUPPRESSIONS_JADE = /^(?:\d{8}-\d{6}\/)?liste_suppression_jade\.dat$/i;

/** Fonds d'une entrée, ou `null` hors des deux fonds admis. */
function fondsDe(nom: string): Fonds | null {
  const chemin = nom.replace(PREFIXE_INCREMENT, "");
  if (chemin.startsWith("jade/global/publie/")) return "publie";
  if (chemin.startsWith("jade/global/inedit/")) return "inedit";
  return null;
}

/** Un élément d'incrément : une décision publiée ou les identifiants retirés. */
export type ElementIncrement =
  | { type: "decision"; entree: EntreeJade }
  | { type: "suppressions"; identifiants: string[] };

/** Identifiants `CETATEXT…` d'une liste de suppressions, une ligne par chemin. */
export function identifiantsSupprimes(texte: string): string[] {
  return [...new Set(texte.match(/CETATEXT\d+/g) ?? [])];
}

/**
 * Rend les décisions et les suppressions d'un incrément JADE, dans l'ordre du
 * tar. Le flux source doit être le `.tar.gz` brut.
 */
export async function* lireIncrementJade(
  source: AsyncIterable<Uint8Array> | Readable,
  options: OptionsArchive = {},
): AsyncGenerator<ElementIncrement> {
  for await (const entree of lireEntreesTar(source, {
    ...options,
    motif: new RegExp(`${MOTIF_XML_JADE.source}|${MOTIF_SUPPRESSIONS_JADE.source}`, "i"),
  })) {
    if (MOTIF_SUPPRESSIONS_JADE.test(entree.nom)) {
      yield { type: "suppressions", identifiants: identifiantsSupprimes(entree.donnees.toString("utf8")) };
      continue;
    }
    const fonds = fondsDe(entree.nom);
    if (fonds === null) continue;
    yield { type: "decision", entree: { ...entree, fonds } };
  }
}

/**
 * Rend les entrées XML de l'archive JADE, une par une, dans l'ordre du tar. Le
 * flux source doit être le `.tar.gz` brut.
 */
export async function* lireEntreesJade(
  source: AsyncIterable<Uint8Array> | Readable,
  options: OptionsArchive = {},
): AsyncGenerator<EntreeJade> {
  for await (const entree of lireEntreesTar(source, {
    ...options,
    motif: options.motif ?? MOTIF_XML_JADE,
  })) {
    const fonds = fondsDe(entree.nom);
    if (fonds === null) continue;
    yield { ...entree, fonds };
  }
}

/** Ouvre une réponse HTTP en flux et rend ses entrées JADE. */
export async function* lireEntreesDepuisReponse(
  reponse: ReponseFlux,
  options: OptionsArchive = {},
): AsyncGenerator<EntreeJade> {
  if (!reponse.ok) {
    throw new Error(`Archive JADE refusée (HTTP ${reponse.status})`);
  }
  if (reponse.body === null) {
    throw new Error("Archive JADE sans corps lisible en flux");
  }
  yield* lireEntreesJade(Readable.fromWeb(reponse.body), options);
}
