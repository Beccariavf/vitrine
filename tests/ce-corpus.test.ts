import { strict as assert } from "node:assert";
import { createReadStream, existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { ReadableStream as WebReadableStream } from "node:stream/web";
import { describe, it } from "node:test";
import { lireEntreesJade } from "../mcp/corpus/ce/archive.ts";
import type { EntreeJade } from "../mcp/corpus/ce/archive.ts";
import {
  classerDecision,
  parseDecisionJade,
  unitesJade,
  validerUnites,
} from "../mcp/corpus/ce/parse.ts";
import type { DescripteurCe } from "../mcp/corpus/ce/parse.ts";
import {
  incrementsApres,
  listerArchives,
  motifVersExpression,
  syncCe,
  telechargerArchive,
} from "../mcp/corpus/ce/sync.ts";
import type { ManifesteCe } from "../mcp/corpus/ce/sync.ts";
import type { Unite } from "../mcp/corpus/parse.ts";

const FIXTURE = fileURLToPath(new URL("./fixtures/ce/jade.tar.gz", import.meta.url));
/** Incrément : ajoute CETATEXT000000000008 et supprime CETATEXT000000000004. */
const INCREMENT = fileURLToPath(
  new URL("./fixtures/ce/JADE_20990101-120000.tar.gz", import.meta.url),
);
const DESCRIPTEUR = JSON.parse(
  readFileSync(new URL("../mcp/corpus/ce/descripteur.json", import.meta.url), "utf8"),
) as DescripteurCe;
const DATE = "2026-11-09";

async function entrees(): Promise<EntreeJade[]> {
  const lues: EntreeJade[] = [];
  for await (const entree of lireEntreesJade(createReadStream(FIXTURE), {
    nomArchive: "jade.tar.gz",
  })) {
    lues.push(entree);
  }
  return lues;
}

function decisionParId(lues: EntreeJade[], id: string) {
  const entree = lues.find((element) => element.nom.endsWith(`${id}.xml`));
  assert.ok(entree, `entrée ${id} absente du fixture`);
  return parseDecisionJade(entree.donnees.toString("utf8"), entree.nom);
}

function racineTemporaire(): string {
  return mkdtempSync(join(tmpdir(), "ce-corpus-"));
}

describe("la lecture de l'archive JADE", () => {
  it("rend les XML des fonds publie et inedit, dans l'ordre du tar", async () => {
    const lues = await entrees();

    assert.equal(lues.length, 7);
    for (const entree of lues) {
      assert.match(entree.nom, /^jade\/global\/(?:publie|inedit)\/.+\.xml$/);
      assert.equal(entree.donnees.subarray(0, 5).toString("utf8"), "<?xml");
    }
    assert.deepEqual(
      lues.reduce<Record<string, number>>((comptes, entree) => {
        comptes[entree.fonds] = (comptes[entree.fonds] ?? 0) + 1;
        return comptes;
      }, {}),
      { publie: 6, inedit: 1 },
    );
    assert.equal(
      lues.some((entree) => entree.nom.includes("autre")),
      false,
      "un autre fonds ne doit pas être lu",
    );
  });

  it("lit une décision inédite au recueil et la retient", async () => {
    const lues = await entrees();
    const inedit = lues.find((entree) => entree.fonds === "inedit");

    assert.ok(inedit);
    assert.match(inedit.nom, /^jade\/global\/inedit\/.+CETATEXT000000000007\.xml$/);
    const decision = decisionParId(lues, "CETATEXT000000000007");
    assert.equal(decision.juridiction, "Conseil d'État");
    assert.equal(decision.date, "2016-07-01");
    assert.equal(classerDecision(decision, DESCRIPTEUR).retenue, true);
  });

  it("refuse une entrée plus grosse que le plafond en la nommant", async () => {
    await assert.rejects(
      async () => {
        for await (const _ of lireEntreesJade(createReadStream(FIXTURE), {
          nomArchive: "jade.tar.gz",
          maxOctets: 100,
        })) {
          // La première entrée XML dépasse déjà 100 octets.
        }
      },
      /Entrée jade\/global\/(?:publie|inedit)\/.*\.xml refusée.*plafond de 100 octets/,
    );
  });

  it("nomme l'archive quand le gzip est corrompu", async () => {
    const racine = racineTemporaire();
    try {
      const chemin = join(racine, "corrompue.tar.gz");
      const { writeFileSync } = await import("node:fs");
      writeFileSync(chemin, "ceci n'est pas du gzip");
      await assert.rejects(
        async () => {
          for await (const _ of lireEntreesJade(createReadStream(chemin), {
            nomArchive: "corrompue.tar.gz",
          })) {
            // Rien : la lecture doit lever.
          }
        },
        /Archive corrompue\.tar\.gz illisible \(gzip corrompu\)/,
      );
    } finally {
      rmSync(racine, { recursive: true, force: true });
    }
  });
});

describe("le filtrage des décisions JADE", () => {
  it("lit les métadonnées et les paragraphes d'une décision", async () => {
    const decision = decisionParId(await entrees(), "CETATEXT000007422412");

    assert.equal(decision.id, "CETATEXT000007422412");
    assert.equal(decision.date, "2016-03-10");
    assert.equal(decision.juridiction, "Conseil d'État");
    assert.equal(decision.numero, "387654");
    assert.equal(decision.solution, "Rejet");
    assert.equal(decision.publiRecueil, "Oui");
    assert.equal(decision.paragraphes.length, 4);
    assert.match(decision.paragraphes[0] ?? "", /protection des données/);
  });

  it("classe chaque décision par son premier motif d'écart", async () => {
    const lues = await entrees();
    const cas: [string, string][] = [
      ["CETATEXT000007422412", "retenue"],
      ["CETATEXT000000000002", "sans_mot_cle"],
      ["CETATEXT000000000003", "autre_juridiction"],
      ["CETATEXT000000000004", "retenue"],
      ["CETATEXT000000000005", "texte_vide"],
      ["CETATEXT000000000006", "date_invalide"],
    ];

    for (const [id, attendu] of cas) {
      const verdict = classerDecision(decisionParId(lues, id), DESCRIPTEUR);
      if (attendu === "retenue") {
        assert.equal(verdict.retenue, true, id);
      } else {
        assert.equal(verdict.retenue, false, id);
        if (!verdict.retenue) assert.equal(verdict.motif, attendu, id);
      }
    }
  });

  it("retient une décision pertinente de 2005, sans borne de date", async () => {
    const lues = await entrees();
    const fonciere = decisionParId(lues, "CETATEXT000000000004");

    assert.equal(fonciere.date, "2013-12-31");
    assert.equal(classerDecision(fonciere, DESCRIPTEUR).retenue, true);
    assert.equal(
      classerDecision({ ...fonciere, date: "2005-03-15" }, DESCRIPTEUR).retenue,
      true,
    );
  });

  it("unit le filtre historique et le filtre élargi sans rien retirer", async () => {
    const lues = await entrees();
    const historique = decisionParId(lues, "CETATEXT000007422412");
    const verdictHistorique = classerDecision(historique, DESCRIPTEUR);
    assert.equal(verdictHistorique.retenue, true);
    if (verdictHistorique.retenue) assert.equal(verdictHistorique.historique, true);

    const base = decisionParId(lues, "CETATEXT000000000002");
    const elargie = {
      ...base,
      paragraphes: [
        "Aux termes de l'article L. 321-1 du code des relations entre le public et " +
          "l'administration, la réutilisation des informations publiques est possible.",
      ],
    };
    const verdictElargi = classerDecision(elargie, DESCRIPTEUR);
    assert.equal(verdictElargi.retenue, true);
    if (verdictElargi.retenue) {
      assert.equal(verdictElargi.historique, false);
      assert.deepEqual(
        verdictElargi.criteres.map((critere) => critere.cle),
        ["crpa-livre-iii", "reutilisation-informations-publiques"],
      );
    }

    const generique = {
      ...base,
      paragraphes: [
        "Le document a été versé au dossier et les données du litige sont contestées.",
      ],
    };
    assert.deepEqual(classerDecision(generique, DESCRIPTEUR), {
      retenue: false,
      motif: "sans_mot_cle",
    });
  });

  it("reconnaît le Conseil d'État et écarte les autres juridictions", async () => {
    const lues = await entrees();
    const ce = decisionParId(lues, "CETATEXT000007422412");
    const caa = decisionParId(lues, "CETATEXT000000000003");

    assert.equal(classerDecision(ce, DESCRIPTEUR).retenue, true);
    const verdict = classerDecision(caa, DESCRIPTEUR);
    assert.equal(verdict.retenue, false);
    if (!verdict.retenue) assert.equal(verdict.motif, "autre_juridiction");
  });

  it("produit des fragments adressables avec numéro et URL Légifrance", async () => {
    const decision = decisionParId(await entrees(), "CETATEXT000007422412");
    const unites = unitesJade(decision, DESCRIPTEUR);

    assert.equal(unites.length, 2);
    assert.deepEqual(
      unites.map((unite) => unite.ref),
      ["CETATEXT000007422412#f0", "CETATEXT000007422412#f1"],
    );
    for (const unite of unites) {
      assert.equal(unite.document, "CETATEXT000007422412");
      assert.equal(unite.corpus, "ce");
      assert.equal(unite.niveau, "fragment");
      assert.equal(unite.numero, "387654");
      assert.equal(unite.date_acte, "2016-03-10");
      assert.equal(unite.statut, "Publié au recueil · Rejet");
      assert.equal(unite.url, "https://www.legifrance.gouv.fr/ceta/id/CETATEXT000007422412");
      assert.ok(unite.texte.length >= 600 && unite.texte.length <= 1200, unite.ref);
      assert.equal(unite.texte.includes("<"), false);
    }
  });

  it("nomme un inédit sans solution comme inédit, jamais comme publié", async () => {
    const decision = decisionParId(await entrees(), "CETATEXT000000000007");
    const unites = unitesJade(decision, DESCRIPTEUR, "inedit");

    assert.equal(decision.solution, "");
    assert.ok(unites.length > 0);
    assert.ok(unites.every((unite) => unite.statut === "Inédit au recueil"));
    assert.equal(
      unites.some((unite) => unite.statut.includes("Publié")),
      false,
    );
  });
});

describe("la synchronisation du corpus CE", () => {
  it("écrit l'état, le corpus et le manifeste après filtrage", async () => {
    const racine = racineTemporaire();
    try {
      const resultat = await syncCe({ rootDir: racine, archive: FIXTURE, date: DATE });

      assert.equal(resultat.ignore, false);
      assert.equal(resultat.ecrit, true);
      assert.equal(resultat.documentsLus, 7);
      assert.equal(resultat.decisionsCe, 5);
      assert.equal(resultat.documents, 3);
      assert.equal(resultat.fragments, 4);
      assert.equal(resultat.doublons, 0);
      assert.deepEqual(resultat.ecartes, {
        autre_juridiction: 1,
        date_invalide: 1,
        sans_mot_cle: 1,
        texte_vide: 1,
      });

      const unites = readFileSync(join(racine, "data", "corpus", "ce", "unites.jsonl"), "utf8")
        .split("\n")
        .filter((ligne) => ligne !== "")
        .map((ligne) => JSON.parse(ligne) as Unite);
      assert.equal(unites.length, 4);
      assert.deepEqual(
        [...new Set(unites.map((unite) => unite.document))].sort(),
        [
          "CETATEXT000000000004",
          "CETATEXT000000000007",
          "CETATEXT000007422412",
        ],
      );

      const manifeste = JSON.parse(
        readFileSync(join(racine, "data", "corpus", "ce", "manifest.json"), "utf8"),
      ) as ManifesteCe;
      assert.equal(manifeste.archive, "jade.tar.gz");
      assert.equal(manifeste.date_extraction, DATE);
      assert.equal("date_min" in manifeste, false, "aucune borne au manifeste");
      assert.equal(manifeste.documents_lus, 7);
      assert.equal(manifeste.decisions_ce, 5);
      assert.equal(manifeste.documents, 3);
      assert.equal(manifeste.fragments, 4);
      assert.equal(manifeste.doublons, 0);
      assert.deepEqual(manifeste.ecartes, resultat.ecartes);
      assert.equal(manifeste.couverture.source, "DILA — JADE (OPENDATA), fonds publie et inedit");
      assert.equal(manifeste.couverture.periode.date_min, "2013-12-31");
      assert.equal(manifeste.couverture.periode.date_max, "2016-07-01");
      assert.deepEqual(manifeste.couverture.exclusions.juridictions, DESCRIPTEUR.juridictions_exclues);
      assert.equal(manifeste.couverture.fonds.publie.documents_lus, 6);
      assert.equal(manifeste.couverture.fonds.publie.documents, 2);
      assert.equal(manifeste.couverture.fonds.publie.fragments, 3);
      assert.equal(manifeste.couverture.fonds.publie.doublons, 0);
      assert.equal(manifeste.couverture.fonds.inedit.documents_lus, 1);
      assert.equal(manifeste.couverture.fonds.inedit.documents, 1);
      assert.equal(manifeste.couverture.fonds.inedit.fragments, 1);
      assert.equal(manifeste.couverture.fonds.inedit.doublons, 0);
      assert.equal(manifeste.licence, "Licence Ouverte 2.0 (Etalab)");
      assert.deepEqual(manifeste.couverture.filtre.historique.mots_cles, DESCRIPTEUR.mots_cles);
      assert.deepEqual(
        manifeste.couverture.filtre.elargi.criteres.map((critere) => critere.cle),
        (DESCRIPTEUR.criteres_elargis ?? []).map((critere) => critere.cle),
        "le manifeste déclare le filtre élargi du descripteur",
      );
      assert.match(manifeste.couverture.filtre.union, /ou/);
      assert.deepEqual(manifeste.couverture.filtre.ajouts_par_critere, {});

      const etat = JSON.parse(
        readFileSync(join(racine, "data", "corpus", "ce", "etat.json"), "utf8"),
      ) as Record<string, unknown>;
      assert.equal(etat.archive, "jade.tar.gz");
      assert.equal("date_min" in etat, false);
      assert.match(String(etat.sha256), /^[0-9a-f]{64}$/);
      assert.match(String(etat.filtre_sha256), /^[0-9a-f]{64}$/);
    } finally {
      rmSync(racine, { recursive: true, force: true });
    }
  });

  it("ne relit et ne réécrit rien quand l'archive et l'empreinte sont identiques", async () => {
    const racine = racineTemporaire();
    try {
      await syncCe({ rootDir: racine, archive: FIXTURE, date: DATE });
      const chemins = [
        join(racine, "data", "corpus", "ce", "unites.jsonl"),
        join(racine, "data", "corpus", "ce", "manifest.json"),
        join(racine, "data", "corpus", "ce", "etat.json"),
      ];
      const avant = chemins.map((chemin) => statSync(chemin).mtimeMs);

      const second = await syncCe({ rootDir: racine, archive: FIXTURE, date: DATE });

      assert.equal(second.ignore, true);
      assert.equal(second.ecrit, false);
      assert.equal(second.documents, 3);
      assert.equal(second.fragments, 4);
      assert.deepEqual(
        chemins.map((chemin) => statSync(chemin).mtimeMs),
        avant,
        "aucun fichier ne doit être réécrit",
      );
    } finally {
      rmSync(racine, { recursive: true, force: true });
    }
  });

  it("relit l'archive quand l'empreinte du filtre change", async () => {
    const racine = racineTemporaire();
    try {
      await syncCe({ rootDir: racine, archive: FIXTURE, date: DATE });
      const descripteur = join(racine, "descripteur.json");
      writeFileSync(
        descripteur,
        JSON.stringify({ ...DESCRIPTEUR, titre: `${DESCRIPTEUR.titre} (relu)` }),
        "utf8",
      );

      const second = await syncCe({
        rootDir: racine,
        archive: FIXTURE,
        date: DATE,
        descripteurPath: descripteur,
      });

      assert.equal(second.ignore, false, "un filtre différent force la relecture");
      assert.equal(second.documentsLus, 7);
    } finally {
      rmSync(racine, { recursive: true, force: true });
    }
  });

  it("rejoue un incrément : ajoute ses décisions et applique ses suppressions", async () => {
    const racine = racineTemporaire();
    try {
      const resultat = await syncCe({
        rootDir: racine,
        archive: FIXTURE,
        increments: [INCREMENT],
        date: DATE,
      });

      assert.deepEqual(resultat.increments, ["JADE_20990101-120000.tar.gz"]);
      assert.equal(resultat.supprimees, 1);
      assert.equal(resultat.documentsLus, 8);
      assert.equal(resultat.parFonds.publie.supprimees, 1, "comptée dans le fonds de la décision retirée");
      assert.equal(resultat.documents, 3);
      assert.equal(resultat.parFonds.inedit.documents, 2);
      assert.equal(resultat.parFonds.publie.documents, 1);

      const documents = new Set(
        readFileSync(join(racine, "data", "corpus", "ce", "unites.jsonl"), "utf8")
          .split("\n")
          .filter((ligne) => ligne !== "")
          .map((ligne) => (JSON.parse(ligne) as Unite).document),
      );
      assert.equal(documents.has("CETATEXT000000000008"), true, "décision de l'incrément ajoutée");
      assert.equal(documents.has("CETATEXT000000000004"), false, "décision supprimée retirée");

      const manifeste = JSON.parse(
        readFileSync(join(racine, "data", "corpus", "ce", "manifest.json"), "utf8"),
      ) as ManifesteCe;
      assert.deepEqual(manifeste.couverture.increments, ["JADE_20990101-120000.tar.gz"]);
      assert.equal(manifeste.supprimees, 1);
      assert.equal(manifeste.couverture.periode.date_max, "2099-01-02");

      const second = await syncCe({
        rootDir: racine,
        archive: FIXTURE,
        increments: [INCREMENT],
        date: DATE,
      });
      assert.equal(second.ignore, true, "mêmes archive et incréments : rien relu");

      const sansIncrement = await syncCe({ rootDir: racine, archive: FIXTURE, date: DATE });
      assert.equal(sansIncrement.ignore, false, "une liste d'incréments changée force la relecture");
    } finally {
      rmSync(racine, { recursive: true, force: true });
    }
  });

  it("ne crée aucun fichier en dry-run", async () => {
    const racine = racineTemporaire();
    try {
      const resultat = await syncCe({
        rootDir: racine,
        archive: FIXTURE,
        date: DATE,
        dryRun: true,
      });

      assert.equal(resultat.ecrit, false);
      assert.equal(resultat.documents, 3);
      assert.equal(existsSync(join(racine, "data")), false);
    } finally {
      rmSync(racine, { recursive: true, force: true });
    }
  });

  it("le corpus commité porte les comptes de son manifeste", () => {
    const racine = fileURLToPath(new URL("..", import.meta.url));
    const manifeste = JSON.parse(
      readFileSync(join(racine, "data", "corpus", "ce", "manifest.json"), "utf8"),
    ) as ManifesteCe;
    const unites = readFileSync(join(racine, "data", "corpus", "ce", "unites.jsonl"), "utf8")
      .split("\n")
      .filter((ligne) => ligne !== "")
      .map((ligne) => JSON.parse(ligne) as Unite);

    assert.equal(unites.length, manifeste.fragments);
    assert.equal(new Set(unites.map((unite) => unite.document)).size, manifeste.documents);
    assert.equal(
      Object.values(manifeste.ecartes).reduce((total, compte) => total + compte, 0) +
        manifeste.documents +
        manifeste.doublons +
        (manifeste.remplacees ?? 0) +
        (manifeste.supprimees ?? 0),
      manifeste.documents_lus,
    );
    for (const [fonds, compte] of Object.entries(manifeste.couverture.fonds)) {
      assert.equal(
        Object.values(compte.ecartes).reduce((total, nombre) => total + nombre, 0) +
          compte.documents +
          compte.doublons +
          (compte.remplacees ?? 0) +
          (compte.supprimees ?? 0),
        compte.documents_lus,
        fonds,
      );
    }
    assert.doesNotThrow(() => validerUnites(unites));
  });

  it("refuse une référence dupliquée, une date non ISO ou un texte vide", () => {
    const base: Unite = {
      ref: "CETATEXT000000000001#f0",
      document: "CETATEXT000000000001",
      corpus: "ce",
      niveau: "fragment",
      numero: "1",
      chemin: "Conseil d'État > Décision 1",
      texte: "Un texte.",
      date_acte: "2016-01-01",
      date_debut: "2016-01-01",
      date_fin: null,
      statut: "Rejet",
      url: "https://www.legifrance.gouv.fr/ceta/id/CETATEXT000000000001",
    };

    assert.doesNotThrow(() => validerUnites([base]));
    assert.throws(() => validerUnites([base, { ...base }]), /référence dupliquée/);
    assert.throws(() => validerUnites([{ ...base, date_acte: "01/01/2016" }]), /date non ISO/);
    assert.throws(() => validerUnites([{ ...base, texte: "  " }]), /texte vide/);
  });
});

describe("la liste et le téléchargement JADE", () => {
  it("choisit l'archive la plus récente et ignore les autres fonds", async () => {
    const html = [
      '<a href="Freemium_jade_global_20261001-120000.tar.gz">vieux</a>',
      '<a href="Freemium_jade_global_20261108-140000.tar.gz">récent</a>',
      '<a href="Freemium_jade_inc_20261109-000000.tar.gz">incrément</a>',
    ].join("");
    const liste = await listerArchives(
      "https://echanges.dila.gouv.fr/OPENDATA/JADE/",
      "Freemium_jade_global_*.tar.gz",
      async () => ({ ok: true, status: 200, text: async () => html }),
    );

    assert.deepEqual(liste, [
      "Freemium_jade_global_20261001-120000.tar.gz",
      "Freemium_jade_global_20261108-140000.tar.gz",
    ]);
    assert.equal(liste.at(-1), "Freemium_jade_global_20261108-140000.tar.gz");
    assert.equal(
      motifVersExpression("Freemium_jade_global_*.tar.gz").test(
        "Freemium_jade_global_20261108-140000.tar.gz",
      ),
      true,
    );
  });

  it("ne garde que les incréments publiés après l'archive globale, dans l'ordre", () => {
    assert.deepEqual(
      incrementsApres(
        [
          "JADE_20261216-221227.tar.gz",
          "JADE_20261107-220000.tar.gz",
          "JADE_20261108-140000.tar.gz",
          "JADE_20261113-215108.tar.gz",
        ],
        "Freemium_jade_global_20261108-140000.tar.gz",
      ),
      ["JADE_20261113-215108.tar.gz", "JADE_20261216-221227.tar.gz"],
    );
    assert.equal(
      motifVersExpression("JADE_*.tar.gz").test("Freemium_jade_global_20261108-140000.tar.gz"),
      false,
      "le motif des incréments ne prend pas l'archive globale",
    );
  });

  it("télécharge par fichier temporaire puis renommage", async () => {
    const racine = racineTemporaire();
    try {
      const chemin = join(racine, "archive.tar.gz");
      const octets = new TextEncoder().encode("contenu binaire");
      await telechargerArchive("https://example.test/archive.tar.gz", chemin, async () => ({
        ok: true,
        status: 200,
        body: new WebReadableStream<Uint8Array>({
          start(controleur) {
            controleur.enqueue(octets);
            controleur.close();
          },
        }),
      }));

      assert.equal(readFileSync(chemin, "utf8"), "contenu binaire");
      assert.equal(existsSync(`${chemin}.tmp`), false);
    } finally {
      rmSync(racine, { recursive: true, force: true });
    }
  });
});
