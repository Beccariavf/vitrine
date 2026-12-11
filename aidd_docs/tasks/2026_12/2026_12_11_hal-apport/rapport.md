# Apport de la doctrine HAL aux réponses — mesure du 2026-12-11

Ticket #188. Dix questions de juriste, deux par matière (données personnelles, IA,
cybersécurité, données non personnelles, plateformes). Chacune vise un document
`hal` pertinent et la norme applicable, prise dans un corpus officiel.

## Méthode

- Jeu : `mcp/eval/questions-hal.csv`, quatre colonnes `question,matiere,doctrine,norme`.
- Mesure : `npm run mcp:eval:hal` (`mcp/eval/hal.ts`) appelle `search` sans filtre de
  collection, mode dense du serveur, `k = 10`, seuils de confiance désactivés comme
  dans `mcp/eval/run.ts` : on mesure un classement, pas un refus.
- Rang de la norme sans HAL : rang qu'elle occupe une fois les passages `hal` retirés
  du même classement. L'ordre dense des autres unités ne dépend pas de la présence de
  HAL ; ce rang dit donc si HAL évince la norme du top 5.
- Environnement : Ollama joignable (`leoipulsar/harrier-0.6b`, 1 024 dimensions),
  index existant inchangé. Aucun `corpus:index`, `corpus:build` ni `hal:sync` lancé ;
  `data/` non modifié.

## Commande et sortie

`node mcp/eval/hal.ts` (script `npm run mcp:eval:hal`), sortie du 2026-12-11 :

| # | Matière | Question | Doctrine HAL | Rang HAL | Marquage | Norme | Rang norme | Rang norme sans HAL |
| - | ------- | -------- | ------------ | -------- | -------- | ----- | ---------- | ------------------- |
| 1 | donnees-personnelles | Quelles garanties le règlement européen encadre-t-il pour la recherche scientifique menée sur de grandes masses de données ? | hal-02068974#f38 | 4 | oui | 32016R0679#art_89 | 2 | 2 |
| 2 | donnees-personnelles | Quelles limites le droit oppose-t-il aux décisions entièrement automatisées qui produisent des effets juridiques ? | hal-04618258#f43 | 1 | oui | 32016R0679#art_22 | 4 | 3 |
| 3 | ia | Quelles obligations l’employeur déployeur d’un système d’intelligence artificielle à haut risque doit-il respecter envers les salariés qu’il évalue ? | hal-05412152#f11 | 9 | oui | 32024R1689#art_26 | 1 | 1 |
| 4 | ia | Un logiciel d’intelligence artificielle défectueux engage-t-il la responsabilité du fabricant comme un produit ? | halshs-05535244 | 4 | oui | 32024L2853#art_4 | 3 | 3 |
| 5 | cybersecurite | Le projet de règlement sur la cybersécurité des produits numériques suscite des craintes pour les communautés du logiciel libre : quelles obligations leur impose-t-il ? | hal-04317449 | 4 | oui | 32024R2847#art_24 | 5 | 4 |
| 6 | cybersecurite | Quelles sont les obligations des hébergeurs de données de santé en matière de sécurité ? | hal-05034462#f14 | 9 | oui | LEGIARTI000053720795 | 3 | 3 |
| 7 | donnees-non-personnelles | Quel droit l’utilisateur d’un produit connecté a-t-il sur les données générées par son usage et comment les obtenir ? | hal-05490668#f1 | 7 | oui | 32023R2854#art_4 | 2 | 2 |
| 8 | donnees-non-personnelles | Comment les pouvoirs publics peuvent-ils ouvrir les données de leur service public culturel ? | hal-01577998#f63 | 6 | oui | 32019L1024#art_1 | 2 | 2 |
| 9 | plateformes | Quelles mesures les plateformes doivent-elles prendre pour protéger les mineurs ? | hal-05587286#f91 | 3 | oui | 32022R2065#art_28 | 1 | 1 |
| 10 | plateformes | Quelles informations doivent accompagner une publicité affichée sur une grande plateforme ? | hal-04912747 | 7 | oui | 32022R2065#art_26 | 2 | 2 |

Totaux : (a) doctrine HAL dans les 10 premiers 10/10 · (b) marquage « doctrine —
opinion d'auteur, pas une source officielle » 10/10 · (c) norme dans les 5 premiers
10/10 · norme dans les 5 premiers sans HAL 10/10.

## Lecture

- Les trois critères passent sur ce jeu : doctrine HAL dans les dix premiers, marquage
  présent, norme dans les cinq premiers.
- HAL n'évince aucune norme du top 5. Il la fait reculer d'un seul rang en #2 (4 → 3
  sans HAL) et en #5 (5 → 4 sans HAL). Dans les huit autres cas le rang ne bouge pas.
- Marges minces à surveiller : #5 norme au rang 5 (dernier rang admis), #3 et #6
  doctrine au rang 9, #8 doctrine au rang 6.
- Quatre documents visés sont des notices de métadonnées (#4, #5, #6, #10), six sont
  des textes intégraux ; un notice suffit au critère mais ne donne qu'un résumé.
- Le jeu a été construit en identifiant d'avance un document HAL pertinent par question.
  Il mesure la retrouvabilité de cibles choisies, pas un échantillon aléatoire : des
  formulations voisines, écartées, ne ramenaient aucun passage HAL. Le résultat ne dit
  donc pas que toute question de ces matières ramène de la doctrine.
- Aucun moteur de recherche n'a été modifié dans ce ticket.

## Validation

- `npm run typecheck` : vert.
- `npm test` : vert.
- Tests hors ligne ajoutés dans `tests/eval.test.ts` : dix lignes, deux par matière,
  documents `hal` et normes présents, en-tête et lignes invalides refusés, titre non
  recopié, mesure des rangs et du marquage sur des passages fabriqués.
