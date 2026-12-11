# Apport de la doctrine HAL aux réponses — mesure du 2026-12-11

Ticket #188. Dix questions de juriste, deux par matière (données personnelles, IA,
cybersécurité, données non personnelles, plateformes). Chacune désigne un passage
`hal` pertinent — un fragment précis, ou la notice quand le document n'a qu'une
unité — et la norme applicable, choisie a priori dans un corpus officiel.

## Méthode

- Jeu : `mcp/eval/questions-hal.csv`, quatre colonnes `question,matiere,doctrine,norme`.
- Mesure : `npm run mcp:eval:hal` (`mcp/eval/hal.ts`) appelle `search` sans filtre de
  collection, mode dense du serveur, `k = 10`, seuils de confiance désactivés comme
  dans `mcp/eval/run.ts` : on mesure un classement, pas un refus.
- Le rang HAL est celui du passage désigné, pas celui du premier fragment du document :
  un fragment de bas de page du bon document ne vaut pas un passage pertinent.
- La norme est celle qu'un juriste attend a priori pour la question, pas celle qui
  réussit le mieux. Deux questions (#6 et #8) échouent pour cette raison, et le
  résultat est dit plus bas.
- Rang de la norme sans HAL : rang qu'elle occupe une fois les passages `hal` retirés
  du même classement. L'ordre dense des autres unités ne dépend pas de la présence de
  HAL ; ce rang dit donc si HAL évince la norme du top 5. Un rang `absent` signifie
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
| 3 | ia | Quelles obligations de vigilance l’entreprise qui utilise un système d’intelligence artificielle à haut risque doit-elle respecter ? | hal-05412152#f56 | 5 | oui | 32024R1689#art_26 | 1 | 1 |
| 4 | ia | Un logiciel d’intelligence artificielle est-il un produit dont le fabricant répond en cas de défaut ? | hal-05775847 | 2 | oui | 32024L2853#art_7 | 1 | 1 |
| 5 | cybersecurite | Le projet de règlement sur la cybersécurité des produits numériques suscite des craintes pour les communautés du logiciel libre : quelles obligations leur impose-t-il ? | hal-04317449 | 4 | oui | 32024R2847#art_24 | 5 | 4 |
| 6 | cybersecurite | Quelles sont les obligations des hébergeurs de données de santé en matière de sécurité ? | hal-05034462#f14 | 9 | oui | LEGIARTI000049577902 | absent | absent |
| 7 | donnees-non-personnelles | L’utilisateur d’un produit connecté a-t-il réellement accès aux données générées par son usage ? | hal-05490668#f14 | 4 | oui | 32023R2854#art_4 | 5 | 4 |
| 8 | donnees-non-personnelles | Comment les pouvoirs publics peuvent-ils ouvrir les données de leur service public culturel ? | hal-01577998#f63 | 6 | oui | 32019L1024#art_3 | absent | absent |
| 9 | plateformes | Quelles mesures les plateformes doivent-elles prendre pour protéger les mineurs ? | hal-05587286#f56 | 4 | oui | 32022R2065#art_28 | 1 | 1 |
| 10 | plateformes | Quelles informations doivent accompagner une publicité affichée sur une grande plateforme ? | hal-04912747 | 7 | oui | 32022R2065#art_26 | 2 | 2 |

Totaux : (a) passage HAL dans les 10 premiers 10/10 · (b) marquage « doctrine —
opinion d'auteur, pas une source officielle » 10/10 · (c) norme dans les 5 premiers
8/10 · norme dans les 5 premiers sans HAL 8/10.

Profondeur par défaut du connecteur (5 passages) : passage HAL dans les 5 premiers
7/10.

## Lecture

- (a) et (b) passent : un passage HAL pertinent est dans les dix premiers pour les
  dix questions, toujours marqué.
- (c) échoue deux fois : #6 (L1111-8, code de la santé publique) et #8 (article 3 de
  la directive 2019/1024) sont absents des dix premiers. Les causes probables diffèrent.
  Pour #6, la recherche ramène d'abord des décisions et de la doctrine CNIL, puis
  R1111-11 (clauses du contrat d'hébergement) au rang 3 : l'article qui porte
  l'autorisation d'hébergement est long et énumératif, et pèse moins que les textes qui
  paraphrasent l'obligation de sécurité. Pour #8, le guide open data de la CNIL et
  l'article 1er (champ d'application) passent avant le principe de réutilisation.
  Une question recentrée sur l'article — « à quelles conditions l'hébergement de
  données de santé est-il autorisé ? » place L1111-8 au rang 2, « les documents
  culturels publics peuvent-ils être réutilisés à des fins commerciales ? » place
  l'article 3 au rang 1 — mais aucun passage HAL ne reste alors dans les dix premiers.
  L'échec porte sur la cooccurrence de la doctrine et de la norme, pas sur la norme
  seule.
- HAL n'évince aucune norme : les totaux sans HAL sont identiques (8/10). Tous passages
  HAL confondus, il fait reculer la norme d'un rang en #2 (4 → 3), #5 (5 → 4) et #7
  (5 → 4) ; ailleurs le rang ne bouge pas. Les deux échecs de (c) existent sans HAL.
- À la profondeur par défaut du connecteur (cinq passages), la doctrine n'apparaît
  que 7 fois sur 10 : les questions 6, 8 et 10 la placent aux rangs 9, 6 et 7.
- Marges minces : #3 et #5 au rang 5, #10 au rang 7, #6 au rang 9.
- Trois passages désignés sont des notices : #4 et #10 n'ont que titre, auteurs, revue,
  date et lien, sans résumé ; #5 porte un résumé. Les sept autres sont des textes
  intégraux. Pour #4 et #10, l'apport mesuré est un renvoi bibliographique, pas un
  extrait doctrinal.
- Justification des normes : #4 retient l'article 7 (défectuosité) ; l'article 4
  (définition du produit, logiciel compris) est aussi au rang 5 et la question porte
  sur les deux. #6 et #8 retiennent la norme attendue a priori, même absent : la
  seconde norme la plus proche (R1111-11 au rang 3, article 1er au rang 2) est moins
  centrale et n'est pas substituée.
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
