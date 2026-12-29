import { strict as assert } from "node:assert";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import type { DepotHal, FetchHal, ReponseHal } from "../mcp/corpus/hal/client.ts";
import { noterLectures } from "../mcp/corpus/lectures.ts";
import { corpusDeLEntree, documentsDeLEntree } from "../mcp/corpus/veille.ts";
import { HOTES_PAR_SOURCE } from "../veille/hotes.ts";
import {
  debutFenetre,
  identifiant,
  passeHal,
  SOURCE_ID,
} from "../veille/sources/hal.ts";
import { assignThemes, readThemes, themesForEntry } from "../veille/themes.ts";
import { sourceLabel } from "../src/lib/sources.ts";
import { familleDeSource } from "../src/lib/familles.ts";

const ICI = fileURLToPath(new URL(".", import.meta.url));
const RACINE = join(ICI, "..");

const PASSE = new Date("2026-12-11T12:00:00.000Z");

const attendre = async (): Promise<void> => undefined;

/** Dépôt nouveau, retenu, avec revue, auteurs et résumé. */
const NOUVEAU: DepotHal = {
  halId_s: "hal-04000001",
  title_s: ["La protection des données personnelles à l'ère du numérique"],
  authFullName_s: ["Alice Durand", "Bruno Martin"],
  journalTitle_s: "Revue de droit et de technologie",
  producedDate_s: "2026-12-05",
  docType_s: "ART",
  keyword_s: ["RGPD", "protection des données"],
  abstract_s:
    "L'algorithme y est aussi discuté. " +
    "Cet article étudie la protection des données personnelles et le RGPD, " +
    "du point de vue des responsables du traitement et des personnes concernées. ".repeat(4),
};

/** Dépôt déjà au manifeste du corpus : aucune entrée. */
const CONNU: DepotHal = {
  halId_s: "hal-03000002",
  title_s: ["Vie privée et traceurs : une analyse"],
  producedDate_s: "2026-11-20",
  docType_s: "ART",
  keyword_s: ["cookies"],
};

/** Dépôt exclu par la revue : aucune entrée, et son ancienne entrée est retirée. */
const EXCLU: DepotHal = {
  halId_s: "hal-04000003",
  title_s: ["Un article écarté par la revue"],
  producedDate_s: "2026-12-04",
  docType_s: "ART",
  keyword_s: ["RGPD"],
};

/** Dépôt hors matières : aucune entrée. */
const HORS_MATIERES: DepotHal = {
  halId_s: "hal-04000004",
  title_s: ["Le régime des obligations romaines"],
  producedDate_s: "2026-12-03",
  docType_s: "ART",
  keyword_s: ["contrats"],
  abstract_s: "Étude de l'évolution des contrats sous la République.",
};

/** Dépôt d'une collection SHS (`halshs-…`) : le préfixe courant du corpus. */
const HAL_SHS: DepotHal = {
  halId_s: "halshs-05000001",
  title_s: ["La protection des données personnelles en droit comparé"],
  authFullName_s: ["Élise Moreau"],
  journalTitle_s: "Revue de droit comparé",
  producedDate_s: "2026-12-06",
  docType_s: "ART",
  keyword_s: ["RGPD"],
  abstract_s: "Une comparaison des régimes européens de protection des données.",
};

/** Chapitre d'ouvrage nouveau, sans revue : l'ouvrage remplace la revue au résumé. */
const CHAPITRE: DepotHal = {
  halId_s: "hal-04000005",
  title_s: ["La régulation des plateformes en ligne"],
  authFullName_s: ["Claire Petit"],
  bookTitle_s: "Mélanges de droit du numérique",
  producedDate_s: "2026-12",
  docType_s: "COUV",
  keyword_s: ["DSA"],
  abstract_s: "Une analyse du Digital Services Act.",
};

/** Deux versions liées du même article : une seule entrée. */
const DOUBLON_RETENU: DepotHal = {
  halId_s: "hal-04000006",
  title_s: ["Intelligence artificielle et responsabilité"],
  authFullName_s: ["Denis Leroy"],
  journalTitle_s: "Revue de l'IA",
  producedDate_s: "2026-12-02",
  docType_s: "ART",
  keyword_s: ["AI Act"],
  abstract_s: "Les régimes de responsabilité applicables aux systèmes d'intelligence artificielle.",
};

const DOUBLON: DepotHal = {
  ...DOUBLON_RETENU,
  halId_s: "hal-04000007",
  journalTitle_s: undefined,
  producedDate_s: "2026-12-02",
};

const DEPOTS = [NOUVEAU, CONNU, EXCLU, HORS_MATIERES, CHAPITRE, HAL_SHS, DOUBLON_RETENU, DOUBLON];

const racines: string[] = [];
after(() => {
  for (const racine of racines) rmSync(racine, { recursive: true, force: true });
});

function racineTemporaire(): string {
  const racine = mkdtempSync(join(tmpdir(), "hal-veille-"));
  racines.push(racine);
  return racine;
}

/** Réponse de HAL à la forme réelle : `response` et curseur à la racine. */
function reponseJson(docs: DepotHal[]): {
  ok: boolean;
  status: number;
  text(): Promise<string>;
} {
  const valeur: Omit<ReponseHal, "nextCursorMark"> = { numFound: docs.length, docs };
  return {
    ok: true,
    status: 200,
    async text() {
      return JSON.stringify({ response: valeur, nextCursorMark: "*" });
    },
  };
}

type Serveur = { fetchHal: FetchHal; urls: string[] };

/** Sert les mêmes dépôts à chaque requête et retient les URL demandées. */
function serveur(docs: DepotHal[] = DEPOTS): Serveur {
  const urls: string[] = [];
  return {
    urls,
    fetchHal: async (url) => {
      urls.push(url);
      return reponseJson(docs);
    },
  };
}

function ecrireManifeste(racine: string): string {
  const dossier = join(racine, "data", "corpus", "hal");
  mkdirSync(dossier, { recursive: true });
  const chemin = join(dossier, "manifest.json");
  writeFileSync(
    chemin,
    `${JSON.stringify(
      {
        corpus: "hal",
        documents_par_type: {
          notices: [{ slug: "hal-03000002", titre: "Vie privée et traceurs : une analyse" }],
          articles: [],
          ouvrages: [],
          chapitres: [],
        },
        doublons: [],
        documents_ecartes: [],
        non_recuperes: [],
      },
      null,
      2,
    )}\n`,
  );
  return chemin;
}

function ecrireExclusions(racine: string): string {
  const dossier = join(racine, "mcp", "corpus", "hal");
  mkdirSync(dossier, { recursive: true });
  const chemin = join(dossier, "hal-exclusions.json");
  writeFileSync(
    chemin,
    `${JSON.stringify([{ halId: "hal-04000003", raison: "hors sujet à la revue" }], null, 2)}\n`,
  );
  return chemin;
}

/** Entrée déjà écrite d'un dépôt, à la forme du contrat de `data/entries/`. */
function ecrireEntree(racine: string, source: string, document: string, id = identifiant(document)): string {
  const chemin = join(racine, "data", "entries", "2026", "12", `${id}.json`);
  mkdirSync(join(racine, "data", "entries", "2026", "12"), { recursive: true });
  writeFileSync(
    chemin,
    `${JSON.stringify({
      id,
      title: "Entrée de test",
      officialTitle: "Entrée de test",
      url: "https://hal.science/hal-04000003",
      publishedAt: "2026-12-04T12:00:00.000Z",
      summary: null,
      references: [],
      themes: ["donnees-personnelles"],
      source,
      document,
    })}\n`,
  );
  return chemin;
}

async function passe(racine: string, serveurHal: Serveur, options: Record<string, unknown> = {}) {
  return passeHal({
    rootDir: racine,
    fetchHal: serveurHal.fetchHal,
    attendre,
    pauseEntreMs: 0,
    maintenant: PASSE,
    manifestePath: ecrireManifeste(racine),
    exclusionsPath: ecrireExclusions(racine),
    ...options,
  });
}

describe("veille HAL", () => {
  it("produit une entrée par dépôt nouveau, et ignore connus, exclus et hors matières", async () => {
    const racine = racineTemporaire();
    const serveurHal = serveur();
    const resultat = await passe(racine, serveurHal);

    assert.deepEqual(
      resultat.entries.map((entry) => entry.document).sort(),
      ["hal-04000001", "hal-04000005", "hal-04000006", "halshs-05000001"],
    );
    assert.ok(resultat.entries.every((entry) => entry.source === SOURCE_ID));
    assert.ok(resultat.notes[0]?.includes("4 nouvelle(s) entrée(s)"), resultat.notes[0]);
    assert.ok(resultat.notes[0]?.includes("1 déjà au manifeste"), resultat.notes[0]);
    assert.ok(resultat.notes[0]?.includes("1 exclu(s)"), resultat.notes[0]);
    assert.ok(resultat.notes[0]?.includes("1 hors matières"), resultat.notes[0]);
    assert.ok(resultat.notes[0]?.includes("1 doublon(s)"), resultat.notes[0]);
  });

  it("borne la requête aux dépôts récents et reprend depuis la dernière passe", async () => {
    const racine = racineTemporaire();
    const serveurHal = serveur();
    await passe(racine, serveurHal, { derniereLecture: null });
    assert.ok(serveurHal.urls.length > 0);
    for (const url of serveurHal.urls) {
      assert.equal(
        new URL(url).searchParams.getAll("fq").at(-1),
        "submittedDate_tdate:[2026-11-11T00:00:00Z TO NOW]",
      );
    }

    const serveurRecent = serveur();
    noterLectures(racine, [SOURCE_ID], "2026-12-09");
    await passe(racine, serveurRecent);
    assert.equal(
      new URL(serveurRecent.urls[0] ?? "").searchParams.getAll("fq").at(-1),
      "submittedDate_tdate:[2026-12-09T00:00:00Z TO NOW]",
    );
    assert.equal(debutFenetre("2026-12-11", "2026-10-01"), "2026-11-11");
    assert.equal(debutFenetre("2026-12-11", "2026-12-09"), "2026-12-09");
  });

  it("écrit l'entrée au contrat : titre, lien, date de production, résumé et matières", async () => {
    const racine = racineTemporaire();
    const resultat = await passe(racine, serveur());
    const entree = resultat.entries.find((entry) => entry.document === "hal-04000001");
    assert.ok(entree !== undefined);
    assert.equal(entree.id, identifiant("hal-04000001"));
    assert.equal(entree.title, "La protection des données personnelles à l'ère du numérique");
    assert.equal(entree.officialTitle, entree.title);
    assert.equal(entree.url, "https://hal.science/hal-04000001");
    assert.equal(entree.publishedAt, "2026-12-05T12:00:00.000Z");
    assert.equal(entree.type, "ART");
    assert.equal(entree.motif, "nouveau");
    assert.deepEqual(entree.references, []);
    assert.deepEqual(entree.themes, ["donnees-personnelles"]);
    assert.ok(entree.summary?.startsWith("Alice Durand, Bruno Martin — Revue de droit et de technologie"));
    assert.ok((entree.summary ?? "").length <= 200);
    assert.ok(entree.summary?.endsWith("…"));
  });

  it("garde les matières de termes.json après le rattachement générique de la passe", async () => {
    const racine = racineTemporaire();
    const resultat = await passe(racine, serveur());
    const catalogue = readThemes(RACINE);
    const entree = resultat.entries.find((candidate) => candidate.document === "hal-04000001");
    assert.ok(entree !== undefined);

    const [ecrite] = assignThemes([entree], catalogue);
    assert.deepEqual(ecrite?.themes, ["donnees-personnelles"]);

    // Contre-épreuve : la même entrée sous une autre source recevrait `ia` du
    // seul mot « algorithme », ce que la règle propre à HAL empêche.
    const generique = { ...entree, source: "cnil" };
    assert.ok(themesForEntry(generique, catalogue).includes("ia"));
  });

  it("remplace la revue par l'ouvrage et accepte une date de production au mois", async () => {
    const racine = racineTemporaire();
    const resultat = await passe(racine, serveur());
    const entree = resultat.entries.find((entry) => entry.document === "hal-04000005");
    assert.ok(entree !== undefined);
    assert.equal(entree.type, "COUV");
    assert.equal(entree.publishedAt, "2026-12-01T12:00:00.000Z");
    assert.ok(entree.summary?.startsWith("Claire Petit — Mélanges de droit du numérique"));
    assert.deepEqual(entree.themes, ["plateformes"]);
  });

  it("liste les nouvelles entrées pour la revue, avec halId, titre et matières", async () => {
    const racine = racineTemporaire();
    const resultat = await passe(racine, serveur());
    assert.ok(
      resultat.notes.includes(
        "hal : à revoir — hal-04000001 — La protection des données personnelles à l'ère du numérique — " +
          "matières : donnees-personnelles",
      ),
      resultat.notes.join("\n"),
    );
  });

  it("retire l'entrée d'un dépôt exclu", async () => {
    const racine = racineTemporaire();
    const exclue = ecrireEntree(racine, "hal", "hal-04000003");
    const resultat = await passe(racine, serveur());
    assert.equal(
      resultat.entries.some((entry) => entry.document === "hal-04000003"),
      false,
    );
    assert.ok(resultat.notes[0]?.includes("1 entrée(s) retirée(s)"), resultat.notes[0]);
    assert.throws(() => readFileSync(exclue, "utf8"), /ENOENT/);
  });

  it("ne retire jamais l'entrée d'une autre source portant le même identifiant", async () => {
    const racine = racineTemporaire();
    const autre = ecrireEntree(racine, "cnil", "hal-04000003");
    const resultat = await passe(racine, serveur());
    assert.ok(resultat.notes[0]?.includes("0 entrée(s) retirée(s)"), resultat.notes[0]);
    assert.equal(
      (JSON.parse(readFileSync(autre, "utf8")) as { source: string }).source,
      "cnil",
    );
  });
});

describe("raccord de la veille HAL au corpus et au site", () => {
  it("raccorde l'entrée au corpus hal et à son document", () => {
    assert.equal(corpusDeLEntree({ source: "hal", document: "hal-04000001" }), "hal");
    assert.deepEqual(
      documentsDeLEntree(
        { source: "hal", id: "x", url: "https://hal.science/hal-04000001", document: "hal-04000001" },
        new Map(),
      ),
      ["hal-04000001"],
    );
    assert.deepEqual(
      documentsDeLEntree(
        {
          source: "hal",
          id: "x",
          url: "https://hal.science/halshs-05000001",
          document: "halshs-05000001",
        },
        new Map(),
      ),
      ["halshs-05000001"],
    );
    assert.deepEqual(
      documentsDeLEntree(
        { source: "hal", id: "x", url: "https://hal.science/x", document: "notice" },
        new Map(),
      ),
      [],
    );
  });

  it("affiche « Doctrine (HAL) », dans la famille des sources non officielles", () => {
    assert.equal(sourceLabel("hal"), "Doctrine (HAL)");
    assert.equal(HOTES_PAR_SOURCE.hal, "hal.science");
    assert.equal(familleDeSource("hal").id, "autre");
    assert.equal(familleDeSource("hal").classePastille, "bg-encre-douce");
  });
});
