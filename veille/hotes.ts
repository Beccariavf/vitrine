/**
 * Hôtes canoniques des entrées de veille, par identifiant de source.
 *
 * Chaque adaptateur déclare le sien : cette table ne fait que les rassembler
 * pour que le test du contrat des entrées n'en tienne pas une copie. Les deux
 * adaptations figées en cours de reprise (#180, #181) portent leur hôte ici.
 */

import { HOTE_ENTREES as ANSSI } from "./sources/anssi.ts";
import { HOTE_ENTREES as ARCEP } from "./sources/arcep.ts";
import { HOTE_ENTREES as ARCOM } from "./sources/arcom.ts";
import { HOTE_ENTREES as CADA } from "./sources/cada.ts";
import { HOTE_ENTREES as CEPD } from "./sources/cepd.ts";
import { HOTE_ENTREES as CETAT } from "./sources/cetat.ts";
import { HOTE_ENTREES as CJEU } from "./sources/cjeu.ts";
import { HOTE_ENTREES as CNIL } from "./sources/cnil.ts";
import { HOTE_ENTREES as CNIL_DOCTRINE } from "./sources/cnil-doctrine.ts";
import { HOTE_ENTREES as COMMISSION_DMA } from "./sources/commission-dma.ts";
import { HOTE_ENTREES as CONSTIT } from "./sources/constit.ts";
import { HOTE_ENTREES as DOCTRINE_UE } from "./sources/doctrine-ue.ts";
import { HOTE_ENTREES as HAL } from "./sources/hal.ts";
import { HOTE_ENTREES as JUDILIBRE } from "./sources/judilibre.ts";
import { HOTE_ENTREES as LEGI } from "./sources/legi.ts";
import { HOTE_ENTREES as PREPARATION } from "./sources/preparation.ts";

export const HOTES_PAR_SOURCE: Readonly<Record<string, string>> = {
  anssi: ANSSI,
  arcep: ARCEP,
  arcom: ARCOM,
  cada: CADA,
  cepd: CEPD,
  cetat: CETAT,
  cjeu: CJEU,
  cnil: CNIL,
  cnil_doctrine: CNIL_DOCTRINE,
  // `commission.ts` et `eurlex.ts` sont en cours de reprise (#180, #181) : leur
  // hôte est déclaré ici jusqu'à ce qu'ils puissent l'exporter eux-mêmes.
  commission: "digital-strategy.ec.europa.eu",
  "commission-dma": COMMISSION_DMA,
  constit: CONSTIT,
  doctrine_ue: DOCTRINE_UE,
  eurlex: "eur-lex.europa.eu",
  hal: HAL,
  judilibre: JUDILIBRE,
  legi: LEGI,
  preparation: PREPARATION,
};
