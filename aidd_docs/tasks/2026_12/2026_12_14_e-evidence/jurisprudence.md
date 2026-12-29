# Jurisprudence e-evidence — relevé au 2026-12-14

Direct : décision qui cite le règlement (UE) 2023/1543 (`32023R1543`) ou la directive (UE) 2023/1544 (`32023L1544`). Connexe : réquisition de données de connexion par le procureur, contrôle préalable par une juridiction ou une autorité indépendante, conservation généralisée. Identifiants relus sur les sources, jamais de mémoire.

Portée du « 0 » direct : pour la CJUE, il vaut sur la source CELLAR (SPARQL) ; pour la Cour de cassation, sur Judilibre relu le 2026-12-14, y compris par les requêtes d'instruments ; pour le Conseil d'État et le Conseil constitutionnel, sur le corpus à sa date (2026-11-26 et 2026-11-14), sans relance de la source. Le critère `cpp-requisitions` retient une citation des articles 60-1, 60-1-2, 77-1-1 ou 99-3 du code de procédure pénale : il couvre donc aussi des réquisitions, perquisitions, vidéosurveillances et fichiers sans lien direct avec les données de connexion ; les décisions ajoutées sont listées en annexe avec leur motif, sans prétendre qu'elles relèvent toutes du noyau e-evidence.

Sources : CELLAR / EUR-Lex (CJUE), Judilibre (Cour de cassation), JADE (Conseil d'État), archive CONSTIT (Conseil constitutionnel). Comptes avant → après : `cjue` 307 décisions / 29 088 fragments → 308 / 29 223 ; `cc` 645 / 14 051 → 711 / 15 267. Index local (non versionné) : 186 213 → 187 564 unités (incrémental, 1 351 ajoutées).

## CJUE

- **Direct — présentes : 0, ajoutées : 0.** La SPARQL du corpus ne rend qu'une œuvre, `62024CC0008` (conclusions d'avocat général du 2025-06-12), qui cite le règlement (UE) 2023/1543 et non la directive (UE) 2023/1544 ; elle est écartée par type (ce n'est pas une décision de justice). Aucune unité des quatre corpus ne porte `2023/1543` ni `2023/1544`. Le vide est constaté, pas supposé.
- **Connexe — présentes (9)** : Tele2 Sverige, C-203/15 et C-698/15 (`62015CJ0203`) ; Ministerio Fiscal, C-207/16 (`62016CJ0207`) ; La Quadrature du Net, C-511/18 (`62018CJ0511`) ; Privacy International, C-623/17 (`62017CJ0623`) ; Prokuratuur, C-746/18 (`62018CJ0746`) ; Commissioner of An Garda Síochána, C-140/20 (`62020CJ0140`) ; SpaceNet, C-793/19 (`62019CJ0793`) ; La Quadrature du Net II, C-470/21 (`62021CJ0470`) ; Procura della Repubblica di Bolzano, C-178/22 (`62022CJ0178`).
- **Connexe — ajoutée (1)** : M.N. (EncroChat), C-670/22 (`62022CJ0670`), arrêt du 2024-04-30, 135 fragments, entrée par `celex_complementaires` (CELLAR ne la listait pas).
- **Manquantes** : aucune autre décision de la liste de contrôle.

## Cour de cassation

- **Direct — présentes : 0, ajoutées : 0.** Aucune décision de `cc` ne cite les instruments. Les recherches Judilibre sur « 2023/1543 », « 2023/1544 », « règlement (UE) 2023/1543 » et « directive (UE) 2023/1544 » rendent 0 résultat (2026-12-14) ; la phrase « injonction européenne de production » n'en rend aucun non plus (0 décision en cache).
- **Connexe — présentes** : QPC 21-83.710 du 2021-12-07 (transmission de la QPC sur les art. 77-1-1 et 77-1-2 CPP) ; arrêts du 2022-07-12 n° 21-83.710 (ECLI:FR:CCASS:2022:CR00769), 21-83.820 (CR00771) et 21-84.096 (CR00772), déjà au corpus avant #194 ; jurisprudence ultérieure sur les réquisitions et le contrôle préalable, déjà présente : 2022-07-27 n° 22-80.363, 2022-10-11 n° 22-81.244, 2022-10-25 n° 21-87.397 et 21-87.446, 2022-11-15 n° 22-80.641, 2023-05-10 n° 19-80.900, 19-80.908, 19-82.221 à 19-82.223, 2023-05-23 n° 22-84.369, 22-84.370 et 22-86.738, 2024-01-16 n° 23-80.268 et 23-81.625, 2024-05-28 n° 23-85.848 (« les réquisitions effectuées en application de l'article 77-1-2… valent injonction de conservation rapide »), 2024-10-22 n° 24-81.322 (accès aux données de trafic pour vérifier le contrôle judiciaire), 2026-05-12 n° 25-87.813, 2026-10-20 n° 26-80.559 (primauté du droit de l'Union).
- **Connexe — ajoutées** : 66 décisions, listées en annexe avec leur motif. Une seule est datée du 12 juillet 2022 : n° 21-83.805 (ECLI:FR:CCASS:2022:CR00774), publié au Bulletin ; les autres entrent par les nouveaux critères (réquisitions, L. 34-1, données de connexion) ou étaient déjà recevables par les filtres antérieurs.
- **Manquante** : arrêt du 2022-07-12 n° 20-86.652 (ECLI:FR:CCASS:2022:CR00773). Motif : **défaut de la source**. La recherche Judilibre bornée à la chambre criminelle et au 2022-07-12 rend 33 décisions et la séquence ECLI saute CR00773 ; le seul enregistrement au numéro 20-86.652 est une QPC du 2021-06-09 sur la géolocalisation (art. 230-32 et 230-33 CPP), écartée par le filtre (ni visa ni expression de données à caractère personnel). La source n'a pas été contournée.
- **Comptes du filtre** : 66 décisions ajoutées au corpus, dont 64 par les seuls nouveaux critères (`cpp-requisitions` 51, `cpce-l34-1` 10, `donnees-de-connexion` 9) et 2 déjà recevables par les filtres antérieurs (un historique, un #143) mais absentes du cache. Le manifeste porte `ajouts_par_critere` (51 / 10 / 9) et `deja_presents_par_critere` (44 / 33 / 60).

## Conseil d'État

- **Direct — présentes : 0, ajoutées : 0.**
- **Connexe — présente** : French Data Network, Ass., 2021-04-21, n° 393099 (`CETATEXT000043411127`), déjà au corpus (fonds publié). **Ajoutées : 0. Manquantes : 0** de la liste de contrôle ; aucun élargissement du critère n'était donc nécessaire.
- Limite déclarée : `ce:sync` n'a pas été relancé (archive JADE de 1,32 Go non en cache) ; la présence est vérifiée sur le corpus daté du 2026-11-26, pas sur une relecture de la source.

## Conseil constitutionnel

- **Direct — présentes : 0, ajoutées : 0.** Constaté sur le corpus daté du 2026-11-14 (dernière décision du 2026-08-14), sans relance de la source.
- **Connexe — présentes** : 2021-952 QPC du **2021-12-03** (art. 77-1-1 et 77-1-2 CPP — la date du 25 février 2022 portée au plan est inexacte) ; 2021-974 QPC du 2022-02-25 (art. 77-1-1 CPP) ; 2021-976/977 QPC du 2022-02-25 (art. L. 34-1, II et III, CPCE) ; 2022-1000 QPC du 2022-06-17 (art. 99-3 et 99-4 CPP). **Ajoutées : 0. Manquantes : 0** de la liste.
- **Écartée comme non pertinente** : 2023-1066 QPC du 2023-10-27, qui porte sur le stockage géologique de déchets radioactifs (art. L. 542-10-1 du code de l'environnement) ; son absence du corpus est justifiée par son objet, pas par un défaut de sélection.

## Mécanismes et veille

- `cjue` : `32023R1543` et `32023L1544` ajoutés aux `actes_cites` (la règle existante exige que l'acte figure au titre ou soit cité deux fois dans les motifs) ; `62022CJ0670` ajouté aux `celex_complementaires`.
- `cc` : phrase « injonction européenne de production » (0 résultat, conservée pour la veille) ; « données de connexion » y était déjà. Critères élargis `cpp-requisitions` (art. 60-1, 60-1-2, 77-1-1 et 99-3 CPP, avec le nom du code à portée), `cpce-l34-1` (L. 34-1 CPCE) et l'expression bornée « données de connexion ». Les deux critères d'articles déclarent `visa: true` : le visa de la décision y compte, et un arrêt qui vise l'article sans le reprendre dans ses motifs reste pertinent ; les critères de #143 ne lisent pas le visa.
- `veille/themes.json`, thème `donnees-personnelles` : instruments « Règlement (UE) 2023/1543 », « Directive (UE) 2023/1544 », « Code de procédure pénale » ; termes « e-evidence », « preuves électroniques », « injonction européenne de production », « injonction européenne de conservation », « représentant légal », « données de connexion », « réquisition ». Sur les 156 entrées de `data/entries/`, le thème passe de 52 à 52 entrées rattachées : aucun bruit introduit.
- `ce` et `constit` : aucun descripteur modifié ; `data/` n'a été écrit que par `cjue:sync` et `cc:sync`.

## Annexe — décisions ajoutées au corpus `cc`

Liste des 66 décisions que la synchronisation du 2026-12-14 a fait entrer, dans l'ordre des dates. « filtre historique » ou un critère de #143 marque les 2 décisions déjà recevables par les filtres antérieurs et simplement absentes du cache ; ces 2 décisions ne relèvent pas du contentieux e-evidence et entrent parce que les filtres antérieurs les admettaient. Les autres tiennent d'un critère de #194.

| Date | Pourvoi | Chambre | Motif de sélection |
|---|---|---|---|
| 2006-10-11 | 05-86.349 | criminelle | cpce-l34-1 |
| 2006-10-11 | 05-87.208 | criminelle | cpce-l34-1 |
| 2009-09-01 | 09-80.084 | criminelle | cpce-l34-1 |
| 2010-04-07 | 09-15.122 | commerciale | cpce-l34-1 |
| 2011-06-07 | 11-81.702 | criminelle | cpp-requisitions |
| 2011-11-22 | 11-84.308 | criminelle | cpp-requisitions |
| 2012-12-04 | 11-27.691 | commerciale | cpce-l34-1 |
| 2013-01-29 | 11-26.682 | commerciale | cpce-l34-1 |
| 2013-03-06 | 12-87.810 | criminelle | cpp-requisitions |
| 2013-10-22 | 13-81.945 | criminelle | cpp-requisitions, cpce-l34-1 |
| 2013-10-22 | 13-81.949 | criminelle | cpp-requisitions |
| 2013-11-19 | 13-84.909 | criminelle | cpp-requisitions |
| 2014-01-14 | 13-84.909 | criminelle | cpp-requisitions |
| 2015-01-06 | 14-84.694 | criminelle | cpp-requisitions |
| 2015-01-06 | 14-84.822 | criminelle | cpp-requisitions |
| 2016-02-09 | 15-85.068 | criminelle | cpp-requisitions |
| 2016-02-09 | 15-85.069 | criminelle | cpp-requisitions |
| 2016-02-09 | 15-85.070 | criminelle | cpp-requisitions |
| 2016-02-09 | 15-85.071 | criminelle | cpp-requisitions |
| 2016-03-22 | 15-83.206 | criminelle | cpp-requisitions |
| 2016-06-29 | 13-88.397 | criminelle | cpp-requisitions |
| 2016-11-02 | 16-82.376 | criminelle | cpp-requisitions |
| 2017-05-16 | 16-25.415 | commerciale | cpce-l34-1, donnees-de-connexion |
| 2018-01-09 | 17-82.946 | criminelle | cpp-requisitions |
| 2018-03-27 | 17-85.603 | criminelle | cpp-requisitions |
| 2018-06-07 | 17-17.392 | 2e civile | cpce-l34-1 |
| 2018-12-05 | 18-90.028 | criminelle | cpce-l34-1, donnees-de-connexion |
| 2019-02-19 | 18-84.671 | criminelle | cpp-requisitions |
| 2019-12-10 | 19-84.141 | criminelle | cpp-requisitions |
| 2020-10-21 | 20-84.380 | criminelle | cpp-requisitions |
| 2021-12-07 | 21-90.037 | criminelle | cpp-requisitions, donnees-de-connexion |
| 2022-07-12 | 21-83.805 | criminelle | donnees-de-connexion |
| 2022-07-27 | 22-80.887 | criminelle | cpp-requisitions |
| 2022-10-25 | 22-81.466 | criminelle | cpp-requisitions |
| 2023-01-25 | 22-80.699 | criminelle | cpp-requisitions, donnees-de-connexion |
| 2023-05-23 | 22-84.366 | criminelle | cpp-requisitions |
| 2023-05-23 | 22-84.368 | criminelle | cpp-requisitions |
| 2023-05-23 | 22-84.566 | criminelle | cpp-requisitions |
| 2023-11-08 | 23-81.636 | criminelle | cpp-requisitions |
| 2023-11-08 | 23-81.639 | criminelle | cpp-requisitions |
| 2023-11-08 | 23-81.640 | criminelle | cpp-requisitions |
| 2024-02-13 | 23-80.497 | criminelle | cpp-requisitions |
| 2024-02-13 | 23-83.830 | criminelle | cpp-requisitions |
| 2024-03-05 | 23-84.626 | criminelle | cpp-requisitions |
| 2024-03-05 | 23-84.864 | criminelle | cpp-requisitions |
| 2024-05-28 | 23-86.738 | criminelle | cpp-requisitions |
| 2024-05-28 | 23-86.828 | criminelle | donnees-de-connexion |
| 2024-06-04 | 24-80.084 | criminelle | cpp-requisitions |
| 2024-06-11 | 23-86.725 | criminelle | cpp-requisitions |
| 2024-11-13 | 24-80.377 | criminelle | cpp-requisitions |
| 2024-11-19 | 24-82.331 | criminelle | cpp-requisitions |
| 2024-11-19 | 24-82.336 | criminelle | cpp-requisitions |
| 2024-11-26 | 24-81.450 | criminelle | cpp-requisitions |
| 2025-01-07 | 24-81.941 | criminelle | donnees-de-connexion |
| 2025-01-07 | 24-82.330 | criminelle | cpp-requisitions |
| 2025-02-04 | 23-83.171 | criminelle | donnees-de-connexion |
| 2025-02-04 | 24-80.411 | criminelle | cpp-requisitions |
| 2025-02-04 | 24-80.567 | criminelle | cpp-requisitions |
| 2025-02-26 | 23-16.762 | 1re civile | cpp-requisitions, donnees-de-connexion |
| 2025-03-04 | 24-84.797 | criminelle | cpp-requisitions |
| 2025-11-19 | 25-85.919 | criminelle | cpp-requisitions |
| 2026-10-07 | 26-80.496 | criminelle | cpp-requisitions |
| 2026-11-10 | 26-81.851 | criminelle | cpp-requisitions |
| 2026-11-17 | 26-82.941 | criminelle | cpp-requisitions |
| 2026-12-02 | 25-17.587 | commerciale | secret-des-affaires |
| 2026-12-03 | 24-13.991 | 2e civile | filtre historique |
