# Apport de la doctrine HAL aux réponses — mesure du 2026-12-11

Ticket #188. Dix questions de juriste, deux par matière (données personnelles, IA,
cybersécurité, données non personnelles, plateformes). Chacune désigne un passage
`hal` pertinent — un fragment précis, ou la notice quand le document n'a qu'une
unité — et la norme applicable, prise dans un corpus officiel.

## Méthode

- Jeu : `mcp/eval/questions-hal.csv`, quatre colonnes `question,matiere,doctrine,norme`.
- Mesure : `npm run mcp:eval:hal` (`mcp/eval/hal.ts`) appelle `search` sans filtre de
  collection, mode dense du serveur, `k = 10`, seuils de confiance désactivés comme
  dans `mcp/eval/run.ts` : on mesure un classement, pas un refus.
- Le rang HAL est celui du passage désigné, pas celui du premier fragment du document :
  un fragment de bas de page du bon document ne vaut pas un passage pertinent.
- Rang de la norme sans HAL : rang qu'elle occupe une fois les passages `hal` retirés
  du même classement. L'ordre dense des autres unités ne dépend pas de la présence de
  HAL ; ce rang dit donc si HAL évince la norme du top 5. Un rang `absent` signifierait
  « hors des dix passages mesurés », pas « rang réel ».
- Environnement : Ollama joignable (`leoipulsar/harrier-0.6b`, 1 024 dimensions),
  index existant inchangé. Aucun `corpus:index`, `corpus:build` ni `hal:sync` lancé ;
  `data/` non modifié.

## Commande et sortie

`node mcp/eval/hal.ts` (script `npm run mcp:eval:hal`), sortie du 2026-12-11 :

| # | Matière | Question | Passage HAL | Rang HAL | Marquage | Norme | Rang norme | Rang norme sans HAL |
| - | ------- | -------- | ----------- | -------- | -------- | ----- | ---------- | ------------------- |
| 1 | donnees-personnelles | Quelles garanties le règlement européen encadre-t-il pour la recherche scientifique menée sur de grandes masses de données ? | hal-02068974#f38 | 4 | oui | 32016R0679#art_89 | 2 | 2 |
| 2 | donnees-personnelles | Quelles limites le droit oppose-t-il aux décisions entièrement automatisées qui produisent des effets juridiques ? | hal-04618258#f43 | 1 | oui | 32016R0679#art_22 | 4 | 3 |
| 3 | ia | Quelles obligations de vigilance l’entreprise qui utilise un système d’intelligence artificielle à haut risque a-t-elle envers ses salariés ? | hal-05412152#f56 | 3 | oui | 32024R1689#art_26 | 1 | 1 |
| 4 | ia | Un logiciel d’intelligence artificielle est-il un produit dont le fabricant répond en cas de défaut ? | hal-05775847 | 2 | oui | 32024L2853#art_7 | 1 | 1 |
| 5 | cybersecurite | Le projet de règlement sur la cybersécurité des produits numériques suscite des craintes pour les communautés du logiciel libre : quelles obligations leur impose-t-il ? | hal-04317449 | 4 | oui | 32024R2847#art_24 | 5 | 4 |
| 6 | cybersecurite | Quelles sont les obligations des hébergeurs de données de santé en matière de sécurité ? | hal-05034462#f14 | 9 | oui | LEGIARTI000053720795 | 3 | 3 |
| 7 | donnees-non-personnelles | Les données produites par les objets connectés sont-elles réparties équitablement entre fabricants et utilisateurs ? | hal-05490668#f3 | 7 | oui | 32023R2854#art_4 | 3 | 2 |
| 8 | donnees-non-personnelles | Comment les pouvoirs publics peuvent-ils ouvrir les données de leur service public culturel ? | hal-01577998#f63 | 6 | oui | 32019L1024#art_1 | 2 | 2 |
| 9 | plateformes | Quelles mesures les plateformes doivent-elles prendre pour protéger les mineurs ? | hal-05587286#f56 | 4 | oui | 32022R2065#art_28 | 1 | 1 |
| 10 | plateformes | Quelles informations doivent accompagner une publicité affichée sur une grande plateforme ? | hal-04912747 | 7 | oui | 32022R2065#art_26 | 2 | 2 |

Totaux : (a) passage HAL dans les 10 premiers 10/10 · (b) marquage « doctrine —
opinion d'auteur, pas une source officielle » 10/10 · (c) norme dans les 5 premiers
10/10 · norme dans les 5 premiers sans HAL 10/10.

Profondeur par défaut du connecteur (5 passages) : passage HAL dans les 5 premiers
6/10.

## Lecture

- Les trois critères passent à la profondeur mesurée (dix passages) : passage HAL
  désigné, marquage, norme dans les cinq premiers.
- À la profondeur par défaut du connecteur (cinq passages), la doctrine n'apparaît
  que 6 fois sur 10 : les questions 6, 7, 8 et 10 la placent aux rangs 9, 7, 6 et 7.
  Le 10/10 est donc une borne haute permise par les dix passages demandés, pas ce que
  le connecteur rend par défaut.
- HAL n'évince aucune norme du top 5. Il la fait reculer d'un seul rang en #2 (4 → 3
  sans HAL), #5 (5 → 4) et #7 (3 → 2). Dans les sept autres cas le rang ne bouge pas.
- Marges minces : #5 norme au rang 5 (dernier rang admis), #6 passage HAL au rang 9,
  #7 et #10 au rang 7.
- Trois passages désignés sont des notices : #4 et #10 n'ont que titre, auteurs, revue,
  date et lien, sans résumé ; #5 porte un résumé. Les sept autres sont des textes
  intégraux. Pour #4 et #10, l'apport mesuré est donc un renvoi bibliographique, pas
  un extrait doctrinal.
- Les normes sont applicables, avec deux choix à justifier : #4 retient l'article 7
  (défectuosité) plutôt que l'article 4 (définition du produit), plus général ; #6
  retient R1111-11 (clauses de sécurité du contrat d'hébergement) car L1111-8
  n'apparaît pas dans les dix premiers ; #8 retient l'article 1er (champ des documents
  des organismes publics) car les articles 3 et 5 n'apparaissent pas au top 5 sur
  cette formulation.
- Le jeu a été construit en identifiant d'avance un passage HAL pertinent par question.
  Il mesure la retrouvabilité de cibles choisies, pas un échantillon aléatoire : des
  formulations voisines, écartées, ne ramenaient aucun passage HAL. Le résultat ne dit
  donc pas que toute question de ces matières ramène de la doctrine.
- Aucun moteur de recherche n'a été modifié dans ce ticket.

## Validation

- `npm run typecheck` : vert.
- `npm test` : vert.
- Tests hors ligne ajoutés dans `tests/eval.test.ts` : le jeu compte dix lignes, deux
  par matière, passages `hal` et normes présents, en-tête et lignes invalides refusés,
  titre non recopié ni identifiant nommé ; mesure des rangs et du marquage sur des
  passages fabriqués, y compris le rang sans HAL, les totaux du rapport et la
  profondeur par défaut. Ces tests ne jugent ni la pertinence des passages ni les rangs
  réels : c'est l'objet de la mesure en ligne.
