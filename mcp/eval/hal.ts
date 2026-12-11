/**
 * Mesure de l'apport de la doctrine HAL aux réponses du connecteur.
 *
 * Le jeu `questions-hal.csv` associe à chaque question de juriste un document
 * `hal` pertinent et la norme applicable, prise dans un corpus officiel. Chaque
 * question est envoyée à `search` sans filtre de collection, comme le connecteur
 * le fait : on relève le rang du passage `hal` désigné comme pertinent, son
 * marquage de doctrine, et le rang de la norme. Le rang de la norme sans HAL est
 * celui qu'elle occupe une fois les passages `hal` retirés du même classement :
 * la recherche dense ordonne les autres unités indépendamment de la présence de
 * HAL, ce rang dit donc si HAL évince la norme du top 5.
 */

import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { Embedder } from "../embed/embedder.ts";
import { cheminIndex, creerEmbedder, lireFournisseur, lireUnites } from "../index/build.ts";
import type { Index } from "../index/search.ts";
import { openIndex } from "../index/search.ts";
import type { Passage } from "../tools.ts";
import { search } from "../tools.ts";
import { refSatisfaite } from "./run.ts";

const ICI = dirname(fileURLToPath(import.meta.url));
const RACINE = fileURLToPath(new URL("../..", import.meta.url));
const QUESTIONS = join(ICI, "questions-hal.csv");

/** Nombre de passages demandés : le critère porte sur les dix premiers. */
export const PROFONDEUR = 10;

/** Les cinq matières du corpus `hal` (`mcp/corpus/hal/termes.json`). */
export const MATIERES = [
  "donnees-personnelles",
  "ia",
  "cybersecurite",
  "donnees-non-personnelles",
  "plateformes",
] as const;

export type Matiere = (typeof MATIERES)[number];

export type QuestionHal = {
  question: string;
  matiere: Matiere;
  /**
   * Passage HAL pertinent : un fragment précis (`hal-<id>#f12`) ou une notice
   * entière, qui n'a qu'une unité (identifiant de dépôt seul).
   */
  doctrine: string;
  /** Article ou document du corpus officiel qui porte la norme applicable. */
  norme: string;
};

/** Ce qu'une question rend : les trois critères, plus la norme hors HAL. */
export type MesureHal = {
  question: QuestionHal;
  /** Rang du passage HAL désigné ; 0 s'il est absent. */
  rangDoctrine: number;
  /** Référence du passage HAL retenu, vide si aucun. */
  refDoctrine: string;
  /** Vrai si ce passage porte la mention « doctrine — opinion d'auteur ». */
  marquage: boolean;
  /** Rang de la norme attendue ; 0 si elle est absente. */
  rangNorme: number;
  /** Rang de la norme une fois les passages HAL retirés ; 0 si absente. */
  rangNormeSansHal: number;
};

const ENTETE = "question,matiere,doctrine,norme";

/** Lit le jeu HAL ; lève sur un en-tête ou une ligne mal formés. */
export function lireQuestionsHal(csv: string): QuestionHal[] {
  const lignes = csv
    .split(/\r?\n/)
    .filter((ligne) => ligne.trim() !== "");
  const entete = lignes.shift();
  if (entete !== ENTETE) {
    throw new Error(`En-tête inattendu : ${entete ?? "(vide)"}`);
  }
  return lignes.map((ligne, index) => {
    const champs = ligne.split(",");
    if (champs.length !== 4) {
      throw new Error(`Ligne ${index + 2} illisible : ${ligne}`);
    }
    const [question = "", matiere = "", doctrine = "", norme = ""] = champs;
    if (question.trim() === "") {
      throw new Error(`Ligne ${index + 2} : question vide`);
    }
    if (!MATIERES.includes(matiere as Matiere)) {
      throw new Error(`Ligne ${index + 2} : matière inconnue « ${matiere} »`);
    }
    if (doctrine.trim() === "") {
      throw new Error(`Ligne ${index + 2} : document HAL absent`);
    }
    if (norme.trim() === "") {
      throw new Error(`Ligne ${index + 2} : norme absente`);
    }
    return { question, matiere: matiere as Matiere, doctrine, norme };
  });
}

/**
 * Échoue avant toute mesure si un passage HAL ou une norme manque au corpus.
 * Une référence sans `#` vise un document entier : `documents` porte alors les
 * identifiants de document des corpus. Un passage désigné avec `#` doit exister
 * tel quel ; une notice sans `#` doit être un document du corpus `hal`.
 */
export function validerJeuHal(
  questions: QuestionHal[],
  refs: Set<string>,
  documents: Set<string>,
  refsHal: Set<string>,
  documentsHal: Set<string>,
): void {
  for (const question of questions) {
    const passe = question.doctrine.includes("#")
      ? refsHal.has(question.doctrine)
      : documentsHal.has(question.doctrine);
    if (!passe) {
      throw new Error(
        `Passage HAL absent du corpus hal : ${question.doctrine} (${question.question})`,
      );
    }
    if (refs.has(question.norme)) continue;
    if (!question.norme.includes("#") && documents.has(question.norme)) continue;
    throw new Error(
      `Norme absente du corpus : ${question.norme} (${question.question})`,
    );
  }
}

/** Rang du premier passage satisfaisant `ref`, 0 si aucun. */
function rangDe(passages: Passage[], ref: string): number {
  return passages.findIndex((passage) => refSatisfaite(passage.ref, ref)) + 1;
}

/** Une mesure par question, à partir des passages rendus par `search`. */
export function mesurerQuestion(question: QuestionHal, passages: Passage[]): MesureHal {
  const positionDoctrine = passages.findIndex(
    (passage) => passage.corpus === "hal" && refSatisfaite(passage.ref, question.doctrine),
  );
  const doctrine = positionDoctrine === -1 ? undefined : passages[positionDoctrine];
  const sansHal = passages.filter((passage) => passage.corpus !== "hal");
  return {
    question,
    rangDoctrine: positionDoctrine + 1,
    refDoctrine: doctrine?.ref ?? "",
    marquage:
      doctrine?.marquage?.mention.includes("doctrine — opinion d'auteur, pas une source officielle") ??
      false,
    rangNorme: rangDe(passages, question.norme),
    rangNormeSansHal: rangDe(sansHal, question.norme),
  };
}

/** Vrai si le rang tombe dans la fenêtre demandée (1 à `limite`). */
export function dansLaFenetre(rang: number, limite: number): boolean {
  return rang >= 1 && rang <= limite;
}

/**
 * Envoie chaque question à `search` sans filtre de collection. Les seuils de
 * confiance sont désactivés, comme dans `mcp/eval/run.ts` : on mesure un
 * classement, pas un refus.
 */
export async function mesurerJeuHal(
  rootDir: string,
  questions: QuestionHal[],
  deps: { embedder: Embedder; index: Index },
): Promise<MesureHal[]> {
  const mesures: MesureHal[] = [];
  for (const question of questions) {
    const resultat = await search(
      rootDir,
      { question: question.question, k: PROFONDEUR },
      { ...deps, seuils: { bas: -1, haut: 2, marge: 0 } },
    );
    mesures.push(mesurerQuestion(question, resultat.passages));
  }
  return mesures;
}

function cellule(valeur: string): string {
  return valeur.replaceAll("|", "\\|");
}

/** Le rapport daté, en Markdown : tableau par question et totaux. */
export function formaterRapport(mesures: MesureHal[], date: string): string {
  const lignes = [
    `# Apport de la doctrine HAL — mesure du ${date}`,
    "",
    "Recherche réelle de chaque question par `search` sans filtre de collection, " +
      "mode dense du serveur, dix passages demandés, seuils de confiance désactivés " +
      "(`mcp/eval/hal.ts`, comme `mcp/eval/run.ts`). Le passage HAL désigné par question " +
      "est un fragment précis ou une notice. Le rang de la norme sans HAL est celui " +
      "qu'elle occupe une fois les passages HAL retirés du même classement.",
    "",
    "| # | Matière | Question | Passage HAL | Rang HAL | Marquage | Norme | Rang norme | Rang norme sans HAL |",
    "| - | ------- | -------- | ----------- | -------- | -------- | ----- | ---------- | ------------------- |",
  ];
  mesures.forEach((mesure, index) => {
    lignes.push(
      `| ${index + 1} | ${mesure.question.matiere} | ${cellule(mesure.question.question)} | ` +
        `${mesure.refDoctrine === "" ? mesure.question.doctrine : mesure.refDoctrine} | ` +
        `${mesure.rangDoctrine === 0 ? "absent" : mesure.rangDoctrine} | ` +
        `${mesure.marquage ? "oui" : "non"} | ${mesure.question.norme} | ` +
        `${mesure.rangNorme === 0 ? "absent" : mesure.rangNorme} | ` +
        `${mesure.rangNormeSansHal === 0 ? "absent" : mesure.rangNormeSansHal} |`,
    );
  });
  const total = mesures.length;
  const hal = mesures.filter((mesure) => dansLaFenetre(mesure.rangDoctrine, PROFONDEUR)).length;
  const hal5 = mesures.filter((mesure) => dansLaFenetre(mesure.rangDoctrine, 5)).length;
  const marques = mesures.filter((mesure) => mesure.marquage).length;
  const normes = mesures.filter((mesure) => dansLaFenetre(mesure.rangNorme, 5)).length;
  const normesSansHal = mesures.filter((mesure) =>
    dansLaFenetre(mesure.rangNormeSansHal, 5),
  ).length;
  lignes.push(
    "",
    `Totaux : (a) passage HAL dans les ${PROFONDEUR} premiers ${hal}/${total} · ` +
      `(b) marquage « doctrine — opinion d'auteur, pas une source officielle » ${marques}/${total} · ` +
      `(c) norme dans les 5 premiers ${normes}/${total} · ` +
      `norme dans les 5 premiers sans HAL ${normesSansHal}/${total}.`,
    `Profondeur par défaut du connecteur (5 passages) : passage HAL dans les 5 premiers ${hal5}/${total}.`,
    "",
  );
  return lignes.join("\n");
}

async function main(argv: string[]): Promise<void> {
  const rootDir = resolve(valeurDe("--root", argv) ?? RACINE);
  const unites = lireUnites(rootDir);
  const questions = lireQuestionsHal(readFileSync(QUESTIONS, "utf8"));
  validerJeuHal(
    questions,
    new Set(unites.map((unite) => unite.ref)),
    new Set(unites.map((unite) => unite.document)),
    new Set(unites.filter((unite) => unite.corpus === "hal").map((unite) => unite.ref)),
    new Set(unites.filter((unite) => unite.corpus === "hal").map((unite) => unite.document)),
  );
  const embedder = creerEmbedder(lireFournisseur(undefined), {});
  const index = openIndex(cheminIndex(rootDir));
  const mesures = await mesurerJeuHal(rootDir, questions, { embedder, index });
  process.stdout.write(formaterRapport(mesures, new Date().toISOString().slice(0, 10)));
}

/** Valeur d'une option `--nom valeur`, absente si l'option ne la porte pas. */
function valeurDe(nom: string, argv: string[]): string | undefined {
  const position = argv.indexOf(nom);
  const valeur = position === -1 ? undefined : argv[position + 1];
  return valeur === undefined || valeur === "" ? undefined : valeur;
}

const entre = process.argv[1];
if (entre !== undefined && import.meta.url === pathToFileURL(resolve(entre)).href) {
  await main(process.argv.slice(2));
}
