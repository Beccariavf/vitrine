/**
 * Logique pure du corpus `hal` : lecture des dépôts, rattachement aux matières,
 * dédoublonnage et fabrication des unités.
 *
 * Le texte reste mot pour mot celui du PDF pour un texte intégral ; une notice
 * ne recopie que les métadonnées de HAL (titre, auteurs, revue ou ouvrage,
 * date, résumé, lien), réutilisables sous CC0 1.0. Aucune réécriture, aucun
 * résumé produit par le serveur.
 */

import { matchesTerm } from "../../../veille/themes.ts";
import { paragraphesDepuisTexte } from "../cepd/pdf.ts";
import { decouperParagraphes } from "../cnil/parse.ts";
import { decoderEntites } from "../parse.ts";
import type { Unite } from "../parse.ts";
import type { DepotHal, ValeurHal } from "./client.ts";
import type { TermesMatiere } from "./termes.ts";

/** Préfixe du chemin d'une unité HAL, commun aux notices et aux textes intégraux. */
export const COLLECTION = "Doctrine HAL";

/** Longueur sous laquelle une queue de texte rejoint le fragment précédent. */
export const QUEUE_MIN = 80;

/** Licence ouverte admise pour un texte intégral : CC BY, BY-SA ou BY-ND, 4.0 ou avant. */
const LICENCE_OUVERTE =
  /^https?:\/\/creativecommons\.org\/licenses\/(by|by-sa|by-nd)\/([1-4]\.[0-9])\/?(?:deed[^ ]*)?$/;

/** Forme comparable d'un titre : minuscules, sans diacritiques, ponctuation en espace. */
export function normaliserTitre(titre: string): string {
  return titre
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}+/gu, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

/**
 * Vrai quand la licence est une CC ouverte (BY, BY-SA, BY-ND) jusqu'à la 4.0.
 * Les licences NC, la licence de dépôt HAL et l'absence de licence n'ouvrent
 * pas le texte intégral : le dépôt reste une notice.
 */
export function licenceOuverte(licence: string | undefined | null): boolean {
  return LICENCE_OUVERTE.test((licence ?? "").trim());
}

/** Libellé lisible d'une licence ouverte : `https://…/by-sa/4.0/` → `CC BY-SA 4.0`. */
export function libelleLicence(licence: string | undefined | null): string {
  const trouve = LICENCE_OUVERTE.exec((licence ?? "").trim());
  if (trouve === null) return (licence ?? "").trim();
  return `CC ${trouve[1]!.toUpperCase()} ${trouve[2]!}`;
}

/** Première valeur non vide d'un champ HAL, scalaire ou multivalué. */
function premiere(valeur: ValeurHal): string | undefined {
  if (Array.isArray(valeur)) {
    const trouvee = valeur.find((item) => typeof item === "string" && item.trim() !== "");
    return trouvee === undefined ? undefined : trouvee.trim();
  }
  if (typeof valeur === "string" && valeur.trim() !== "") return valeur.trim();
  return undefined;
}

/** Toutes les valeurs non vides d'un champ HAL, dédoublonnées dans l'ordre reçu. */
function liste(valeur: ValeurHal): string[] {
  const brutes = Array.isArray(valeur) ? valeur : valeur === undefined ? [] : [valeur];
  const valeurs: string[] = [];
  const vues = new Set<string>();
  for (const brute of brutes) {
    if (typeof brute !== "string") continue;
    const propre = brute.trim();
    if (propre === "" || vues.has(propre)) continue;
    vues.add(propre);
    valeurs.push(propre);
  }
  return valeurs;
}

/**
 * Texte d'une métadonnée : les balises et entités qu'un déposant a laissées
 * dans le champ (HAL les sert telles quelles) sont ramenées à leur texte
 * visible. Le contenu n'est pas réécrit au-delà de cette conversion technique.
 */
const BALISES_HTML = /<\/?(?:b|i|u|em|strong|p|br|span|sub|sup|a|div|ul|ol|li|h[1-6])\b[^>]*>/gi;

function texteMetadata(valeur: string): string {
  // Seules les balises connues sont retirées : « <http> » est une convention de
  // citation, pas du balisage, et doit rester dans le texte.
  return decoderEntites(valeur.replace(BALISES_HTML, " "))
    .replace(/\s+/g, " ")
    .trim();
}

/** Titre du dépôt, ou son identifiant quand la source n'en rend pas. */
export function titreDuDepot(depot: DepotHal): string {
  const titre = premiere(depot.title_s);
  return titre === undefined ? depot.halId_s : texteMetadata(titre);
}

/** Auteurs du dépôt, dans l'ordre rendu par HAL. */
export function auteursDuDepot(depot: DepotHal): string[] {
  return liste(depot.authFullName_s).map(texteMetadata);
}

/** Résumé du dépôt : les valeurs multilingues sont jointes par une espace. */
export function resumeDuDepot(depot: DepotHal): string {
  return liste(depot.abstract_s).map(texteMetadata).join(" ");
}

/** Mots-clés du dépôt. */
export function motsClesDuDepot(depot: DepotHal): string[] {
  return liste(depot.keyword_s).map(texteMetadata);
}

/** Revue du dépôt, quand il en déclare une. */
export function revueDuDepot(depot: DepotHal): string | undefined {
  const revue = premiere(depot.journalTitle_s);
  return revue === undefined ? undefined : texteMetadata(revue);
}

/** Ouvrage du dépôt, quand il en déclare un. */
export function ouvrageDuDepot(depot: DepotHal): string | undefined {
  const ouvrage = premiere(depot.bookTitle_s);
  return ouvrage === undefined ? undefined : texteMetadata(ouvrage);
}

/** Type de dépôt normalisé (`ART`, `COUV`, `OUV`), ou `undefined` s'il est absent. */
export function typeDuDepot(depot: DepotHal): string | undefined {
  return premiere(depot.docType_s)?.toUpperCase();
}

/** Lien officiel d'un dépôt : la page HAL, jamais `uri_s` qui peut viser une version. */
export function lienHal(halId: string): string {
  return `https://hal.science/${halId}`;
}

/** Licence déclarée par le dépôt, quand elle existe. */
export function licenceDuDepot(depot: DepotHal): string | undefined {
  return premiere(depot.licence_s);
}

/** Fichier principal du dépôt, quand il en publie un. */
export function fichierPrincipal(depot: DepotHal): string | undefined {
  return premiere(depot.fileMain_s);
}

/** DOI du dépôt, quand il en porte un. */
export function doiDuDepot(depot: DepotHal): string | undefined {
  return premiere(depot.doiId_s);
}

/**
 * Vrai quand le dépôt ouvre son texte intégral : licence CC ouverte, fichier
 * déposé (`submitType_s === "file"`) et fichier principal présent. Tout le reste
 * reste une notice de métadonnées.
 */
export function texteIntegralOuvert(depot: DepotHal): boolean {
  const licence = licenceDuDepot(depot);
  return (
    licence !== undefined &&
    licenceOuverte(licence) &&
    premiere(depot.submitType_s) === "file" &&
    fichierPrincipal(depot) !== undefined
  );
}

/**
 * Date ISO d'un `producedDate_s` : `AAAA` → `AAAA-01-01`, `AAAA-MM` →
 * `AAAA-MM-01`, `AAAA-MM-JJ` tel quel. Une valeur absente ou invalide rend `null`.
 */
export function dateIsoHal(producedDate: ValeurHal): string | null {
  const brut = premiere(producedDate);
  if (brut === undefined) return null;
  const annee = /^(\d{4})$/.exec(brut);
  if (annee !== null) return `${annee[1]}-01-01`;
  const mois = /^(\d{4})-(\d{2})$/.exec(brut);
  if (mois !== null) {
    const numero = Number(mois[2]);
    return numero >= 1 && numero <= 12 ? `${mois[1]}-${mois[2]}-01` : null;
  }
  const jour = /^(\d{4})-(\d{2})-(\d{2})$/.exec(brut);
  if (jour !== null && !Number.isNaN(Date.parse(brut))) {
    // Écarte le 31 février qu'un `Date.parse` reporterait sur mars.
    const normalisee = new Date(`${brut}T00:00:00Z`).toISOString().slice(0, 10);
    return normalisee === brut ? brut : null;
  }
  return null;
}

/**
 * Nombre de termes distincts qu'un résumé doit porter à lui seul pour rattacher
 * un dépôt qui ne nomme aucun terme dans son titre ni ses mots-clés.
 */
export const TERMES_RESUME_MIN = 2;

/** Une URL dans un titre, un mot-clé ou un résumé n'est pas une notion juridique. */
const URL_TEXTE = /https?:\/\/\S+|www\.\S+/gi;

/** Texte débarrassé de ses URL : « plateforme en ligne http://… » ne cite pas le DSA. */
function sansUrl(texte: string): string {
  return texte.replace(URL_TEXTE, " ");
}

/**
 * Termes d'une matière présents dans un texte, dé-imbriqués : un terme contenu
 * dans un autre terme retenu ne compte pas. Sans cela « règlement général sur la
 * protection des données » porterait à lui seul les deux termes qu'exige la
 * règle du résumé, et une seule notion vaudrait un rattachement.
 */
function termesDistincts(texte: string, termes: readonly string[]): string[] {
  const trouves = termes.filter((terme) => matchesTerm(texte, terme));
  return trouves.filter(
    (terme) => !trouves.some((autre) => autre !== terme && matchesTerm(autre, terme)),
  );
}

/**
 * Matières auxquelles le dépôt se rattache, par les termes discriminants de
 * `termes.json` (voir `termes.ts`). Un terme dans le titre ou les mots-clés
 * suffit ; à défaut, le résumé doit porter au moins `TERMES_RESUME_MIN` termes
 * distincts de la même matière. Un résumé qui ne fait que citer une notion en
 * passant ne rattache donc plus le dépôt. Aucune matière : le dépôt est hors
 * matières et n'entre pas au corpus.
 */
export function themesDuDepot(
  depot: DepotHal,
  matieres: readonly TermesMatiere[],
): string[] {
  const titre = sansUrl(titreDuDepot(depot));
  const motsCles = sansUrl(motsClesDuDepot(depot).join(" "));
  const resume = sansUrl(resumeDuDepot(depot));
  return matieres
    .filter((matiere) => {
      if (
        matiere.termes.some((terme) => matchesTerm(titre, terme)) ||
        matiere.termes.some((terme) => matchesTerm(motsCles, terme))
      ) {
        return true;
      }
      return termesDistincts(resume, matiere.termes).length >= TERMES_RESUME_MIN;
    })
    .map((matiere) => matiere.id);
}

/** Vrai si le dépôt est une version publiée : article ou chapitre avec revue, ouvrage ou ISBN. */
export function estVersionPubliee(depot: DepotHal): boolean {
  const type = (premiere(depot.docType_s) ?? "").toUpperCase();
  if (type !== "ART" && type !== "COUV") return false;
  return [depot.journalTitle_s, depot.bookTitle_s, depot.isbn_s].some(
    (valeur) => premiere(valeur) !== undefined,
  );
}

/**
 * Version retenue d'un groupe : une version publiée d'abord, puis celle dont le
 * texte intégral est ouvert (deux dépôts de la même œuvre ne servent pas la même
 * chose : l'un donne le texte, l'autre une notice), puis la plus récente date de
 * production, puis le plus petit `halId_s` à égalité.
 */
export function choisirVersion(depots: readonly DepotHal[]): DepotHal {
  if (depots.length === 0) throw new Error("Aucun dépôt à départager");
  const publiees = depots.filter(estVersionPubliee);
  const candidats = publiees.length > 0 ? publiees : [...depots];
  const triees = [...candidats].sort((gauche, droite) => {
    const integralGauche = texteIntegralOuvert(gauche) ? 0 : 1;
    const integralDroite = texteIntegralOuvert(droite) ? 0 : 1;
    if (integralGauche !== integralDroite) return integralGauche - integralDroite;
    const dateGauche = dateIsoHal(gauche.producedDate_s) ?? "";
    const dateDroite = dateIsoHal(droite.producedDate_s) ?? "";
    if (dateGauche !== dateDroite) return dateGauche < dateDroite ? 1 : -1;
    return gauche.halId_s.localeCompare(droite.halId_s);
  });
  return triees[0]!;
}

/** Doublon écarté : son identifiant, la version retenue et la raison du regroupement. */
export type DoublonHal = { halId: string; retenu: string; raison: string };

/** Année de production d'un dépôt, `""` quand elle est absente. */
function anneeDepot(depot: DepotHal): string {
  return (premiere(depot.producedDate_s) ?? "").slice(0, 4);
}

/** Forme comparable d'un nom d'auteur : minuscules, sans diacritiques ni ponctuation. */
function auteurComparable(auteur: string): string {
  return auteur
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}+/gu, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/**
 * Vrai quand deux dépôts de même titre sont la même œuvre : un auteur commun et
 * la même année de production. Le titre seul ne suffit pas — « Introduction »,
 * « Préface » ou une chronique annuelle sont des titres génériques que des
 * auteurs différents réutilisent —, et l'année sépare les livraisons d'une même
 * série. Un préprint et sa version publiée que HAL ne lie pas restent deux
 * documents : mieux vaut une notice de plus qu'une œuvre distincte absorbée.
 * Les versions liées par `halIdSameAs_s` ne passent pas par ce test.
 */
function memeOeuvre(gauche: DepotHal, droite: DepotHal): boolean {
  if (anneeDepot(gauche) === "" || anneeDepot(gauche) !== anneeDepot(droite)) return false;
  const auteursDroite = new Set(auteursDuDepot(droite).map(auteurComparable));
  return auteursDuDepot(gauche).some((auteur) => auteursDroite.has(auteurComparable(auteur)));
}

/** Vrai quand le lien entre les deux dépôts est déclaré par HAL lui-même. */
function lienHalDeclare(depot: DepotHal, autre: DepotHal): boolean {
  return liste(depot.halIdSameAs_s).includes(autre.halId_s);
}

/**
 * Regroupe les dépôts que `halIdSameAs_s` relie ou qui sont la même œuvre au
 * sens de `memeOeuvre` (union-find), puis garde une version par groupe. L'ordre
 * des dépôts reçus est conservé pour que la passe soit reproductible.
 */
export function dedoublonner(depots: readonly DepotHal[]): {
  retenus: DepotHal[];
  doublons: DoublonHal[];
} {
  const parent = new Map<string, string>();
  const trouver = (id: string): string => {
    let courant = parent.get(id) ?? id;
    if (courant === id) {
      parent.set(id, id);
      return id;
    }
    while (courant !== (parent.get(courant) ?? courant)) {
      courant = parent.get(courant) ?? courant;
    }
    parent.set(id, courant);
    return courant;
  };
  const unir = (gauche: string, droite: string): void => {
    const racineGauche = trouver(gauche);
    const racineDroite = trouver(droite);
    if (racineGauche !== racineDroite) parent.set(racineDroite, racineGauche);
  };

  for (const depot of depots) trouver(depot.halId_s);
  const parTitre = new Map<string, DepotHal[]>();
  for (const depot of depots) {
    const titre = normaliserTitre(titreDuDepot(depot));
    if (titre !== "") {
      const groupe = parTitre.get(titre) ?? [];
      groupe.push(depot);
      parTitre.set(titre, groupe);
    }
    for (const lie of liste(depot.halIdSameAs_s)) unir(depot.halId_s, lie);
  }
  for (const groupe of parTitre.values()) {
    for (let index = 0; index < groupe.length; index += 1) {
      for (let autre = index + 1; autre < groupe.length; autre += 1) {
        const gauche = groupe[index]!;
        const droite = groupe[autre]!;
        if (memeOeuvre(gauche, droite)) unir(gauche.halId_s, droite.halId_s);
      }
    }
  }

  const groupes = new Map<string, DepotHal[]>();
  for (const depot of depots) {
    const racine = trouver(depot.halId_s);
    const groupe = groupes.get(racine) ?? [];
    groupe.push(depot);
    groupes.set(racine, groupe);
  }

  const retenus: DepotHal[] = [];
  const doublons: DoublonHal[] = [];
  const gardes = new Map<string, string>();
  for (const groupe of groupes.values()) {
    const retenu = choisirVersion(groupe);
    gardes.set(retenu.halId_s, retenu.halId_s);
    for (const depot of groupe) {
      if (depot.halId_s !== retenu.halId_s) {
        const raison =
          lienHalDeclare(depot, retenu) || lienHalDeclare(retenu, depot)
            ? "halId lié"
            : texteIntegralOuvert(retenu)
              ? "même titre, mêmes auteurs, même année ; texte intégral ouvert retenu"
              : "même titre, mêmes auteurs, même année";
        doublons.push({ halId: depot.halId_s, retenu: retenu.halId_s, raison });
      }
    }
  }
  // L'ordre de la source reste l'ordre de la passe, jamais celui des groupes.
  for (const depot of depots) {
    if (gardes.get(depot.halId_s) === depot.halId_s) retenus.push(depot);
  }
  return { retenus, doublons };
}

/** Texte de notice : les métadonnées de HAL, dans l'ordre du modèle. */
export function texteNotice(depot: DepotHal): string {
  const parties: string[] = [titreDuDepot(depot)];
  const auteurs = auteursDuDepot(depot);
  if (auteurs.length > 0) parties.push(`Auteurs : ${auteurs.join(", ")}`);
  const revue = premiere(depot.journalTitle_s);
  const revuePropre = revue === undefined ? undefined : texteMetadata(revue);
  if (revuePropre !== undefined) parties.push(`Revue : ${revuePropre}`);
  const ouvrage = premiere(depot.bookTitle_s);
  const ouvragePropre = ouvrage === undefined ? undefined : texteMetadata(ouvrage);
  if (ouvragePropre !== undefined) parties.push(`Ouvrage : ${ouvragePropre}`);
  const date = premiere(depot.producedDate_s);
  if (date !== undefined) parties.push(`Date : ${date}`);
  const resume = resumeDuDepot(depot);
  if (resume !== "") parties.push(`Résumé : ${resume}`);
  parties.push(lienHal(depot.halId_s));
  return parties.join(" — ");
}

/** Mots outils français et anglais, indices d'une langue naturelle lisible. */
const MOTS_COURANTS = new Set(
  (
    "le la les de des du un une et en pour dans que qui est sur au aux par avec ce cette il elle " +
    "nous vous ils elles sont etre avoir plus pas ne se son sa ses leur leurs ont comme tout tous " +
    "mais ou donc or ni car si " +
    "the of and to in a is that for on with as by an be this are it from at or was were which " +
    "not but have has its their they we can may more than these such other into between within " +
    "under over both each"
  ).split(" "),
);

/**
 * Part des mots qui sont des mots outils : un texte lisible en compte plusieurs
 * pour cent, un texte rendu par une police mal encodée (suite de symboles) en a
 * presque aucun.
 */
export function partMotsCourants(texte: string): number {
  const mots = texte
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}+/gu, "")
    .split(/[^a-z]+/)
    .filter((mot) => mot !== "");
  if (mots.length === 0) return 0;
  return mots.filter((mot) => MOTS_COURANTS.has(mot)).length / mots.length;
}

/** Seuil sous lequel un texte extrait est tenu pour illisible. */
export const SEUIL_MOTS_COURANTS = 0.15;

/** Longueur sous laquelle la part de mots outils n'est pas significative. */
export const LONGUEUR_MIN_LISIBILITE = 2_000;

/**
 * Vrai quand le texte extrait est lisible : un PDF dont la police est mal
 * encodée rend une suite de symboles qui n'est ni du français ni de l'anglais.
 * Un texte trop court pour être jugé est tenu pour lisible.
 */
export function texteLisibleHal(texte: string): boolean {
  if (texte.length < LONGUEUR_MIN_LISIBILITE) return true;
  return partMotsCourants(texte) >= SEUIL_MOTS_COURANTS;
}

/** Date d'acte d'un dépôt ; lève plutôt que de produire une unité sans date. */
function dateDepot(depot: DepotHal): string {
  const date = dateIsoHal(depot.producedDate_s);
  if (date === null) {
    throw new Error(`${depot.halId_s} : date de production absente ou non ISO`);
  }
  return date;
}

/** Champs communs aux unités d'un dépôt. */
function base(depot: DepotHal): Pick<
  Unite,
  | "document"
  | "corpus"
  | "numero"
  | "date_acte"
  | "date_debut"
  | "date_fin"
  | "statut"
  | "url"
> {
  const date = dateDepot(depot);
  return {
    document: depot.halId_s,
    corpus: "hal",
    numero: depot.halId_s,
    date_acte: date,
    date_debut: date,
    date_fin: null,
    statut: "Publié",
    url: lienHal(depot.halId_s),
  };
}

/** Une notice : une seule unité, sans texte intégral. */
export function uniteNotice(depot: DepotHal): Unite {
  return {
    ref: depot.halId_s,
    ...base(depot),
    niveau: "notice",
    chemin: `${COLLECTION} > Notices > ${titreDuDepot(depot)}`,
    texte: texteNotice(depot),
  };
}

/** Libellé de chemin d'un texte intégral selon le type de dépôt. */
function libelleType(depot: DepotHal): string {
  const type = (premiere(depot.docType_s) ?? "").toUpperCase();
  if (type === "OUV") return "Ouvrages";
  if (type === "COUV") return "Chapitres d'ouvrage";
  return "Articles";
}

/** Vrai si le PDF commence par la page de garde que HAL ajoute à tout dépôt. */
const DEBUT_PAGE_GARDE = /^\s*HAL Id\s*:/i;

/**
 * Fin de la page de garde : le dernier paragraphe du texte bilingue que HAL
 * place avant le document. Couper là retire du mobilier de dépôt (identifiant,
 * date de soumission, avertissement de la plateforme), jamais un texte de
 * l'auteur ; le titre et la notice de citation qui suivent restent. La page de
 * garde porte les deux paragraphes, anglais puis français : la fin retenue est
 * la plus lointaine des deux, un PDF pouvant n'en porter qu'un.
 */
const FINS_PAGE_GARDE: readonly RegExp[] = [
  /HAL is a multi-disciplinary open access archive[\s\S]*?research centers\./,
  /L['’]archive ouverte pluridisciplinaire HAL[\s\S]*?privés\./,
];

/** Position de fin de la page de garde, `null` quand aucun paragraphe n'est reconnu. */
function finPageGarde(texte: string): number | null {
  let fin: number | null = null;
  for (const motif of FINS_PAGE_GARDE) {
    const trouve = motif.exec(texte);
    if (trouve === null) continue;
    const position = trouve.index + trouve[0].length;
    if (fin === null || position > fin) fin = position;
  }
  return fin;
}

/** Ligne de licence que HAL ajoute après son avertissement, quand elle existe. */
const LIGNE_DISTRIBUTION = /^\s*Distributed under [^\n]*\n?/i;

/**
 * Retire la page de garde HAL du texte d'un PDF. Le même avertissement pour
 * 68 dépôts produirait autant de fragments quasi identiques, qui remonteraient
 * sur toute recherche sans porter de doctrine. Un texte qui ne commence pas par
 * cette page de garde est rendu tel quel.
 */
export function sansPageDeGardeHal(texte: string): string {
  if (!DEBUT_PAGE_GARDE.test(texte.slice(0, 300))) return texte;
  const fin = finPageGarde(texte);
  if (fin === null) return texte;
  return texte
    .slice(fin)
    .replace(/^\s+/, "")
    .replace(LIGNE_DISTRIBUTION, "")
    .trimStart();
}

/**
 * Fragments d'un texte intégral : chaque fragment est une tranche du texte
 * extrait, sans réécriture. Une queue plus courte que `QUEUE_MIN` rejoint le
 * fragment précédent — seule, elle remonterait en tête sans porter de doctrine.
 */
export function unitesTexteIntegral(depot: DepotHal, texte: string): Unite[] {
  const fragments = decouperParagraphes(paragraphesDepuisTexte(sansPageDeGardeHal(texte))).filter(
    (fragment) => /\p{L}/u.test(fragment),
  );
  if (fragments.length > 1 && (fragments.at(-1) ?? "").length < QUEUE_MIN) {
    const queue = fragments.pop() ?? "";
    fragments[fragments.length - 1] = `${fragments[fragments.length - 1]} ${queue}`;
  }
  if (fragments.length === 0) {
    throw new Error(`${depot.halId_s} : le texte extrait est vide`);
  }
  return fragments.map((fragment, index) => ({
    ref: `${depot.halId_s}#f${index}`,
    ...base(depot),
    niveau: "fragment",
    chemin: `${COLLECTION} > ${libelleType(depot)} > ${titreDuDepot(depot)}`,
    texte: fragment,
  }));
}
