// All Clouds: the list. A new cloud is one file here and one line below.

import { analytics } from './analytics';
import { automotive } from './automotive';
import { commerce } from './commerce';
import { communications } from './communications';
import { consumerGoods } from './consumer-goods';
import { education } from './education';
import { energy } from './energy';
import { experience } from './experience';
import { fieldService } from './field-service';
import { financial } from './financial';
import { health } from './health';
import { insurance } from './insurance';
import { manufacturing } from './manufacturing';
import { media } from './media';
import { netZero } from './net-zero';
import { nonprofit } from './nonprofit';
import { omnistudio } from './omnistudio';
import { OUTSIDE } from './outside';
import { OWN_PAGE } from './own-page';
import { publicSector } from './public-sector';
import { revenue } from './revenue';
import { shared } from './shared';
import type { Cloud } from './engine';

export const CLOUDS: readonly Cloud[] = [
  experience,
  fieldService,
  commerce,
  revenue,
  omnistudio,
  analytics,
  financial,
  insurance,
  health,
  manufacturing,
  automotive,
  consumerGoods,
  communications,
  media,
  energy,
  publicSector,
  education,
  nonprofit,
  netZero,
  shared,
  ...OWN_PAGE,
  ...OUTSIDE,
];
