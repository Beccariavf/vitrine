import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { lireDescripteurs } from "../mcp/corpus/build.ts";
import { parseDonnees } from "../mcp/corpus/donnees/parse.ts";
import type { Descripteur, Unite } from "../mcp/corpus/parse.ts";
import { getArticle } from "../mcp/tools.ts";
import { actesSuivis } from "../veille/sources/eurlex.ts";

const ROOT = fileURLToPath(new URL("..", import.meta.url));

/** Captures CELLAR françaises du paquet e-evidence, relues hors ligne. */
const REGLEMENT = readFileSync(
  new URL("./fixtures/eurlex/police-eevidence-reglement.xhtml", import.meta.url),
  "utf8",
);
const DIRECTIVE = readFileSync(
  new URL("./fixtures/eurlex/police-eevidence-directive.xhtml", import.meta.url),
  "utf8",
);

function descripteurs(): Descripteur[] {
  return lireDescripteurs().filter((descripteur) => descripteur.corpus === "police");
}

function descripteur(document: string): Descripteur {
  const trouve = descripteurs().find((candidat) => candidat.document === document);
  assert.ok(trouve, `descripteur ${document}`);
  return trouve;
}

function compter(unites: readonly Unite[], niveau: string): number {
  return unites.filter((unite) => unite.niveau === niveau).length;
}

describe("corpus police : paquet e-evidence", () => {
  it("déclare les trois actes, la directive 2016/680 restant un document du corpus", () => {
    assert.deepEqual(
      descripteurs().map((declaration) => declaration.document),
      ["32023L1544", "32023R1543", "32016L0680"],
    );
    const directive = descripteur("32016L0680");
    assert.equal(directive.version, "02016L0680-20160504");
    assert.equal(directive.date_consolidation, "2016-05-04");
  });

  it("rend l'acte d'origine des deux actes e-evidence, sans consolidation servie", () => {
    for (const [document, nom, dateDebut] of [
      ["32023R1543", "Règlement e-evidence", "2026-08-18"],
      ["32023L1544", "Directive e-evidence (représentants légaux)", "2023-08-17"],
    ] as const) {
      const lu = descripteur(document);
      assert.equal(lu.parseur, "donnees");
      assert.equal(lu.nom, nom);
      assert.equal(lu.version, document);
      assert.equal(lu.date_consolidation, null);
      assert.equal(lu.date_acte, "2023-07-12");
      assert.equal(lu.date_publication, "2023-07-28");
      assert.equal(lu.date_debut, dateDebut);
    }
  });

  it("compte 34 articles, 102 considérants et 6 annexes dans la capture du règlement", () => {
    const unites = parseDonnees(REGLEMENT, descripteur("32023R1543"));

    assert.equal(compter(unites, "article"), 34);
    assert.equal(compter(unites, "considérant"), 102);
    assert.equal(compter(unites, "annexe"), 6);
    assert.equal(unites.length, 142);
  });

  it("rend l'article 4 du règlement, refus et autorité d'émission", () => {
    const unites = parseDonnees(REGLEMENT, descripteur("32023R1543"));
    const article = unites.find((unite) => unite.ref === "32023R1543#art_4");

    assert.ok(article);
    assert.equal(article.niveau, "article");
    assert.equal(article.numero, "4");
    assert.match(article.texte, /^Article 4 Autorité d’émission 1\. Une injonction européenne/);
    assert.equal(article.date_debut, "2026-08-18");
    assert.equal(article.url, "https://eur-lex.europa.eu/legal-content/FR/TXT/?uri=CELEX:32023R1543#art_4");
  });

  it("compte 10 articles et 24 considérants dans la capture de la directive", () => {
    const unites = parseDonnees(DIRECTIVE, descripteur("32023L1544"));

    assert.equal(compter(unites, "article"), 10);
    assert.equal(compter(unites, "considérant"), 24);
    assert.equal(unites.length, 34);
  });

  it("sert l'article 4 du règlement depuis le corpus écrit", () => {
    const resultat = getArticle(ROOT, { document: "32023R1543", numero: "4" });

    assert.ok(resultat.trouve);
    assert.match(resultat.texte, /^Article 4 Autorité d’émission/);
  });

  it("résout les noms courts du paquet e-evidence", () => {
    const reglement = getArticle(ROOT, { document: "règlement e-evidence", numero: "4" });
    assert.ok(reglement.trouve);
    assert.equal(reglement.document, "32023R1543");
    const directive = getArticle(ROOT, { document: "directive e-evidence", numero: "4" });
    assert.ok(directive.trouve);
    assert.equal(directive.document, "32023L1544");
  });

  it("suit les trois CELEX à la veille et compte le paquet dans la préparation", () => {
    assert.deepEqual(
      actesSuivis()
        .filter((acte) => acte.corpus === "police")
        .map((acte) => acte.document),
      ["32023L1544", "32023R1543", "32016L0680"],
    );
    const preparation = JSON.parse(
      readFileSync(join(ROOT, "mcp", "corpus", "preparation", "descripteur.json"), "utf8"),
    ) as { actes_suivis: Array<{ celex: string }> };
    const suivis = preparation.actes_suivis.map((acte) => acte.celex);
    assert.ok(suivis.includes("32023R1543"));
    assert.ok(suivis.includes("32023L1544"));
    assert.equal(suivis.length, 25);
  });

  it("écrit les comptes des trois documents au manifeste", () => {
    const manifeste = JSON.parse(
      readFileSync(join(ROOT, "data", "corpus", "police", "manifest.json"), "utf8"),
    ) as {
      nom: string;
      unites: number;
      documents: Array<{ document: string; unites: number }>;
      couverture: { comptes: Record<string, number> };
    };

    assert.equal(manifeste.nom, "Directive police-justice et paquet e-evidence");
    assert.equal(manifeste.unites, 348);
    assert.deepEqual(manifeste.couverture.comptes, {
      documents: 3,
      articles: 109,
      considerants: 233,
      annexes: 6,
    });
    assert.deepEqual(
      manifeste.documents.map((document) => [document.document, document.unites]),
      [
        ["32016L0680", 172],
        ["32023L1544", 34],
        ["32023R1543", 142],
      ],
    );
  });
});
