import { strict as assert } from "node:assert";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { after, describe, it } from "node:test";
import { mentionsDoctrine } from "../mcp/corpus/cnil-doctrine/mention.ts";
import {
  FILTRES_HAL,
  CHAMPS_HAL,
  construireRequete,
  interrogerHal,
} from "../mcp/corpus/hal/client.ts";
import type { DepotHal, ReponseHal } from "../mcp/corpus/hal/client.ts";
import {
  TERMES_RESUME_MIN,
  dateIsoHal,
  dedoublonner,
  licenceOuverte,
  normaliserTitre,
  sansPageDeGardeHal,
  texteLisibleHal,
  themesDuDepot,
  uniteNotice,
  unitesTexteIntegral,
} from "../mcp/corpus/hal/parse.ts";
import {
  extraireTextePdf,
  lireDescripteurHal,
  sansCaracteresDeControle,
  lireExclusions,
  syncHal,
} from "../mcp/corpus/hal/sync.ts";
import type { ManifesteHal, SyncHalOptions } from "../mcp/corpus/hal/sync.ts";
import { lireTermes } from "../mcp/corpus/hal/termes.ts";
import { statutApplication } from "../mcp/corpus/statut.ts";
import { avecMarquageDoctrine } from "../mcp/tools.ts";
import type { Passage } from "../mcp/tools.ts";
import { readThemes } from "../veille/themes.ts";

const ICI = fileURLToPath(new URL(".", import.meta.url));
const RACINE = join(ICI, "..");
const FIXTURES = join(ICI, "fixtures", "hal");
const FICHIER_REPONSE = join(FIXTURES, "reponse-api.json");
/** Fixture à la forme de l'API : `response` et curseur à la racine. */
const BRUT = JSON.parse(readFileSync(FICHIER_REPONSE, "utf8")) as {
  response: Omit<ReponseHal, "nextCursorMark">;
  nextCursorMark: string;
};
const REPONSE: ReponseHal = { ...BRUT.response, nextCursorMark: BRUT.nextCursorMark };
const PDF = new Uint8Array(readFileSync(join(FIXTURES, "texte.pdf")));
const DESCRIPTEUR = join(RACINE, "mcp", "corpus", "hal", "descripteur.json");
const EXCLUSIONS = join(RACINE, "mcp", "corpus", "hal", "hal-exclusions.json");
const TERMES = join(RACINE, "mcp", "corpus", "hal", "termes.json");
const DOCUMENTS = REPONSE.docs;

const TEXTE_HAL = [
  "La protection des données personnelles est un enjeu central du droit du numérique.",
  "Le RGPD impose aux responsables du traitement de respecter des principes.",
  "Les auteurs discutent la portée du consentement et des droits des personnes concernées.",
].join("\n\n");

const attendre = async (): Promise<void> => undefined;

const racines: string[] = [];

function racineTemporaire(): string {
  const racine = mkdtempSync(join(tmpdir(), "vitrine-hal-"));
  racines.push(racine);
  return racine;
}

after(() => {
  for (const racine of racines) rmSync(racine, { recursive: true, force: true });
});

/** Réponse JSON minimale pour `interrogerHal`, à la forme de HAL : `response` et curseur à la racine. */
function reponseJson(valeur: ReponseHal): {
  ok: boolean;
  status: number;
  text(): Promise<string>;
} {
  return {
    ok: true,
    status: 200,
    async text() {
      return JSON.stringify({
        response: { numFound: valeur.numFound, docs: valeur.docs },
        nextCursorMark: valeur.nextCursorMark,
      });
    },
  };
}

/** Réponse binaire minimale pour `chargerPdf`. */
function reponsePdf(octets: Uint8Array, statut = 200): {
  ok: boolean;
  status: number;
  arrayBuffer(): Promise<ArrayBuffer>;
} {
  const copie = new Uint8Array(octets);
  return {
    ok: statut >= 200 && statut < 300,
    status: statut,
    async arrayBuffer() {
      return copie.buffer;
    },
  };
}

/** Synchronisation de fixture sur une racine temporaire. */
async function synchroniser(
  racine: string,
  options: Partial<SyncHalOptions> = {},
): Promise<Awaited<ReturnType<typeof syncHal>>> {
  return syncHal({
    rootDir: racine,
    descripteurPath: DESCRIPTEUR,
    exclusionsPath: EXCLUSIONS,
    date: "2026-12-11",
    fetchHal: async () => reponseJson(REPONSE),
    fetchPdf: async () => reponsePdf(PDF),
    extraireTexte: async () => TEXTE_HAL,
    attendre,
    pauseEntreMs: 0,
    ...options,
  });
}

/** Documents retenus d'un manifeste, tous groupes de type confondus. */
function documentsManifeste(manifeste: ManifesteHal): ManifesteHal["documents_par_type"]["notices"] {
  return Object.values(manifeste.documents_par_type).flat();
}

function lireManifeste(racine: string): ManifesteHal {
  return JSON.parse(
    readFileSync(join(racine, "data", "corpus", "hal", "manifest.json"), "utf8"),
  ) as ManifesteHal;
}

/** Un passage minimal du corpus HAL, pour tester le marquage. */
function passageHal(document: string): Passage {
  return {
    ref: `${document}#f0`,
    document,
    corpus: "hal",
    niveau: "fragment",
    numero: document,
    texte: "Un extrait copié mot pour mot.",
    chemin: "Doctrine HAL > Articles > Titre",
    url: `https://hal.science/${document}`,
    date_acte: "2018-10-01",
    date_debut: "2018-10-01",
    date_fin: null,
    statut: "Publié",
    distance: 0.1,
    similarite: 0.9,
    statut_application: "adoptee",
  };
}

describe("client HAL", () => {
  it("lit termes.json, une entrée par matière de veille/themes.json, sans doublon", () => {
    const matieres = lireTermes(TERMES);
    assert.deepEqual(
      matieres.map((matiere) => matiere.id),
      readThemes(RACINE).map((theme) => theme.id),
    );
    // L'unicité se lit sur le fichier, pas sur une fonction qui dédoublonnerait.
    for (const matiere of matieres) {
      assert.equal(new Set(matiere.termes).size, matiere.termes.length, matiere.id);
    }
    const termes = matieres.flatMap((matiere) => matiere.termes);
    assert.ok(termes.includes("RGPD"));
    assert.ok(termes.includes("intelligence artificielle"));
    // Aucun mot du droit commun seul : ceux-là ramenaient le bruit de #186.
    for (const generique of [
      "consentement",
      "portabilité",
      "effacement",
      "sous-traitant",
      "vie privée",
      "profilage",
      "vulnérabilité",
      "transfert",
    ]) {
      assert.equal(termes.includes(generique), false, `terme générique : ${generique}`);
    }
  });

  it("refuse un termes.json vide, dupliqué ou sans terme", () => {
    const racine = racineTemporaire();
    const ecrire = (valeur: unknown): string => {
      const chemin = join(racine, `termes-${Math.random().toString(36).slice(2)}.json`);
      writeFileSync(chemin, JSON.stringify(valeur));
      return chemin;
    };
    assert.throws(() => lireTermes(ecrire({})), /tableau « termes » attendu/);
    assert.throws(
      () => lireTermes(ecrire({ termes: [{ id: "ia", termes: [] }] })),
      /sans terme/,
    );
    assert.throws(
      () =>
        lireTermes(
          ecrire({
            termes: [
              { id: "ia", termes: ["AI Act"] },
              { id: "ia", termes: ["DSA"] },
            ],
          }),
        ),
      /id dupliqué/,
    );
    assert.throws(
      () => lireTermes(ecrire({ termes: [{ id: "ia", termes: ["AI Act", "AI Act"] }] })),
      /répète/,
    );
    assert.throws(() => lireTermes(join(racine, "absent.json")), /Termes HAL illisibles/);
  });

  it("construit q sur les trois champs, les trois filtres, fl et le curseur", () => {
    const url = new URL(
      construireRequete({
        termes: ["protection des données", "RGPD"],
        rows: 500,
        cursorMark: "*",
      }),
    );
    assert.equal(
      url.searchParams.get("q"),
      'title_t:("protection des données" OR "RGPD") OR ' +
        'keyword_t:("protection des données" OR "RGPD") OR ' +
        'abstract_t:("protection des données" OR "RGPD")',
    );
    assert.deepEqual(url.searchParams.getAll("fq"), [
      "domain_s:*shs.droit*",
      "docType_s:(ART OR COUV OR OUV)",
      "producedDateY_i:[2014 TO *]",
    ]);
    assert.deepEqual([...FILTRES_HAL], [
      "domain_s:*shs.droit*",
      "docType_s:(ART OR COUV OR OUV)",
      "producedDateY_i:[2014 TO *]",
    ]);
    assert.equal(url.searchParams.get("fl"), CHAMPS_HAL.join(","));
    assert.equal(url.searchParams.get("rows"), "500");
    assert.equal(url.searchParams.get("cursorMark"), "*");
    assert.equal(url.searchParams.get("sort"), "docid asc");
  });

  it("lit une page, refuse une réponse non 2xx ou illisible, valide docs", async () => {
    const appels: string[] = [];
    const reponse = await interrogerHal({
      termes: ["RGPD"],
      fetchHal: async (url) => {
        appels.push(url);
        return reponseJson(REPONSE);
      },
      pauseEntreMs: 0,
    });
    assert.equal(appels.length, 1);
    assert.equal(reponse.docs.length, 5);
    assert.equal(reponse.nextCursorMark, "*");
    assert.equal(BRUT.nextCursorMark, "*");
    // La fixture est lue par le client telle que l'API la sert, curseur compris.
    const brute = await interrogerHal({
      termes: ["RGPD"],
      pauseEntreMs: 0,
      fetchHal: async () => ({
        ok: true,
        status: 200,
        text: async () => JSON.stringify(BRUT),
      }),
    });
    assert.equal(brute.nextCursorMark, "*");
    assert.equal(brute.numFound, 5);

    await assert.rejects(
      interrogerHal({
        termes: ["RGPD"],
        pauseEntreMs: 0,
        fetchHal: async () => ({ ok: false, status: 500, text: async () => "" }),
      }),
      /HTTP 500/,
    );
    await assert.rejects(
      interrogerHal({
        termes: ["RGPD"],
        pauseEntreMs: 0,
        fetchHal: async () => ({
          ok: true,
          status: 200,
          text: async () => JSON.stringify({ response: { pasDeDocs: true } }),
        }),
      }),
      /response\.docs absent ou non tableau/,
    );
    await assert.rejects(
      interrogerHal({
        termes: ["RGPD"],
        pauseEntreMs: 0,
        fetchHal: async () => ({ ok: true, status: 200, text: async () => "pas du JSON" }),
      }),
      /JSON invalide/,
    );
  });

  it("refuse une pagination incomplète au regard de numFound, matière par matière", async () => {
    const racine = racineTemporaire();
    await assert.rejects(
      synchroniser(racine, {
        fetchHal: async () => reponseJson({ numFound: 5, nextCursorMark: "*", docs: [DOCUMENTS[0]!] }),
      }),
      /HAL \((donnees-personnelles|ia|cybersecurite|donnees-non-personnelles|plateformes)\) : 1 dépôt\(s\) lus pour 5 annoncé\(s\)/,
    );
    assert.equal(existsSync(join(racine, "data")), false);
  });

  it("s'arrête quand le curseur rendu est celui demandé", async () => {
    const racine = racineTemporaire();
    let appels = 0;
    const fetchHal = async (): Promise<ReturnType<typeof reponseJson>> => {
      appels += 1;
      // Une première page par matière, puis une page vide au même curseur.
      if (appels % 2 === 1) {
        return reponseJson({ ...REPONSE, nextCursorMark: "page2" });
      }
      return reponseJson({ numFound: 5, nextCursorMark: "page2", docs: [] });
    };
    const resultat = await synchroniser(racine, { fetchHal });
    assert.equal(appels, 10);
    assert.equal(resultat.requetes, 10);
  });
});

describe("lecture des dépôts HAL", () => {
  it("nettoie les balises connues sans manger un <http> de citation", () => {
    const notice = uniteNotice({
      halId_s: "hal-1",
      title_s: "<b>Vie privée</b> et <http> (protocole)",
      producedDate_s: "2020",
      abstract_s: ["Le <i>RGPD</i> s'applique &#38; le web (protocole <http>) reste."],
    });
    assert.match(notice.texte, /^Vie privée et <http> \(protocole\)/);
    assert.match(notice.texte, /Le RGPD s'applique & le web \(protocole <http>\)/);
    assert.equal(/<b>|<i>|&#38;/.test(notice.texte), false);
  });

  it("juge lisible un texte français et illisible une sortie de police mal encodée", () => {
    const lisible =
      "Le responsable du traitement doit respecter les principes du règlement. " +
      "La personne concernée peut exercer ses droits et demander la suppression des données. ";
    assert.equal(texteLisibleHal(lisible.repeat(20)), true);
    const chiffre =
      ":EEOC2EFC6 @4F>6?ED @77:4:6=D 2?E:BF6 56 AC:?4:A6 56 =2 4@>AOE6?46 OE2E:BF6 " +
      "56 ?@E6 3:6? 56 A2CE:4:2E:@? 2F 7@C>2E 56 =VE23=:DD6>6?E";
    assert.equal(texteLisibleHal(chiffre.repeat(20)), false);
    // Un texte court n'est pas jugé sur sa part de mots outils.
    assert.equal(texteLisibleHal("Titre court."), true);
    assert.equal(sansCaracteresDeControle("a\u0000b\u0007c\u0082d"), "a b c d");
  });

  it("normalise un titre et reconnaît les licences ouvertes", () => {
    assert.equal(
      normaliserTitre("Vie privée et traceurs : une analyse"),
      "vie privee et traceurs une analyse",
    );
    assert.equal(licenceOuverte("https://creativecommons.org/licenses/by/4.0/"), true);
    assert.equal(licenceOuverte("https://creativecommons.org/licenses/by-sa/3.0/"), true);
    assert.equal(
      licenceOuverte("https://creativecommons.org/licenses/by-nd/4.0/deed.fr"),
      true,
    );
    assert.equal(licenceOuverte("https://creativecommons.org/licenses/by-nc-nd/4.0/"), false);
    assert.equal(licenceOuverte("https://creativecommons.org/licenses/by/5.0/"), false);
    assert.equal(licenceOuverte("https://about.hal.science/hal-authorisation-v1/"), false);
    assert.equal(licenceOuverte("https://hal.science/licences/copyright/"), false);
    assert.equal(licenceOuverte(undefined), false);
  });

  it("normalise les trois formes de date de production", () => {
    assert.equal(dateIsoHal("2018"), "2018-01-01");
    assert.equal(dateIsoHal("2018-10"), "2018-10-01");
    assert.equal(dateIsoHal("2018-10-05"), "2018-10-05");
    assert.equal(dateIsoHal(["2019"]), "2019-01-01");
    assert.equal(dateIsoHal("2018-13"), null);
    assert.equal(dateIsoHal(undefined), null);
  });

  it("rattache un dépôt à ses matières et écarte un dépôt hors matières", () => {
    const matieres = lireTermes(TERMES);
    const premier = DOCUMENTS[0]!;
    assert.ok(themesDuDepot(premier, matieres).includes("donnees-personnelles"));
    assert.deepEqual(themesDuDepot(DOCUMENTS[4]!, matieres), []);
  });

  it("ne retient un terme de résumé que par deux, et écarte un mot de droit commun", () => {
    const matieres = lireTermes(TERMES);
    assert.equal(TERMES_RESUME_MIN, 2);

    // Un mot de droit commun n'est plus un terme du corpus : « consentement au
    // mariage » n'a rien de numérique, même avec « consentement » au titre.
    const mariage: DepotHal = {
      halId_s: "hal-mariage",
      title_s: "Le consentement au mariage en droit civil",
      keyword_s: ["consentement", "mariage"],
      abstract_s: "Étude du consentement au mariage et de ses vices.",
    };
    assert.deepEqual(themesDuDepot(mariage, matieres), []);

    // Un instrument nommé au titre suffit, sans résumé.
    const rgpd: DepotHal = {
      halId_s: "hal-rgpd",
      title_s: "Le RGPD et les administrations",
    };
    assert.deepEqual(themesDuDepot(rgpd, matieres), ["donnees-personnelles"]);

    // Un terme dans les mots-clés suffit aussi.
    const motsCles: DepotHal = {
      halId_s: "hal-mots-cles",
      title_s: "Une étude de terrain",
      keyword_s: ["AI Act"],
    };
    assert.deepEqual(themesDuDepot(motsCles, matieres), ["ia"]);

    // Deux termes distincts dans le seul résumé suffisent.
    const deux: DepotHal = {
      halId_s: "hal-deux",
      title_s: "Une étude de terrain",
      abstract_s: "Le texte confronte le RGPD à la protection des données des usagers.",
    };
    assert.deepEqual(themesDuDepot(deux, matieres), ["donnees-personnelles"]);

    // Un seul terme dans le résumé ne suffit pas, fût-il le RGPD.
    const un: DepotHal = {
      halId_s: "hal-un",
      title_s: "Une étude de terrain",
      abstract_s: "Le texte cite le RGPD en passant, parmi d'autres sources.",
    };
    assert.deepEqual(themesDuDepot(un, matieres), []);

    // Un terme emboîté dans un autre ne vaut pas deux : « règlement général sur
    // la protection des données » est une seule notion, pas deux termes.
    const emboite: DepotHal = {
      halId_s: "hal-emboite",
      title_s: "Une étude de terrain",
      abstract_s: "L'étude porte sur le règlement général sur la protection des données.",
    };
    assert.deepEqual(themesDuDepot(emboite, matieres), []);

    // Une URL n'est pas une notion : les mots qu'elle porte ne rattachent rien.
    const recension: DepotHal = {
      halId_s: "hal-recension",
      title_s: "Recension, Revue Droit et société — https://ds.hypotheses.org/plateforme-en-ligne",
      abstract_s: "Compte rendu d'ouvrage de théorie du droit.",
    };
    assert.deepEqual(themesDuDepot(recension, matieres), []);

    // Le titre et les mots-clés sont lus séparément : un terme ne se forme pas à
    // la jonction des deux.
    const jonction: DepotHal = {
      halId_s: "hal-jonction",
      title_s: "La protection des",
      keyword_s: ["données"],
    };
    // Concaténés, ces deux champs formeraient « protection des données » ; lus
    // séparément, ils ne portent aucun terme.
    assert.deepEqual(themesDuDepot(jonction, matieres), []);
    assert.deepEqual(
      themesDuDepot({ halId_s: "hal-jonction-2", title_s: "Le règlement", keyword_s: ["RGPD"] }, matieres),
      ["donnees-personnelles"],
    );
  });

  it("fabrique une notice et des fragments de texte intégral", () => {
    const notice = uniteNotice(DOCUMENTS[3]!);
    assert.equal(notice.ref, "hal-03000002");
    assert.equal(notice.document, "hal-03000002");
    assert.equal(notice.corpus, "hal");
    assert.equal(notice.niveau, "notice");
    assert.equal(notice.chemin, "Doctrine HAL > Notices > Le partage de données et le Data Act");
    assert.equal(notice.statut, "Publié");
    assert.equal(notice.date_acte, "2020-01-01");
    assert.equal(notice.date_debut, "2020-01-01");
    assert.equal(notice.date_fin, null);
    assert.equal(notice.url, "https://hal.science/hal-03000002");
    assert.match(notice.texte, /Auteurs : Denis Leroy/);
    assert.match(notice.texte, /Résumé : /);

    const fragments = unitesTexteIntegral(DOCUMENTS[0]!, TEXTE_HAL);
    assert.ok(fragments.length >= 1);
    assert.equal(fragments[0]?.ref, "hal-02068974#f0");
    assert.equal(fragments[0]?.niveau, "fragment");
    assert.equal(
      fragments[0]?.chemin,
      "Doctrine HAL > Articles > La protection des données personnelles à l'ère du numérique",
    );
  });

  it("retire la page de garde HAL sans toucher au texte qui la suit", () => {
    const page = [
      "HAL Id: hal-01145800",
      "https://unilim.hal.science/hal-01145800v1",
      "Submitted on 18 May 2015",
      "HAL is a multi-disciplinary open access archive",
      "for the deposit and dissemination of scientific documents.",
      "L’archive ouverte pluridisciplinaire HAL, est destinée au dépôt et à la diffusion de",
      "documents scientifiques de niveau recherche, émanant des établissements français ou",
      "étrangers, des laboratoires publics ou privés.",
      "Distributed under a Creative Commons CC BY 4.0 - Attribution License",
      "Titre de l'article",
      "Corps de l'article, conservé mot pour mot.",
    ].join("\n");
    const nu = sansPageDeGardeHal(page);
    assert.equal(nu.startsWith("Titre de l'article"), true, nu);
    assert.equal(nu.includes("HAL Id:"), false);
    assert.equal(nu.includes("Distributed under"), false);
    // Un texte sans page de garde HAL n'est pas retouché.
    const article = "Un article sans page de garde.\n\nDeuxième paragraphe.";
    assert.equal(sansPageDeGardeHal(article), article);
  });

  it("garde la version publiée, sinon la plus récente, puis le plus petit halId", () => {
    const groupe = dedoublonner([DOCUMENTS[1]!, DOCUMENTS[2]!]);
    assert.deepEqual(
      groupe.retenus.map((depot) => depot.halId_s),
      ["hal-03000001"],
    );
    assert.deepEqual(groupe.doublons, [
      { halId: "hal-03000009", retenu: "hal-03000001", raison: "halId lié" },
    ]);

    // Même titre, auteurs différents : deux œuvres, pas un doublon.
    const homonymes = dedoublonner([
      { halId_s: "hal-a", title_s: "Introduction", producedDate_s: "2020", authFullName_s: ["Alice A"] },
      { halId_s: "hal-b", title_s: "Introduction", producedDate_s: "2020", authFullName_s: ["Bruno B"] },
    ]);
    assert.deepEqual(homonymes.retenus.map((depot) => depot.halId_s), ["hal-a", "hal-b"]);
    assert.deepEqual(homonymes.doublons, []);

    // Même titre et mêmes auteurs, années différentes : deux livraisons d'une série.
    const chroniques = dedoublonner([
      { halId_s: "hal-a", title_s: "Chronique", producedDate_s: "2023", authFullName_s: ["Alice A"] },
      { halId_s: "hal-b", title_s: "Chronique", producedDate_s: "2024", authFullName_s: ["Alice A"] },
    ]);
    assert.deepEqual(chroniques.retenus.map((depot) => depot.halId_s), ["hal-a", "hal-b"]);

    // Même titre, même auteur, même année : le même dépôt déposé deux fois.
    const memeOeuvre = dedoublonner([
      { halId_s: "hal-b", title_s: "Même titre", producedDate_s: "2020", authFullName_s: ["Alice A"] },
      { halId_s: "hal-a", title_s: "même titre !", producedDate_s: "2020-03", authFullName_s: ["Alice A"] },
    ]);
    assert.deepEqual(memeOeuvre.retenus.map((depot) => depot.halId_s), ["hal-a"]);
    assert.deepEqual(memeOeuvre.doublons, [
      { halId: "hal-b", retenu: "hal-a", raison: "même titre, mêmes auteurs, même année" },
    ]);

    const lies = dedoublonner([
      { halId_s: "hal-x", title_s: "Titre X", producedDate_s: "2020", halIdSameAs_s: ["hal-y"] },
      { halId_s: "hal-y", title_s: "Titre Y", producedDate_s: "2021" },
    ]);
    assert.deepEqual(lies.retenus.map((depot) => depot.halId_s), ["hal-y"]);

    const publiee = dedoublonner([
      {
        halId_s: "hal-recent",
        title_s: "Titre partagé",
        producedDate_s: "2020",
        docType_s: "UNDEFINED",
        authFullName_s: ["Alice A"],
      },
      {
        halId_s: "hal-publie",
        title_s: "Titre partagé",
        producedDate_s: "2020",
        docType_s: "ART",
        journalTitle_s: "Revue",
        authFullName_s: ["Alice A"],
      },
    ]);
    assert.deepEqual(publiee.retenus.map((depot) => depot.halId_s), ["hal-publie"]);

    // Même œuvre, même année : le dépôt dont le texte intégral est ouvert passe
    // devant celui qui ne donne qu'une notice, puis la date tranche.
    const ouvert = dedoublonner([
      {
        halId_s: "hal-notice",
        title_s: "Titre partagé",
        producedDate_s: "2020",
        docType_s: "ART",
        journalTitle_s: "Revue",
        authFullName_s: ["Alice A"],
      },
      {
        halId_s: "hal-ouvert",
        title_s: "Titre partagé",
        producedDate_s: "2020",
        docType_s: "ART",
        journalTitle_s: "Revue",
        authFullName_s: ["Alice A"],
        submitType_s: "file",
        fileMain_s: "https://hal.science/hal-ouvert/document",
        licence_s: "https://creativecommons.org/licenses/by/4.0/",
      },
    ]);
    assert.deepEqual(ouvert.retenus.map((depot) => depot.halId_s), ["hal-ouvert"]);
    assert.equal(ouvert.doublons[0]?.raison, "même titre, mêmes auteurs, même année ; texte intégral ouvert retenu");
  });
});

describe("synchronisation HAL hors ligne", () => {
  it("écrit un manifeste à documents[], des notices CC0 et un texte intégral sous sa licence", async () => {
    const racine = racineTemporaire();
    const resultat = await synchroniser(racine);
    // Une requête par matière : les termes de toutes les matières dans une seule
    // URL dépassent la longueur admise par HAL.
    assert.equal(resultat.requetes, 5);
    assert.equal(resultat.documents, 3);
    assert.equal(resultat.notices, 2);
    assert.equal(resultat.textes_integrals, 1);
    assert.equal(resultat.doublons, 1);
    assert.equal(resultat.hors_matieres, 1);
    assert.equal(resultat.nonRecuperes, 0);
    assert.equal(resultat.ecrit, true);
    assert.equal(resultat.projection, false);

    const manifeste = lireManifeste(racine);
    assert.equal(manifeste.documents, 3);
    assert.equal(manifeste.unites, resultat.unites);
    assert.equal(manifeste.fragments, manifeste.unites - manifeste.notices);
    assert.equal(manifeste.notices, 2);
    assert.equal(manifeste.textes_integrals, 1);
    assert.equal(manifeste.documents_par_type.notices.length, 2);
    assert.equal(manifeste.documents_par_type.articles.length, 1);
    assert.equal(manifeste.documents_par_type.ouvrages.length, 0);
    assert.equal(manifeste.documents_par_type.chapitres.length, 0);

    const article = documentsManifeste(manifeste).find((document) => document.slug === "hal-02068974");
    assert.equal(article?.licence, "CC BY 4.0");
    assert.equal(article?.licence_url, "https://creativecommons.org/licenses/by/4.0/");
    assert.match(article?.mention ?? "", /^extrait non modifié · doctrine — opinion d'auteur/);
    assert.deepEqual(article?.auteurs, ["Alice Durand", "Bruno Martin"]);
    assert.ok(article?.themes.includes("donnees-personnelles"));
    assert.equal(article?.url, "https://hal.science/hal-02068974");
    assert.ok((article?.fragments ?? 0) >= 1);

    const notice = documentsManifeste(manifeste).find((document) => document.slug === "hal-03000002");
    assert.equal(notice?.fragments, 0, "une notice est une unité, pas un fragment");
    assert.equal(notice?.licence, "CC0 1.0");
    assert.equal(
      notice?.licence_url,
      "https://creativecommons.org/publicdomain/zero/1.0/deed.fr",
    );
    assert.match(
      notice?.mention ?? "",
      /^notice de métadonnées · doctrine — opinion d'auteur/,
    );
    assert.deepEqual(notice?.auteurs, ["Denis Leroy"]);

    assert.equal(
      documentsManifeste(manifeste).some((document) => document.slug === "hal-03000009"),
      false,
    );
    assert.deepEqual(manifeste.doublons, [
      { halId: "hal-03000009", retenu: "hal-03000001", raison: "halId lié" },
    ]);
    assert.deepEqual(
      manifeste.documents_ecartes.map((document) => [document.halId, document.raison]),
      [["hal-03000003", "hors matières"]],
    );

    const unites = readFileSync(
      join(racine, "data", "corpus", "hal", "unites.jsonl"),
      "utf8",
    )
      .split("\n")
      .filter((ligne) => ligne.trim() !== "")
      .map((ligne) => JSON.parse(ligne) as { ref: string; document: string; niveau: string });
    assert.ok(unites.every((unite) => unite.document !== "hal-03000009"));
    assert.ok(
      unites.some((unite) => unite.ref === "hal-03000002" && unite.niveau === "notice"),
    );
    assert.ok(
      unites.some(
        (unite) => unite.ref.startsWith("hal-02068974#f") && unite.niveau === "fragment",
      ),
    );
    assert.equal(statutApplication("hal", "Publié"), "adoptee");

    // Rejouer la même passe ne réécrit rien.
    const second = await synchroniser(racine);
    assert.equal(second.ecrit, false);
  });

  it("respecte hal-exclusions.json avec sa raison", async () => {
    const racine = racineTemporaire();
    const exclusions = join(racine, "exclusions.json");
    writeFileSync(
      exclusions,
      `${JSON.stringify([
        { halId: "hal-03000002", raison: "notice écartée pour le test" },
      ])}\n`,
    );
    const resultat = await synchroniser(racine, { exclusionsPath: exclusions });
    assert.equal(resultat.exclusions, 1);
    assert.equal(resultat.documents, 2);
    const manifeste = lireManifeste(racine);
    assert.equal(manifeste.exclusions_appliquees.length, 1);
    assert.ok(
      manifeste.documents_ecartes.some(
        (document) =>
          document.halId === "hal-03000002" && document.raison === "notice écartée pour le test",
      ),
    );
    assert.equal(
      documentsManifeste(manifeste).some((document) => document.slug === "hal-03000002"),
      false,
    );
  });

  it("compte en dry-run sans créer data/ ni télécharger de PDF", async () => {
    const racine = racineTemporaire();
    const resultat = await synchroniser(racine, {
      dryRun: true,
      fetchPdf: async () => {
        throw new Error("un dry-run ne télécharge aucun PDF");
      },
    });
    assert.equal(resultat.projection, true);
    assert.equal(resultat.ecrit, false);
    assert.equal(resultat.documents, 3);
    assert.equal(resultat.notices, 2);
    assert.equal(resultat.textes_integrals, 1);
    assert.equal(resultat.unites, null);
    assert.equal(existsSync(join(racine, "data")), false);
  });

  it("déclare un PDF illisible et ne produit aucune unité pour lui", async () => {
    const racine = racineTemporaire();
    const resultat = await synchroniser(racine, {
      extraireTexte: async () => {
        throw new Error("PDF sans texte (scanné ou vide)");
      },
    });
    assert.equal(resultat.nonRecuperes, 1);
    assert.equal(resultat.documents, 2);
    assert.equal(resultat.textes_integrals, 0);

    const manifeste = lireManifeste(racine);
    assert.equal(manifeste.non_recuperes.length, 1);
    assert.equal(manifeste.non_recuperes[0]?.halId, "hal-02068974");
    assert.match(manifeste.non_recuperes[0]?.raison ?? "", /PDF sans texte/);
    assert.equal(
      documentsManifeste(manifeste).some((document) => document.slug === "hal-02068974"),
      false,
    );
    assert.equal(manifeste.documents_par_type.articles.length, 0);
    const unites = readFileSync(
      join(racine, "data", "corpus", "hal", "unites.jsonl"),
      "utf8",
    );
    assert.equal(unites.includes("hal-02068974"), false);
  });

  it("refuse par la synchronisation un PDF dont le texte est illisible", async () => {
    const racine = racineTemporaire();
    const illisible =
      ":EEOC2EFC6 @4F>6?ED @77:4:6=D 2?E:BF6 56 AC:?4:A6 56 =2 4@>AOE6?46 OE2E:BF6 56 ?@E6 " +
      "3:6? 56 A2CE:4:2E:@? 2F 7@C>2E 56 =VE23=:DD6>6?E 56D 5@??6>6?E 56D 5@??6>6?E";
    const resultat = await synchroniser(racine, {
      extraireTexte: async () => illisible.repeat(20),
    });
    assert.equal(resultat.nonRecuperes, 1);
    assert.equal(resultat.textes_integrals, 0);
    const manifeste = lireManifeste(racine);
    assert.match(manifeste.non_recuperes[0]?.raison ?? "", /texte extrait illisible/);
    assert.equal(
      documentsManifeste(manifeste).some((document) => document.slug === "hal-02068974"),
      false,
    );
    assert.equal(
      readFileSync(join(racine, "data", "corpus", "hal", "unites.jsonl"), "utf8").includes(
        "hal-02068974",
      ),
      false,
    );
  });

  it("marque les passages HAL avec licence, auteurs et mention de doctrine", async () => {
    const racine = racineTemporaire();
    await synchroniser(racine);
    const mentions = mentionsDoctrine(racine, "hal");
    const notice = mentions.get("hal-03000002");
    assert.match(notice?.mention ?? "", /^notice de métadonnées · doctrine — opinion d'auteur/);
    assert.match(notice?.mention ?? "", /CC0 1\.0 · https:\/\/hal\.science\/hal-03000002$/);
    assert.deepEqual(notice?.auteurs, ["Denis Leroy"]);

    const article = mentions.get("hal-02068974");
    assert.equal(article?.licence, "CC BY 4.0");
    assert.match(article?.mention ?? "", /^extrait non modifié · doctrine — opinion d'auteur/);

    const passages = avecMarquageDoctrine(racine, [passageHal("hal-02068974")]);
    assert.equal(passages[0]?.marquage?.titre, article?.titre);
    assert.deepEqual(passages[0]?.marquage?.auteurs, ["Alice Durand", "Bruno Martin"]);
  });

  it("lève plutôt que de rendre un passage HAL sans marquage au manifeste", () => {
    const racine = racineTemporaire();
    const dossier = join(racine, "data", "corpus", "hal");
    mkdirSync(dossier, { recursive: true });
    writeFileSync(
      join(dossier, "manifest.json"),
      `${JSON.stringify({
        mention: "doctrine — opinion d'auteur, pas une source officielle",
        source: "Source : HAL — https://hal.science",
        licence: "CC0 1.0",
        licence_url: "https://creativecommons.org/publicdomain/zero/1.0/deed.fr",
        documents_par_type: { notices: [] },
      })}\n`,
    );
    assert.throws(
      () => avecMarquageDoctrine(racine, [passageHal("hal-absent")]),
      /Marquage de licence introuvable pour hal-absent/,
    );
  });
});

describe("lecture du descripteur et des PDF", () => {
  it("lit le descripteur et les exclusions déclarées", () => {
    const descripteur = lireDescripteurHal(DESCRIPTEUR);
    assert.equal(descripteur.corpus, "hal");
    assert.equal(descripteur.rows, 500);
    assert.deepEqual(lireExclusions(EXCLUSIONS), []);
    const invalide = join(racineTemporaire(), "exclusions.json");
    writeFileSync(invalide, `${JSON.stringify({ halId: "hal-1" })}\n`);
    assert.throws(() => lireExclusions(invalide), /tableau attendu/);
  });

  it("accepte le PDF de fixture et refuse un fichier qui n'en est pas un", async () => {
    const texte = await extraireTextePdf(PDF, "https://hal.science/hal-02068974/document");
    assert.ok(/\p{L}/u.test(texte));
    assert.ok(texte.length > 0);
    await assert.rejects(
      extraireTextePdf(new Uint8Array([1, 2, 3]), "https://hal.science/hal-x/document"),
      /n'est pas un PDF/,
    );
  });
});

describe("corpus HAL committé", () => {
  const dossier = join(RACINE, "data", "corpus", "hal");
  const manifeste = JSON.parse(
    readFileSync(join(dossier, "manifest.json"), "utf8"),
  ) as ManifesteHal;
  const unites = readFileSync(join(dossier, "unites.jsonl"), "utf8")
    .split("\n")
    .filter((ligne) => ligne.trim() !== "")
    .map((ligne) => JSON.parse(ligne) as Record<string, unknown>);

  it("garde ses comptes et la cohérence manifeste ↔ unités", () => {
    const documents = documentsManifeste(manifeste);
    assert.ok(manifeste.documents >= 2_629, `documents : ${manifeste.documents}`);
    assert.equal(manifeste.documents, documents.length);
    assert.ok(unites.length >= 6_729, `unités : ${unites.length}`);
    assert.equal(manifeste.unites, unites.length);
    const notices = unites.filter((unite) => unite.niveau === "notice").length;
    assert.equal(notices, manifeste.notices);
    // `fragments` dit les fragments, par document comme au total.
    const fragments = documentsManifeste(manifeste).reduce(
      (somme, document) => somme + document.fragments,
      0,
    );
    assert.equal(fragments, manifeste.fragments, `fragments par document : ${fragments}`);
    assert.ok(manifeste.textes_integrals >= 49, `textes : ${manifeste.textes_integrals}`);
    assert.equal(notices + manifeste.textes_integrals, manifeste.documents);
    assert.equal(
      manifeste.documents,
      manifeste.documents_par_type.notices.length +
        manifeste.documents_par_type.articles.length +
        manifeste.documents_par_type.ouvrages.length +
        manifeste.documents_par_type.chapitres.length,
    );
  });

  it("ne porte que des dépôts HAL datés, liés et sous licence ouverte ou CC0", () => {
    const refs = new Set<string>();
    for (const unite of unites) {
      assert.equal(unite.corpus, "hal");
      assert.equal(typeof unite.document, "string");
      assert.equal(unite.document, unite.numero);
      assert.equal(unite.statut, "Publié");
      assert.equal(unite.url, `https://hal.science/${String(unite.document)}`);
      assert.match(String(unite.date_acte), /^\d{4}-\d{2}-\d{2}$/);
      assert.ok(!refs.has(String(unite.ref)), `référence dupliquée : ${String(unite.ref)}`);
      refs.add(String(unite.ref));
    }
    for (const document of documentsManifeste(manifeste)) {
      if (document.type === "notices") {
        assert.equal(document.licence, "CC0 1.0", `${document.slug} : notice hors CC0`);
        assert.equal(
          document.licence_url,
          "https://creativecommons.org/publicdomain/zero/1.0/deed.fr",
        );
      } else {
        assert.ok(licenceOuverte(document.licence_url), `${document.slug} : ${document.licence}`);
      }
      assert.ok(Array.isArray(document.auteurs), `${document.slug} : auteurs absents`);
      assert.ok(document.themes.length > 0, `${document.slug} : aucune matière`);
      assert.equal(document.url, `https://hal.science/${document.slug}`);
    }
    // Chaque document retenu a son marquage au rendu, sans lever.
    const passage = passageHal(manifeste.documents_par_type.articles[0]!.slug);
    const [marque] = avecMarquageDoctrine(RACINE, [passage]);
    assert.match(marque?.marquage?.mention ?? "", /doctrine — opinion d'auteur, pas une source officielle/);
    assert.ok((marque?.marquage?.auteurs?.length ?? 0) > 0);
  });

  it("déclare les PDF refusés et les doublons écartés", () => {
    for (const nonRecupere of manifeste.non_recuperes) {
      assert.ok(nonRecupere.raison !== "", nonRecupere.halId);
      assert.equal(
        documentsManifeste(manifeste).some((document) => document.slug === nonRecupere.halId),
        false,
      );
    }
    assert.equal(manifeste.couverture.doublons, manifeste.doublons.length);
    assert.equal(
      manifeste.couverture.hors_matieres,
      manifeste.documents_ecartes.filter((document) => document.raison === "hors matières").length,
    );
  });
});
