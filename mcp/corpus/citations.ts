/**
 * Citations d'une décision : les instruments et les articles que son texte
 * nomme, lus au niveau du document et attribués par la proposition qui les
 * porte.
 *
 * La précision prime. Un article n'est retenu que si son instrument suit
 * immédiatement le connecteur français (`du`, `de la`, `de l'`, `des`) — ou,
 * forme anglaise, `of` —, ou si l'instrument précède sa liste dans la même
 * proposition ou le même en-tête. Un instrument hors périmètre, un article du
 * code pénal hors du périmètre du corpus ou une anaphore ambiguë ne produisent
 * rien : une liste vide est préférée à une attribution inventée.
 *
 * L'extraction se fait à la lecture, sans index ni stockage. Le cache ne garde
 * que les citations par document, jamais le texte.
 *
 * La présence d'un document se lit à la lecture dans `data/corpus/<corpus>/manifest.json` :
 * un instrument du périmètre absent du corpus est rendu avec `hors_corpus: true`,
 * et les trois outils refusent son identifiant par une phrase unique. Jamais de
 * constante : un manifeste ajouté fait disparaître la mention sans changement de
 * code.
 */

import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import type { Unite } from "./parse.ts";
import { citeArticle, formeArticle } from "./articles.ts";
import type { Article } from "./articles.ts";
import { CORPUS_DECISIONS, PERIMETRE } from "./registre.ts";

/** Un instrument cité, avec ses articles et son lien officiel. */
export type Citation = {
  /** Libellé court : `RGPD`, `loi 78-17`, `CPCE`… */
  instrument: string;
  /**
   * Identifiant officiel du document visé : CELEX (`32016R0679`) ou identifiant
   * Légifrance (`LEGITEXT000006068624`).
   */
  document: string;
  /** Articles normalisés, dans l'ordre de rencontre et sans doublon. */
  articles: string[];
  /** Forme affichable : `RGPD · art. 6, 12`. */
  reference: string;
  /** Lien officiel de l'instrument ; `null` quand il n'en a pas. */
  url: string | null;
};

/** Une citation rendue : son document et son appartenance au corpus, lues à la lecture. */
export type CitationRendue = Citation & { hors_corpus: boolean };

/** Une citation telle que la mesure la relit : sa référence et son passage. */
export type Attribution = {
  reference: string;
  /** Le passage du document qui a produit la citation. */
  extrait: string;
};

/** Nature d'un instrument : le mot qui porte son type, pour une anaphore. */
type Nature = "règlement" | "directive" | "loi" | "code" | "décision" | "recommandation";

type Instrument = {
  /** Libellé court rendu, aussi court que la forme citée. */
  libelle: string;
  /** Identifiant officiel du document : CELEX ou identifiant Légifrance. */
  identifiant: string;
  nature: Nature;
  url: string | null;
  /**
   * Formes reconnues, en sources de regex : elles sont groupées et ancrées par
   * les fonctions ci-dessous, jamais employées telles quelles.
   */
  alias: readonly string[];
  /**
   * Sigles admis sans connecteur après l'article, forme anglaise
   * (`Article 6 GDPR`) ou tableau (`article 82 LIL`).
   */
  sigle?: readonly string[];
  /**
   * Périmètre déclaré : `exclu` déclare le document visé hors du périmètre du
   * corpus, l'absence du champ vaut `couvert`. Aucun instrument n'est exclu
   * aujourd'hui ; une exclusion se déclare, elle ne se déduit jamais d'une date
   * ni d'un manifeste.
   */
  perimetre?: "exclu";
};

/** Qualificatif d'institution admis dans un alias, français ou anglais. */
const INSTITUTION = "(?:UE|EU|CE|EC|CEE|Euratom)";

/** Parenthèse d'institution d'un acte : « (UE) », « (CE, Euratom) ». */
const PARENTHESE = `\\(${INSTITUTION}(?:, ?${INSTITUTION})*\\)`;

/** Qualificatif d'institution, entre parenthèses ou non, espace compris : « (UE) », « UE ». */
const QUALIFICATIF = `(?:(?:${PARENTHESE}|(?:${INSTITUTION})) )?`;

/**
 * Le périmètre fermé, dans l'ordre de rendu : un article d'un autre instrument
 * n'est jamais rendu, même correctement attribué.
 */
const INSTRUMENTS: readonly Instrument[] = [
  {
    libelle: "RGPD",
    identifiant: "32016R0679",
    nature: "règlement",
    url: "https://eur-lex.europa.eu/legal-content/FR/TXT/?uri=CELEX:32016R0679",
    alias: [
      "RGPD",
      "GDPR",
      "règlement général sur la protection des données",
      `règlement ${PARENTHESE} (?:général sur la protection des données|(?:n[o°] ?)?2016/679)`,
      `règlement ${QUALIFICATIF}(?:n[o°] ?)?2016/679`,
      `Regulation ${QUALIFICATIF}(?:n[o°] ?)?2016/679`,
    ],
    sigle: ["RGPD", "GDPR"],
  },
  {
    libelle: "directive 95/46/CE",
    identifiant: "31995L0046",
    nature: "directive",
    url: "https://eur-lex.europa.eu/legal-content/FR/TXT/?uri=CELEX:31995L0046",
    alias: [
      `directive ${QUALIFICATIF}(?:n[o°] ?)?95/46(?:/(?:${INSTITUTION}))?`,
      "directive (?:du Parlement européen et du Conseil )?(?:n[o°] ?)?du 24 octobre 1995",
    ],
  },
  {
    libelle: "ePrivacy",
    identifiant: "32002L0058",
    nature: "directive",
    url: "https://eur-lex.europa.eu/legal-content/FR/TXT/?uri=CELEX:32002L0058",
    alias: [
      `directive ${QUALIFICATIF}(?:n[o°] ?)?2002/58(?:/(?:${INSTITUTION}))?`,
      "directive e-?privacy",
      "directive (?:du Parlement européen et du Conseil )?(?:n[o°] ?)?du 12 juillet 2002",
      "e-?privacy",
    ],
    sigle: ["e-?privacy"],
  },
  {
    libelle: "2016/680",
    identifiant: "32016L0680",
    nature: "directive",
    url: "https://eur-lex.europa.eu/legal-content/FR/TXT/?uri=CELEX:32016L0680",
    alias: [`directive ${QUALIFICATIF}(?:n[o°] ?)?2016/680`],
  },
  {
    libelle: "2023/1543",
    identifiant: "32023R1543",
    nature: "règlement",
    url: "https://eur-lex.europa.eu/legal-content/FR/TXT/?uri=CELEX:32023R1543",
    alias: [`règlement ${QUALIFICATIF}(?:n[o°] ?)?2023/1543`, `Regulation ${QUALIFICATIF}(?:n[o°] ?)?2023/1543`],
  },
  {
    libelle: "2023/1544",
    identifiant: "32023L1544",
    nature: "directive",
    url: "https://eur-lex.europa.eu/legal-content/FR/TXT/?uri=CELEX:32023L1544",
    alias: [`directive ${QUALIFICATIF}(?:n[o°] ?)?2023/1544`, `Directive ${QUALIFICATIF}(?:n[o°] ?)?2023/1544`],
  },
  {
    libelle: "2018/1725",
    identifiant: "32018R1725",
    nature: "règlement",
    url: "https://eur-lex.europa.eu/legal-content/FR/TXT/?uri=CELEX:32018R1725",
    alias: [
      `règlement ${QUALIFICATIF}(?:n[o°] ?)?2018/1725`,
      `Regulation ${QUALIFICATIF}(?:n[o°] ?)?2018/1725`,
    ],
  },
  {
    libelle: "2025/2518",
    identifiant: "32025R2518",
    nature: "règlement",
    url: "https://eur-lex.europa.eu/legal-content/FR/TXT/?uri=CELEX:32025R2518",
    alias: [
      `règlement ${QUALIFICATIF}(?:n[o°] ?)?2025/2518`,
      `Regulation ${QUALIFICATIF}(?:n[o°] ?)?2025/2518`,
    ],
  },
  {
    libelle: "2021/914",
    identifiant: "32021D0914",
    nature: "décision",
    url: "https://eur-lex.europa.eu/legal-content/FR/TXT/?uri=CELEX:32021D0914",
    alias: [
      `décision d'exécution ${PARENTHESE} (?:n[o°] ?)?2021/914`,
      `décision d'exécution (?:n[o°] ?)?2021/914`,
      `décision (?:n[o°] ?)?2021/914`,
    ],
  },
  {
    libelle: "2021/915",
    identifiant: "32021D0915",
    nature: "décision",
    url: "https://eur-lex.europa.eu/legal-content/FR/TXT/?uri=CELEX:32021D0915",
    alias: [
      `décision d'exécution ${PARENTHESE} (?:n[o°] ?)?2021/915`,
      `décision d'exécution (?:n[o°] ?)?2021/915`,
      `décision (?:n[o°] ?)?2021/915`,
    ],
  },
  {
    libelle: "Data Act",
    identifiant: "32023R2854",
    nature: "règlement",
    url: "https://eur-lex.europa.eu/legal-content/FR/TXT/?uri=CELEX:32023R2854",
    alias: [
      `règlement ${QUALIFICATIF}(?:n[o°] ?)?2023/2854`,
      "règlement sur les données",
      "Data Act",
    ],
    sigle: ["Data Act"],
  },
  {
    libelle: "DGA",
    identifiant: "32022R0868",
    nature: "règlement",
    url: "https://eur-lex.europa.eu/legal-content/FR/TXT/?uri=CELEX:32022R0868",
    alias: [
      `règlement ${QUALIFICATIF}(?:n[o°] ?)?2022/868`,
      "règlement sur la gouvernance (?:européenne )?des données",
      "DGA",
    ],
    sigle: ["DGA"],
  },
  {
    libelle: "directive Open Data",
    identifiant: "32019L1024",
    nature: "directive",
    url: "https://eur-lex.europa.eu/legal-content/FR/TXT/?uri=CELEX:32019L1024",
    alias: [
      `directive ${QUALIFICATIF}(?:n[o°] ?)?2019/1024`,
      "directive sur les données ouvertes",
    ],
  },
  {
    libelle: "2023/138",
    identifiant: "32023R0138",
    nature: "règlement",
    url: "https://eur-lex.europa.eu/legal-content/FR/TXT/?uri=CELEX:32023R0138",
    alias: [
      `règlement d'exécution ${PARENTHESE} (?:n[o°] ?)?2023/138`,
      `règlement d'exécution (?:n[o°] ?)?2023/138`,
    ],
  },
  {
    libelle: "2018/1807",
    identifiant: "32018R1807",
    nature: "règlement",
    url: "https://eur-lex.europa.eu/legal-content/FR/TXT/?uri=CELEX:32018R1807",
    alias: [`règlement ${QUALIFICATIF}(?:n[o°] ?)?2018/1807`],
  },
  {
    libelle: "2026/2394",
    identifiant: "32026H2394",
    nature: "recommandation",
    url: "https://eur-lex.europa.eu/legal-content/FR/TXT/?uri=CELEX:32026H2394",
    alias: [`recommandation ${QUALIFICATIF}(?:n[o°] ?)?2026/2394`],
  },
  {
    libelle: "2023/1622",
    identifiant: "32023R1622",
    nature: "règlement",
    url: "https://eur-lex.europa.eu/legal-content/FR/TXT/?uri=CELEX:32023R1622",
    alias: [
      `règlement d'exécution ${PARENTHESE} (?:n[o°] ?)?2023/1622`,
      `règlement d'exécution (?:n[o°] ?)?2023/1622`,
    ],
  },
  {
    libelle: "2026/2487",
    identifiant: "32026R2487",
    nature: "règlement",
    url: "https://eur-lex.europa.eu/legal-content/FR/TXT/?uri=CELEX:32026R2487",
    alias: [
      `règlement d'exécution ${PARENTHESE} (?:n[o°] ?)?2026/2487`,
      `règlement d'exécution (?:n[o°] ?)?2026/2487`,
      `(?:n[o°] ?)?2026/2487`,
    ],
  },
  {
    libelle: "2025/454",
    identifiant: "32025R0454",
    nature: "règlement",
    url: "https://eur-lex.europa.eu/legal-content/FR/TXT/?uri=CELEX:32025R0454",
    alias: [
      `règlement d'exécution ${PARENTHESE} (?:n[o°] ?)?2025/454`,
      `règlement d'exécution (?:n[o°] ?)?2025/454`,
      `(?:n[o°] ?)?2025/454`,
    ],
  },
  {
    libelle: "2026/2274",
    identifiant: "32026D2274",
    nature: "décision",
    url: "https://eur-lex.europa.eu/legal-content/FR/TXT/?uri=CELEX:32026D2274",
    alias: [
      `décision d'exécution ${PARENTHESE} (?:n[o°] ?)?2026/2274`,
      `décision d'exécution (?:n[o°] ?)?2026/2274`,
      `décision (?:n[o°] ?)?2026/2274`,
      `(?:n[o°] ?)?2026/2274`,
    ],
  },
  {
    libelle: "EHDS",
    identifiant: "32025R0327",
    nature: "règlement",
    url: "https://eur-lex.europa.eu/legal-content/FR/TXT/?uri=CELEX:32025R0327",
    alias: [
      `règlement ${QUALIFICATIF}(?:n[o°] ?)?2025/327`,
      "règlement relatif à l'espace européen des données de santé",
      "espace européen des données de santé",
      "EHDS",
    ],
    sigle: ["EHDS"],
  },
  {
    libelle: "2026/771",
    identifiant: "32026R0771",
    nature: "règlement",
    url: "https://eur-lex.europa.eu/legal-content/FR/TXT/?uri=CELEX:32026R0771",
    alias: [
      `règlement d'exécution ${PARENTHESE} (?:n[o°] ?)?2026/771`,
      `règlement d'exécution (?:n[o°] ?)?2026/771`,
    ],
  },
  {
    libelle: "2026/2083",
    identifiant: "32026R2083",
    nature: "règlement",
    url: "https://eur-lex.europa.eu/legal-content/FR/TXT/?uri=CELEX:32026R2083",
    alias: [
      `règlement d'exécution ${PARENTHESE} (?:n[o°] ?)?2026/2083`,
      `règlement d'exécution (?:n[o°] ?)?2026/2083`,
    ],
  },
  {
    libelle: "2026/2098",
    identifiant: "32026R2098",
    nature: "règlement",
    url: "https://eur-lex.europa.eu/legal-content/FR/TXT/?uri=CELEX:32026R2098",
    alias: [
      `règlement d'exécution ${PARENTHESE} (?:n[o°] ?)?2026/2098`,
      `règlement d'exécution (?:n[o°] ?)?2026/2098`,
    ],
  },
  {
    libelle: "2026/2099",
    identifiant: "32026R2099",
    nature: "règlement",
    url: "https://eur-lex.europa.eu/legal-content/FR/TXT/?uri=CELEX:32026R2099",
    alias: [
      `règlement d'exécution ${PARENTHESE} (?:n[o°] ?)?2026/2099`,
      `règlement d'exécution (?:n[o°] ?)?2026/2099`,
    ],
  },
  {
    libelle: "CRA",
    identifiant: "32024R2847",
    nature: "règlement",
    url: "https://eur-lex.europa.eu/legal-content/FR/TXT/?uri=CELEX:32024R2847",
    alias: [
      `règlement ${QUALIFICATIF}(?:n[o°] ?)?2024/2847`,
      "règlement sur la cyberrésilience",
      "Cyber Resilience Act",
      "\\bCRA\\b",
    ],
    sigle: ["\\bCRA\\b"],
  },
  {
    libelle: "règlement machines",
    identifiant: "32023R1230",
    nature: "règlement",
    url: "https://eur-lex.europa.eu/legal-content/FR/TXT/?uri=CELEX:32023R1230",
    alias: [
      `règlement ${QUALIFICATIF}(?:n[o°] ?)?2023/1230`,
      "règlement machines(?!-)",
    ],
  },
  {
    libelle: "règlement surveillance du marché",
    identifiant: "32019R1020",
    nature: "règlement",
    url: "https://eur-lex.europa.eu/legal-content/FR/TXT/?uri=CELEX:32019R1020",
    alias: [
      `règlement ${QUALIFICATIF}(?:n[o°] ?)?2019/1020`,
      "règlement sur la surveillance du marché(?!-)",
      "règlement surveillance du marché(?!-)",
    ],
  },
  {
    libelle: "directive responsabilité du fait des produits",
    identifiant: "32024L2853",
    nature: "directive",
    url: "https://eur-lex.europa.eu/legal-content/FR/TXT/?uri=CELEX:32024L2853",
    alias: [
      `directive ${QUALIFICATIF}(?:n[o°] ?)?2024/2853`,
      "directive sur la responsabilité du fait des produits",
      "directive responsabilité du fait des produits",
    ],
  },
  {
    libelle: "directive bases de données",
    identifiant: "31996L0009",
    nature: "directive",
    url: "https://eur-lex.europa.eu/legal-content/FR/TXT/?uri=CELEX:31996L0009",
    alias: [
      `directive ${QUALIFICATIF}(?:n[o°] ?)?96/9(?:/(?:${INSTITUTION}))?\\b`,
      "directive sur la protection juridique des bases de données",
      "directive bases de données",
    ],
  },
  {
    libelle: "directive secret des affaires",
    identifiant: "32016L0943",
    nature: "directive",
    url: "https://eur-lex.europa.eu/legal-content/FR/TXT/?uri=CELEX:32016L0943",
    alias: [
      `directive ${QUALIFICATIF}(?:n[o°] ?)?2016/943`,
      "directive sur la protection des secrets d'affaires",
      "directive secret des affaires",
    ],
  },
  {
    libelle: "directive droit d'auteur",
    identifiant: "32019L0790",
    nature: "directive",
    url: "https://eur-lex.europa.eu/legal-content/FR/TXT/?uri=CELEX:32019L0790",
    alias: [
      `directive ${QUALIFICATIF}(?:n[o°] ?)?2019/790`,
      "directive droit d'auteur",
    ],
  },
  {
    libelle: "DSA",
    identifiant: "32022R2065",
    nature: "règlement",
    url: "https://eur-lex.europa.eu/legal-content/FR/TXT/?uri=CELEX:32022R2065",
    alias: [
      `règlement ${QUALIFICATIF}(?:n[o°] ?)?2022/2065`,
      "règlement sur les services numériques",
      "Digital Services Act",
      "\\bDSA\\b",
    ],
    sigle: ["\\bDSA\\b"],
  },
  {
    libelle: "directive travail via plateforme",
    identifiant: "32024L2831",
    nature: "directive",
    url: "https://eur-lex.europa.eu/legal-content/FR/TXT/?uri=CELEX:32024L2831",
    alias: [
      `directive ${QUALIFICATIF}(?:n[o°] ?)?2024/2831`,
      "directive sur le travail via une plateforme",
      "directive travail via plateforme",
    ],
  },
  {
    libelle: "directive crédit à la consommation",
    identifiant: "32023L2225",
    nature: "directive",
    url: "https://eur-lex.europa.eu/legal-content/FR/TXT/?uri=CELEX:32023L2225",
    alias: [
      `directive ${QUALIFICATIF}(?:n[o°] ?)?2023/2225`,
      "directive crédit à la consommation",
    ],
  },
  {
    libelle: "loi 78-17",
    identifiant: "LEGITEXT000006068624",
    nature: "loi",
    url: "https://www.legifrance.gouv.fr/loda/id/LEGITEXT000006068624",
    alias: [
      "loi (?:n[o°] ?)?78-17",
      "loi informatique et libertés",
      "loi (?:n[o°] ?78-17 )?(?:du )?6 janvier 1978",
    ],
  },
  {
    libelle: "CPCE",
    identifiant: "LEGITEXT000006070987",
    nature: "code",
    url: "https://www.legifrance.gouv.fr/codes/texte_lc/LEGITEXT000006070987",
    alias: [
      "code des postes et des communications électroniques",
      "code des postes et télécommunications",
      "CPCE",
    ],
    sigle: ["CPCE"],
  },
  {
    libelle: "code pénal",
    identifiant: "LEGITEXT000006070719",
    nature: "code",
    url: "https://www.legifrance.gouv.fr/codes/texte_lc/LEGITEXT000006070719",
    alias: ["code pénal"],
  },
  {
    libelle: "code de procédure pénale",
    identifiant: "LEGITEXT000006071154",
    nature: "code",
    url: "https://www.legifrance.gouv.fr/codes/texte_lc/LEGITEXT000006071154",
    alias: ["code de procédure pénale", "CPP"],
    sigle: ["CPP"],
  },
  {
    libelle: "code du travail",
    identifiant: "LEGITEXT000006072050",
    nature: "code",
    url: "https://www.legifrance.gouv.fr/codes/texte_lc/LEGITEXT000006072050",
    alias: ["code du travail"],
  },
  {
    libelle: "code de la santé publique",
    identifiant: "LEGITEXT000006072665",
    nature: "code",
    url: "https://www.legifrance.gouv.fr/codes/texte_lc/LEGITEXT000006072665",
    alias: ["code de la santé publique"],
  },
  {
    libelle: "code de la sécurité intérieure",
    identifiant: "LEGITEXT000025503132",
    nature: "code",
    url: "https://www.legifrance.gouv.fr/codes/texte_lc/LEGITEXT000025503132",
    alias: ["code de la sécurité intérieure"],
  },
  {
    libelle: "code monétaire et financier",
    identifiant: "LEGITEXT000006072026",
    nature: "code",
    url: "https://www.legifrance.gouv.fr/codes/texte_lc/LEGITEXT000006072026",
    alias: ["code monétaire et financier"],
  },
  {
    libelle: "code des relations entre le public et l'administration",
    identifiant: "LEGITEXT000031366350",
    nature: "code",
    url: "https://www.legifrance.gouv.fr/codes/texte_lc/LEGITEXT000031366350",
    alias: ["code des relations entre le public et l'administration", "CRPA"],
    sigle: ["CRPA"],
  },
  {
    libelle: "code du patrimoine",
    identifiant: "LEGITEXT000006074236",
    nature: "code",
    url: "https://www.legifrance.gouv.fr/codes/texte_lc/LEGITEXT000006074236",
    alias: ["code du patrimoine"],
  },
  {
    libelle: "code de commerce",
    identifiant: "LEGITEXT000005634379",
    nature: "code",
    url: "https://www.legifrance.gouv.fr/codes/texte_lc/LEGITEXT000005634379",
    alias: ["code de commerce"],
  },
  {
    libelle: "code de la propriété intellectuelle",
    identifiant: "LEGITEXT000006069414",
    nature: "code",
    url: "https://www.legifrance.gouv.fr/codes/texte_lc/LEGITEXT000006069414",
    alias: ["code de la propriété intellectuelle", "CPI"],
    sigle: ["CPI"],
  },
  {
    libelle: "loi 51-711",
    identifiant: "LEGITEXT000006068104",
    nature: "loi",
    url: "https://www.legifrance.gouv.fr/loda/id/LEGITEXT000006068104",
    alias: ["loi (?:n[o°] ?)?51-711", "loi du 7 juin 1951"],
  },
  {
    libelle: "loi 68-678",
    identifiant: "LEGITEXT000006068321",
    nature: "loi",
    url: "https://www.legifrance.gouv.fr/loda/id/LEGITEXT000006068321",
    alias: ["loi (?:n[o°] ?)?68-678"],
  },
  {
    libelle: "loi SREN",
    identifiant: "LEGITEXT000049565770",
    nature: "loi",
    url: "https://www.legifrance.gouv.fr/loda/id/LEGITEXT000049565770",
    alias: ["loi (?:n[o°] ?)?2024-449", "loi SREN"],
    sigle: ["SREN"],
  },
  {
    libelle: "code civil",
    identifiant: "LEGITEXT000006070721",
    nature: "code",
    url: "https://www.legifrance.gouv.fr/codes/texte_lc/LEGITEXT000006070721",
    alias: ["code civil"],
  },
  {
    libelle: "code de la sécurité sociale",
    identifiant: "LEGITEXT000006073189",
    nature: "code",
    url: "https://www.legifrance.gouv.fr/codes/texte_lc/LEGITEXT000006073189",
    alias: ["code de la sécurité sociale"],
    sigle: ["CSS"],
  },
  {
    libelle: "code des assurances",
    identifiant: "LEGITEXT000006073984",
    nature: "code",
    url: "https://www.legifrance.gouv.fr/codes/texte_lc/LEGITEXT000006073984",
    alias: ["code des assurances"],
  },
  {
    libelle: "code général des collectivités territoriales",
    identifiant: "LEGITEXT000006070633",
    nature: "code",
    url: "https://www.legifrance.gouv.fr/codes/texte_lc/LEGITEXT000006070633",
    alias: ["code général des collectivités territoriales"],
    sigle: ["CGCT"],
  },
];

const PAR_LIBELLE = new Map(INSTRUMENTS.map((instrument) => [instrument.libelle, instrument]));

/**
 * Les corpus du serveur, dans l'ordre de la phrase de refus. Aucune date de
 * fraîcheur : le refus d'un document absent ne porte que le périmètre. Les
 * libellés et l'ordre viennent du registre.
 */
export { PERIMETRE };

/** Forme comparable d'un identifiant : majuscules, sans espace. */
export function normaliserIdentifiant(identifiant: string): string {
  return identifiant.replace(/\s+/g, "").toUpperCase();
}

const PAR_IDENTIFIANT = new Map(
  INSTRUMENTS.map((instrument) => [normaliserIdentifiant(instrument.identifiant), instrument]),
);

/**
 * Instrument dont l'identifiant est connu, casse et espaces neutralisés ; `null`
 * sinon. Un identifiant inconnu n'est jamais déclaré absent.
 */
export function instrumentParIdentifiant(
  identifiant: string,
): { libelle: string; identifiant: string } | null {
  const instrument = PAR_IDENTIFIANT.get(normaliserIdentifiant(identifiant));
  return instrument === undefined
    ? null
    : { libelle: instrument.libelle, identifiant: instrument.identifiant };
}

/**
 * Déclaration d'un instrument au catalogue : son libellé et son lien officiel.
 * `null` quand l'identifiant est inconnu, casse et espaces neutralisés. Le
 * périmètre ne passe pas par ici : `documentsExclus()` en est la seule lecture.
 */
export function documentDeclare(identifiant: string): { libelle: string; url: string | null } | null {
  const instrument = PAR_IDENTIFIANT.get(normaliserIdentifiant(identifiant));
  return instrument === undefined ? null : { libelle: instrument.libelle, url: instrument.url };
}

/**
 * Identifiants normalisés des instruments déclarés `exclu` au catalogue. Vide
 * tant que le catalogue n'exclut rien : le classement ne devine aucune exclusion.
 */
export function documentsExclus(): ReadonlySet<string> {
  return new Set(
    INSTRUMENTS.filter((instrument) => instrument.perimetre === "exclu").map((instrument) =>
      normaliserIdentifiant(instrument.identifiant),
    ),
  );
}

/**
 * Identifiants qu'un manifeste déclare : `document`, `text_id`,
 * `textes[].text_id` pour un corpus de plusieurs textes, `decisions[].celex`
 * pour les décisions d'adéquation et `documents[].document` pour un corpus de
 * plusieurs actes (clauses types).
 */
export function identifiantsDuManifeste(manifeste: Record<string, unknown>): string[] {
  const identifiants: string[] = [];
  for (const champ of ["document", "text_id"]) {
    const valeur = manifeste[champ];
    if (typeof valeur === "string" && valeur.trim() !== "") identifiants.push(valeur);
  }
  if (Array.isArray(manifeste.documents)) {
    for (const document of manifeste.documents) {
      const valeur = (document as { document?: unknown } | null)?.document;
      if (typeof valeur === "string" && valeur.trim() !== "") identifiants.push(valeur);
    }
  }
  if (Array.isArray(manifeste.textes)) {
    for (const texte of manifeste.textes) {
      const valeur = (texte as { text_id?: unknown } | null)?.text_id;
      if (typeof valeur === "string" && valeur.trim() !== "") identifiants.push(valeur);
    }
  }
  if (Array.isArray(manifeste.decisions)) {
    for (const decision of manifeste.decisions) {
      const valeur = (decision as { celex?: unknown } | null)?.celex;
      if (typeof valeur === "string" && valeur.trim() !== "") identifiants.push(valeur);
    }
  }
  return identifiants;
}

/** Manifestes lisibles sous `data/corpus/` ; un manifeste illisible est ignoré. */
function manifestesLisibles(rootDir: string): Record<string, unknown>[] {
  const racine = join(rootDir, "data", "corpus");
  if (!existsSync(racine)) return [];
  const manifestes: Record<string, unknown>[] = [];
  for (const entree of readdirSync(racine, { withFileTypes: true })) {
    if (!entree.isDirectory()) continue;
    const chemin = join(racine, entree.name, "manifest.json");
    if (!existsSync(chemin)) continue;
    try {
      const valeur: unknown = JSON.parse(readFileSync(chemin, "utf8"));
      if (typeof valeur === "object" && valeur !== null && !Array.isArray(valeur)) {
        manifestes.push(valeur as Record<string, unknown>);
      }
    } catch {
      // Un manifeste illisible ne déclare aucun document.
    }
  }
  return manifestes;
}

/**
 * Identifiants des documents présents au corpus, lus dans les manifestes
 * `data/corpus/<corpus>/manifest.json` (`document`, `text_id`, `textes[].text_id`).
 * Un texte couvert en partie y figure : `articlesCouverts()` dit lesquels de ses
 * articles. Un manifeste illisible ne masque pas les autres corpus ; une racine
 * sans manifeste rend l'ensemble vide.
 */
export function documentsPresents(rootDir: string): ReadonlySet<string> {
  const presents = new Set<string>();
  for (const manifeste of manifestesLisibles(rootDir)) {
    for (const identifiant of identifiantsDuManifeste(manifeste)) {
      presents.add(normaliserIdentifiant(identifiant));
    }
  }
  return presents;
}

/** Articles couverts des textes présents en partie, par identifiant normalisé. */
export type ArticlesCouverts = ReadonlyMap<string, readonly string[]>;

/**
 * Textes que le corpus ne porte qu'en partie (`textes[].articles_couverts`) et
 * leurs numéros couverts. Un texte entier n'y figure pas. Les blocs d'un même
 * `text_id` fusionnent : le Code pénal et le CPCE en ont plusieurs, et le dernier
 * bloc ne doit pas effacer les articles couverts par les précédents.
 */
export function articlesCouverts(rootDir: string): ArticlesCouverts {
  const couverts = new Map<string, string[]>();
  const entiers = new Set<string>();
  for (const manifeste of manifestesLisibles(rootDir)) {
    if (!Array.isArray(manifeste.textes)) continue;
    for (const texte of manifeste.textes as { text_id?: unknown; articles_couverts?: unknown }[]) {
      if (typeof texte?.text_id !== "string") continue;
      const document = normaliserIdentifiant(texte.text_id);
      if (texte.articles_couverts === null) {
        entiers.add(document);
        continue;
      }
      if (!Array.isArray(texte.articles_couverts)) continue;
      const existants = couverts.get(document) ?? [];
      for (const numero of texte.articles_couverts) {
        if (typeof numero === "string" && !existants.includes(numero)) existants.push(numero);
      }
      couverts.set(document, existants);
    }
  }
  // Un bloc qui porte le texte entier couvre tout, quels que soient ses autres blocs.
  for (const document of entiers) couverts.delete(document);
  return couverts;
}

/**
 * Vrai quand la citation vise un document du corpus : document présent et, s'il
 * n'est couvert qu'en partie, au moins un article cité (ou une plage) couvert.
 * Une citation sans article d'un texte partiel reste hors corpus.
 */
export function citationAuCorpus(
  presents: ReadonlySet<string>,
  citation: Pick<Citation, "document" | "articles">,
  couverts: ArticlesCouverts = new Map(),
): boolean {
  const document = normaliserIdentifiant(citation.document);
  if (!presents.has(document)) return false;
  const numeros = couverts.get(document);
  if (numeros === undefined) return true;
  const formes = numeros.map(formeArticle).filter((forme): forme is Article => forme !== null);
  return citation.articles.some((article) => formes.some((forme) => citeArticle(article, forme)));
}

/** Marque des citations déjà extraites avec une présence calculée une seule fois. */
export function marquerPresence(
  presents: ReadonlySet<string>,
  citations: readonly Citation[],
  couverts: ArticlesCouverts = new Map(),
): CitationRendue[] {
  return citations.map((citation) => ({
    ...citation,
    hors_corpus: !citationAuCorpus(presents, citation, couverts),
  }));
}

/** Marque des citations d'après les manifestes du corpus, relus à chaque appel. */
export function avecPresence(rootDir: string, citations: readonly Citation[]): CitationRendue[] {
  return marquerPresence(documentsPresents(rootDir), citations, articlesCouverts(rootDir));
}

/**
 * Phrase unique de refus d'un document connu mais absent du corpus ; `null`
 * quand l'identifiant est inconnu ou quand le document est présent. Les trois
 * outils partagent cette phrase : une seconde formulation ouvrirait deux vérités.
 */
export function absenceDuDocument(rootDir: string, document: string): string | null {
  const identifiant = normaliserIdentifiant(document);
  const instrument = PAR_IDENTIFIANT.get(identifiant);
  if (instrument === undefined) return null;
  if (documentsPresents(rootDir).has(identifiant)) return null;
  return (
    `${instrument.libelle} (${instrument.identifiant}) est absent de mon corpus ` +
    `(périmètre : ${PERIMETRE}).`
  );
}

/** Les corpus dont les documents sont des décisions, seuls porteurs de citations. */
export { CORPUS_DECISIONS };

/** Vrai si le corpus porte des décisions citant des textes. */
export function estCorpusDecision(corpus: string): boolean {
  return (CORPUS_DECISIONS as readonly string[]).includes(corpus);
}

/** Lien officiel d'un instrument, `null` quand le libellé est inconnu. */
export function urlOfficielle(libelle: string): string | null {
  return PAR_LIBELLE.get(libelle)?.url ?? null;
}

/** Regex groupée d'un instrument, pour balayer tout le texte. */
function balayage(instrument: Instrument): RegExp {
  return new RegExp(`(?:${instrument.alias.join("|")})`, "gi");
}

/** Regex ancrée : l'alias doit commencer à la position testée. */
function ancrage(alias: readonly string[]): RegExp {
  return new RegExp(`^(?:${alias.join("|")})`, "i");
}

/** Un alias ancré par instrument, évalué après le connecteur ou sans lui. */
const ANCRAGES = new Map(INSTRUMENTS.map((instrument) => [instrument.libelle, ancrage(instrument.alias)]));
const ANCRAGES_SIGLES = new Map(
  INSTRUMENTS.filter((instrument) => (instrument.sigle ?? []).length > 0).map((instrument) => [
    instrument.libelle,
    ancrage(instrument.sigle ?? []),
  ]),
);

const BALAYAGES = INSTRUMENTS.map((instrument) => ({ instrument, motif: balayage(instrument) }));

/**
 * Numéro d'article : `6`, `1er`, `L. 34-5`, `226-16`, `6.1`, `R. 431-5`,
 * et leurs subdivisions anglaises `5(3)`, `6(1)(a)`.
 * Un groupe suivi de `°` est un point d'énumération, pas un sous-numéro :
 * « l'article 4-2° de la loi » cite l'article 4, point 2°.
 */
const NUMERO =
  "(?:unique|(?:[LRD]\\*?\\.? ?)?\\d{1,4}(?:er)?(?:[.-]\\d{1,4}(?!°))*(?:\\(\\d{1,4}\\)|\\([a-z]\\))*)";

/** Le même jeton, pour relire une liste déjà reconnue et en extraire les numéros. */
const JETON_ARTICLE = new RegExp(
  "(?:unique|(?:[LRD]\\*?\\.? ?)?\\d+(?:er)?(?:[.-]\\d+)*(?:\\(\\d{1,4}\\)|\\([a-z]\\))*)",
  "gi",
);

/** Liste ou plage d'articles, « et suivants » compris. */
const LISTE = `${NUMERO}(?: ?(?:,|et|ou|à|–|to) ?${NUMERO}| +- +${NUMERO})*(?: et suivants?)?`;

/** `article 6`, `articles 8 et 20`, `art. L. 34-5`, `Article 6` : la liste seule. */
const ARTICLE = new RegExp(`\\b(?:articles?|art\\.?) (${LISTE})`, "gi");

/** La liste ancrée, pour l'en-tête « Directive 95/46/CE — Articles 2, 4 ». */
const LISTE_ANCRÉE = new RegExp(`^(?:${LISTE})`, "i");

/** Connecteur qui fait suivre l'article de son instrument. */
const CONNECTEUR = /^(?:du |de la |de l['’]|des |of(?: the)? )/i;

/**
 * Anaphore : « du même règlement », « de la même directive ». Le qualificatif
 * est capturé pour être refusé : aucune « loi organique » ni « loi du pays »
 * n'appartient au périmètre.
 */
const ANAPHORE = /^même (règlement|directive|loi|code)s?(?: (organique|du pays))?/i;

/** En-tête : l'instrument précède sa liste. */
const ENTETE =
  /^ ?(?:[—–,:] ?)?(?:et )?(?:notamment )?(?:(?:ses|son|en ses|dans ses|aux) )?(?:articles?|art\.?) /i;

/**
 * En-tête long : « la loi n° 78-17 du 6 janvier 1978 relative à …, notamment
 * son article 31 ». Le titre officiel sépare l'instrument de sa liste ; la
 * fenêtre s'arrête à la ponctuation forte et ne franchit aucun autre acte.
 */
const ENTETE_LONG =
  /^([^.;:!?]{0,120}?)(?:,? ?(?:et )?notamment (?:ses|son) articles? )/i;

/** Un acte qui enchâsse la mention : le titre du décret porte la loi qu'il applique. */
const ACTE_ENCHASSANT = /\b(?:décret|arrêté|ordonnance)\b/i;

/** Formule de renvoi qui fait de la mention le titre d'un autre acte. */
const RENVOI = /(?:application|modification|modifiant|modifiée? par|en application|conformément) (?:de )?(?:la |le |l')?$/i;

/** Un acte européen nommé : il compte pour une anaphore, il ne cite pas. */
const ACTE_GENERIQUE =
  /(règlement|directive) (?:\\((?:UE|CE|CEE|Euratom)\\) )?(?:n[o°] ?)?(\d{1,4}\/\d{1,4}(?:\/[A-Z]{2,4})?)/gi;

/**
 * Une loi nommée, du périmètre ou non : par son numéro, par sa date
 * grégorienne ou par sa date républicaine, qualificatif compris
 * (« loi organique n° 2004-192 », « loi du pays n° 2018-1 », « loi du
 * 6 fructidor an II »). Toutes comptent pour une anaphore.
 */
const MOIS =
  "janvier|février|mars|avril|mai|juin|juillet|août|septembre|octobre|novembre|décembre";
const MOIS_REPUBLICAIN =
  "vendémiaire|brumaire|frimaire|nivôse|pluviôse|ventôse|germinal|floréal|prairial|messidor|thermidor|fructidor";
const LOI_NOMMEE = new RegExp(
  `lois? (?:organique |du pays )?(?:` +
    `(?:n[o°] ?)?(\\d{1,4}-\\d{1,4})` +
    `|(?:du |de la )?(\\d{1,2}(?:er)? (?:${MOIS}) \\d{4})` +
    `|(?:du )?(\\d{1,2}(?:er)? (?:${MOIS_REPUBLICAIN}) an [IVX]+)` +
    `)`,
  "gi",
);

/** Un code nommé, dans la limite de ce qu'un nom de code porte. */
const CODE_NOMME =
  /code (?:de la|de l['’]|des|du|pénal)(?: (?!et |ou |le |la |les |du |au |aux )[a-zéèêàâçùûôîïœ'’-]+){0,4}/gi;

/** Un acte nommé : sa présence dans un titre signale un autre texte que le périmètre. */
const AUTRE_ACTE =
  /\b(?:règlement|directive|loi|décret|arrêté|ordonnance|code|charte|convention|traité|constitution|RGPD|GDPR|CPCE|LIL|e-?privacy)\b/i;

/** Longueur maximale d'un nom d'instrument, en-tête et connecteur compris. */
const FENETRE = 120;

/** Fenêtre d'un en-tête : l'instrument, son titre officiel et sa liste d'articles. */
const FENETRE_ENTETE = 220;

/** Ramène le texte à une forme comparable : espaces simples, apostrophes droites. */
function normaliser(texte: string): string {
  return texte.replace(/[\u00a0\u00ad]/g, " ").replace(/[’‘]/g, "'").replace(/[ \t]+/g, " ");
}

/** Position du premier caractère non blanc, sans franchir une fin de fragment. */
function sansBlancs(texte: string, debut: number, limite: number): number {
  let position = debut;
  while (position < limite && texte[position] === " ") position += 1;
  return position;
}

/** Instrument reconnu à cette position, ou `null`. */
function instrumentEn(
  texte: string,
  position: number,
  sigleSeulement: boolean,
): { instrument: Instrument; fin: number } | null {
  const fenetre = texte.slice(position, position + FENETRE);
  const table = sigleSeulement ? ANCRAGES_SIGLES : ANCRAGES;
  for (const instrument of INSTRUMENTS) {
    const motif = table.get(instrument.libelle);
    if (motif === undefined) continue;
    const trouve = motif.exec(fenetre);
    if (trouve === null) continue;
    return { instrument, fin: position + trouve[0].length };
  }
  return null;
}

/** Normalise un numéro d'article : `L.34-5` devient `L. 34-5`. */
function normaliserArticle(valeur: string): string {
  return valeur.replace(/ +/g, " ").replace(/^([LRD])\. ?/i, "$1. ").trim();
}

/** Découpe une liste ou une plage d'articles, « et suivants » compris. */
function numerosArticles(liste: string): string[] {
  const suffixe = / et suivants?$/i.exec(liste);
  const coeur = suffixe === null ? liste : liste.slice(0, suffixe.index);
  const trouves = [...coeur.matchAll(JETON_ARTICLE)].map((trouve) => ({
    texte: normaliserArticle(trouve[0]),
    debut: trouve.index ?? 0,
    fin: (trouve.index ?? 0) + trouve[0].length,
  }));

  // « 12 à 22 » devient une plage, y compris au milieu d'une liste.
  const articles: string[] = [];
  for (let rang = 0; rang < trouves.length; rang += 1) {
    const courant = trouves[rang];
    const suivant = trouves[rang + 1];
    if (courant === undefined) continue;
    if (
      suivant !== undefined &&
      /^ ?(?:à|–|-|to) ?$/.test(coeur.slice(courant.fin, suivant.debut))
    ) {
      articles.push(`${courant.texte}–${suivant.texte}`);
      rang += 1;
      continue;
    }
    articles.push(courant.texte);
  }
  return articles;
}

/**
 * Un numéro d'article du code pénal entre-t-il dans le périmètre du corpus
 * `textes_fr` : 226-1, 226-8-1, 226-13, 226-16 à 226-24 et 323-1 à 323-8,
 * suffixes bis (`323-4-1`) compris. Tout autre article du code reste dehors.
 */
function numeroPenalRetenu(article: string): boolean {
  const trouve = /^(\d+)(?:-(\d+))?(?:-(.+))?$/.exec(article);
  if (trouve === null) return false;
  const majeur = Number(trouve[1]);
  const mineur = Number(trouve[2] ?? 0);
  const suffixe = trouve[3];
  if (majeur === 226) {
    if (mineur === 1) return suffixe === undefined;
    if (mineur === 8) return suffixe === "1";
    if (mineur === 13) return suffixe === undefined;
    // 226-16 à 226-24, suffixes numériques compris (`226-16-1`, `226-22-2`).
    return mineur >= 16 && mineur <= 24 && (suffixe === undefined || /^\d+$/.test(suffixe));
  }
  if (majeur === 323) return mineur >= 1 && mineur <= 8;
  return false;
}

/**
 * Article ou plage du code pénal retenu : une plage n'est gardée que si ses
 * deux bornes sont couvertes, une couverture partielle n'étant pas affirmée.
 */
function articlePenalRetenu(article: string): boolean {
  return article.split("–").every((borne) => numeroPenalRetenu(borne.trim()));
}

/** Articles rendus pour un instrument : le code pénal garde son filtre. */
function articlesRetenus(instrument: Instrument, articles: readonly string[]): string[] {
  if (instrument.libelle !== "code pénal") return [...articles];
  return articles.filter(articlePenalRetenu);
}

/**
 * Un article simple déjà couvert par une plage du même instrument n'est pas
 * répété : « articles 12 à 22 … article 12 » rend `12–22`, pas `12–22, 12`.
 */
function sansDoublonsDePlage(articles: readonly string[]): string[] {
  const plages = articles.map((article) => {
    const trouve = /^(\d{1,4})(?:er)?–(\d{1,4})(?:er)?$/.exec(article);
    return trouve === null ? null : { debut: Number(trouve[1]), fin: Number(trouve[2]) };
  });
  return articles.filter((article, rang) => {
    const simple = /^(\d{1,4})(?:er)?$/.exec(article);
    if (simple === null) return true;
    const valeur = Number(simple[1]);
    return !plages.some(
      (plage, autre) =>
        plage !== null && autre !== rang && valeur >= plage.debut && valeur <= plage.fin,
    );
  });
}

/** Une attribution trouvée dans le texte, avant composition par instrument. */
type Trouvaille = { position: number; instrument: Instrument; articles: string[] };

/**
 * Vrai si la mention est le titre d'un autre acte : « le décret … pris pour
 * l'application de la loi du 6 janvier 1978 » ne cite pas l'article que ce
 * décret applique.
 */
function mentionEnchâssée(texte: string, debut: number): boolean {
  const avant = texte.slice(Math.max(0, debut - 120), debut);
  const coupe = Math.max(
    avant.lastIndexOf("."),
    avant.lastIndexOf(";"),
    avant.lastIndexOf(":"),
    avant.lastIndexOf("?"),
    avant.lastIndexOf("!"),
    avant.lastIndexOf("\n"),
  );
  const proposition = coupe === -1 ? avant : avant.slice(coupe + 1);
  return ACTE_ENCHASSANT.test(proposition) || RENVOI.test(proposition);
}

/** Ajoute les articles qui suivent une liste, à la position de cette liste. */
function pousserArticles(
  trouvailles: Trouvaille[],
  instrument: Instrument,
  reste: string,
  position: number,
): void {
  const liste = LISTE_ANCRÉE.exec(reste);
  if (liste === null) return;
  const articles = numerosArticles(liste[0]);
  if (articles.length > 0) trouvailles.push({ position, instrument, articles });
}

/** Identifiant d'un acte générique, ramené au libellé du catalogue s'il en est. */
function identifiantActe(nature: Nature, brut: string): string {
  for (const instrument of INSTRUMENTS) {
    if (instrument.nature !== nature) continue;
    const motif = ANCRAGES.get(instrument.libelle);
    if (motif !== undefined && motif.test(brut)) return instrument.libelle;
  }
  return brut.toLowerCase().replace(/ +/g, " ");
}

/** Libellé d'un code nommé : le catalogue s'il le connaît, le texte sinon. */
function identifiantCode(brut: string): string {
  for (const instrument of INSTRUMENTS) {
    if (instrument.nature !== "code") continue;
    const motif = ANCRAGES.get(instrument.libelle);
    if (motif !== undefined && motif.test(brut)) return instrument.libelle;
  }
  return brut.toLowerCase().replace(/ +/g, " ");
}

/**
 * Instruments nommés par le texte, par nature. Une anaphore ne se résout que
 * si une seule identité y figure : deux règlements nommés la laissent béante.
 */
function naturesNommees(texte: string): Map<Nature, Set<string>> {
  const parNature = new Map<Nature, Set<string>>([
    ["règlement", new Set<string>()],
    ["directive", new Set<string>()],
    ["loi", new Set<string>()],
    ["code", new Set<string>()],
  ]);
  const ajouter = (nature: Nature, identifiant: string): void => {
    parNature.get(nature)?.add(identifiant);
  };

  for (const { instrument, motif } of BALAYAGES) {
    for (const _trouve of texte.matchAll(motif)) ajouter(instrument.nature, instrument.libelle);
  }
  for (const trouve of texte.matchAll(ACTE_GENERIQUE)) {
    const nature = (trouve[1] ?? "").toLowerCase() as Nature;
    ajouter(nature, identifiantActe(nature, trouve[0]));
  }
  for (const trouve of texte.matchAll(LOI_NOMMEE)) {
    ajouter("loi", identifiantActe("loi", trouve[0]));
  }
  for (const trouve of texte.matchAll(CODE_NOMME)) ajouter("code", identifiantCode(trouve[0]));

  return parNature;
}

/**
 * Instrument que désigne une anaphore. La résolution est au document, jamais à
 * la proposition : « de la même loi » ne se résout que si une seule loi est
 * nommée dans tout le document. Une fenêtre de proximité a été essayée puis
 * écartée : elle attribue « l'article 12 de la même directive » à la directive
 * 95/46 citée dans une phrase voisine, alors que l'antécédent est la directive
 * 2002/58. Manquer une citation reste préférable à l'inventer.
 */
function resoudreAnaphore(nature: Nature, nommes: Map<Nature, Set<string>>): Instrument | null {
  const identifiants = nommes.get(nature) ?? new Set<string>();
  if (identifiants.size !== 1) return null;
  const [identifiant] = identifiants;
  const instrument = PAR_LIBELLE.get(identifiant ?? "");
  return instrument === undefined || instrument.nature !== nature ? null : instrument;
}

/** Le séparateur d'une liste distribuée : « articles 9 du RGPD et 6 de la loi ». */
const SEPARATEUR_DISTRIBUE = /^(?:,|et) /;

/** Nombre de segments qu'une même liste distribuée peut porter. */
const SEGMENTS_DISTRIBUES = 4;

/**
 * Attribue une liste d'articles à l'instrument qui la suit : connecteur puis
 * instrument, ou anaphore. Rend la fin de l'instrument reconnu, pour les listes
 * distribuées ; `null` quand rien n'est attribué, et rien n'est alors poussé.
 */
function attribuerDepuis(
  texte: string,
  apresListe: number,
  articles: readonly string[],
  nommes: Map<Nature, Set<string>>,
  trouvailles: Trouvaille[],
  position: number,
): number | null {
  const depart = sansBlancs(texte, apresListe, apresListe + 4);
  const connecteur = CONNECTEUR.exec(texte.slice(depart, depart + 12));
  if (connecteur === null) {
    // Sans connecteur, seul un sigle suffit : « Article 6 GDPR ».
    const sigle = instrumentEn(texte, depart, true);
    if (sigle === null) return null;
    trouvailles.push({ position, instrument: sigle.instrument, articles: [...articles] });
    return sigle.fin;
  }

  const apres = depart + connecteur[0].length;
  const anaphore = ANAPHORE.exec(texte.slice(apres, apres + 24));
  if (anaphore !== null) {
    // Une « loi organique » ou une « loi du pays » n'est aucun instrument du
    // périmètre : l'anaphore ne s'y résout pas.
    if (anaphore[2] !== undefined) return null;
    const nature = (anaphore[1] ?? "").toLowerCase() as Nature;
    const instrument = resoudreAnaphore(nature, nommes);
    if (instrument === null) return null;
    trouvailles.push({ position, instrument, articles: [...articles] });
    return apres + anaphore[0].length;
  }

  const cible = instrumentEn(texte, apres, false);
  if (cible === null) return null;
  trouvailles.push({ position, instrument: cible.instrument, articles: [...articles] });
  return cible.fin;
}

/** Articles attribués par « l'article 6 du règlement … », listes distribuées comprises. */
function articlesAvantInstrument(
  texte: string,
  nommes: Map<Nature, Set<string>>,
  trouvailles: Trouvaille[],
): void {
  for (const trouve of texte.matchAll(ARTICLE)) {
    const articles = numerosArticles(trouve[1] ?? "");
    if (articles.length === 0) continue;

    const position = trouve.index ?? 0;
    let curseur = attribuerDepuis(
      texte,
      position + trouve[0].length,
      articles,
      nommes,
      trouvailles,
      position,
    );
    if (curseur === null) continue;

    // « articles 9 du RGPD et 6 de la loi n° 78-17 » : chaque segment porte
    // son propre instrument, dans la même proposition.
    for (let segment = 0; segment < SEGMENTS_DISTRIBUES; segment += 1) {
      const debut = sansBlancs(texte, curseur, curseur + 4);
      const separateur = SEPARATEUR_DISTRIBUE.exec(texte.slice(debut, debut + 4));
      if (separateur === null) break;

      const debutListe = sansBlancs(texte, debut + separateur[0].length, debut + 8);
      const liste = LISTE_ANCRÉE.exec(texte.slice(debutListe, debutListe + 40));
      if (liste === null) break;
      const suivants = numerosArticles(liste[0]);
      if (suivants.length === 0) break;

      const fin = attribuerDepuis(
        texte,
        debutListe + liste[0].length,
        suivants,
        nommes,
        trouvailles,
        debutListe,
      );
      if (fin === null) break;
      curseur = fin;
    }
  }
}

/** Articles attribués par « Directive 95/46/CE — Articles 2, 4, 12 et 14 ». */
function instrumentAvantArticles(texte: string, trouvailles: Trouvaille[]): void {
  for (const { instrument, motif } of BALAYAGES) {
    for (const trouve of texte.matchAll(motif)) {
      const debut = trouve.index ?? 0;
      // La loi citée dans le titre d'un décret n'est pas celle que le visa applique.
      if (mentionEnchâssée(texte, debut)) continue;

      const fin = debut + trouve[0].length;
      const fenetre = texte.slice(fin, fin + FENETRE_ENTETE);
      const entete = ENTETE.exec(fenetre);
      if (entete !== null) {
        pousserArticles(trouvailles, instrument, fenetre.slice(entete[0].length), fin + entete[0].length);
        continue;
      }

      const long = ENTETE_LONG.exec(fenetre);
      if (long === null) continue;
      // Le titre qui sépare l'instrument de sa liste ne doit porter aucun autre acte.
      if (AUTRE_ACTE.test(long[1] ?? "")) continue;
      pousserArticles(trouvailles, instrument, fenetre.slice(long[0].length), fin + long[0].length);
    }
  }
}

/** Toutes les attributions du texte, dans l'ordre de rencontre. */
function attributions(texte: string): Trouvaille[] {
  const normalise = normaliser(texte);
  const nommes = naturesNommees(normalise);
  const trouvailles: Trouvaille[] = [];
  articlesAvantInstrument(normalise, nommes, trouvailles);
  instrumentAvantArticles(normalise, trouvailles);
  return trouvailles.sort((gauche, droite) => gauche.position - droite.position);
}

/** Compose les citations : instruments dans l'ordre du périmètre, articles rencontrés. */
function composer(trouvailles: readonly Trouvaille[]): Citation[] {
  const parInstrument = new Map<string, string[]>();

  for (const trouvaille of trouvailles) {
    const retenus = articlesRetenus(trouvaille.instrument, trouvaille.articles);
    if (retenus.length === 0) continue;
    const articles = parInstrument.get(trouvaille.instrument.libelle) ?? [];
    for (const article of retenus) {
      if (!articles.includes(article)) articles.push(article);
    }
    parInstrument.set(trouvaille.instrument.libelle, articles);
  }

  const citations: Citation[] = [];
  for (const instrument of INSTRUMENTS) {
    const articles = sansDoublonsDePlage(parInstrument.get(instrument.libelle) ?? []);
    if (articles.length === 0) continue;
    citations.push({
      instrument: instrument.libelle,
      document: instrument.identifiant,
      articles,
      reference: `${instrument.libelle} · art. ${articles.join(", ")}`,
      url: urlOfficielle(instrument.libelle),
    });
  }
  return citations;
}

/**
 * Extrait les instruments et articles que le texte nomme, chacun avec son lien
 * officiel. Un texte sans attribution reconnue rend `[]`.
 */
export function extraireCitations(texte: string): Citation[] {
  return composer(attributions(texte));
}

/** Passage qui porte l'attribution : la proposition, coupée court. */
function passageAutour(texte: string, position: number): string {
  const debut = Math.max(0, position - 100);
  const fin = Math.min(texte.length, position + 100);
  const extrait = texte.slice(debut, fin).replace(/ +/g, " ").trim();
  return `${debut > 0 ? "…" : ""}${extrait}${fin < texte.length ? "…" : ""}`;
}

/**
 * Les mêmes attributions, avec le passage qui les porte : c'est la vue que
 * relit la mesure, pour juger chaque citation sur son contexte.
 */
export function extraireAttributions(texte: string): Attribution[] {
  const normalise = normaliser(texte);
  const vues = new Set<string>();
  const attributionsUtiles: Attribution[] = [];
  for (const trouvaille of attributions(normalise)) {
    // La mesure relit ce qui est rendu : le filtre du code pénal s'applique ici aussi.
    const articles = articlesRetenus(trouvaille.instrument, trouvaille.articles);
    if (articles.length === 0) continue;
    const reference = `${trouvaille.instrument.libelle} · art. ${articles.join(", ")}`;
    const extrait = passageAutour(normalise, trouvaille.position);
    const cle = `${reference}\u0000${extrait}`;
    if (vues.has(cle)) continue;
    vues.add(cle);
    attributionsUtiles.push({ reference, extrait });
  }
  return attributionsUtiles;
}

/** Citations d'un document, lues dans ses unités. */
export function citationsDesUnites(unites: readonly Unite[]): Citation[] {
  if (unites.length === 0) return [];
  return extraireCitations(unites.map((unite) => unite.texte).join("\n"));
}

type CacheCorpus = {
  mtimeMs: number;
  taille: number;
  /** Carte partagée : elle est en lecture seule pour les appelants. */
  parDocument: ReadonlyMap<string, Citation[]>;
};

/** Cache par fichier de corpus : les seules citations, jamais le texte. */
const CACHE = new Map<string, CacheCorpus>();

/**
 * Citations de chaque document d'un corpus de décisions, indexées par
 * identifiant. Un corpus hors périmètre, ou un fichier absent, rend une carte
 * vide. Le cache suit le chemin du fichier et sa date de modification : deux
 * appels successifs ne relisent rien, une modification se voit à l'appel
 * suivant.
 */
export function citationsDuCorpus(rootDir: string, corpus: string): ReadonlyMap<string, Citation[]> {
  if (!estCorpusDecision(corpus)) return new Map();

  const chemin = join(rootDir, "data", "corpus", corpus, "unites.jsonl");
  let etat: ReturnType<typeof statSync>;
  try {
    etat = statSync(chemin);
  } catch {
    return new Map();
  }

  const cache = CACHE.get(chemin);
  if (cache !== undefined && cache.mtimeMs === etat.mtimeMs && cache.taille === etat.size) {
    return cache.parDocument;
  }

  const unites = new Map<string, Unite[]>();
  for (const ligne of readFileSync(chemin, "utf8").split("\n")) {
    if (ligne.trim() === "") continue;
    const unite = JSON.parse(ligne) as Unite;
    const liste = unites.get(unite.document) ?? [];
    liste.push(unite);
    unites.set(unite.document, liste);
  }

  const parDocument = new Map<string, Citation[]>();
  for (const [document, fragments] of unites) parDocument.set(document, citationsDesUnites(fragments));
  CACHE.set(chemin, { mtimeMs: etat.mtimeMs, taille: etat.size, parDocument });
  return parDocument;
}
