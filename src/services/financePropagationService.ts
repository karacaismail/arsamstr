import { useMemo } from 'react';
import { SPINE } from '../domain/financePropagation';
import type { AssumptionSnapshot } from '../domain/financeModels';
import {
  getModuleAssumptions,
  useModuleAssumptions,
  type ModuleAssumptions,
} from './assumptionStore';

/**
 * Yayılım anlık görüntüsünü (snapshot) DEPODAN okuyan tek yer.
 *
 * NEDEN `financeService.ts` DEĞİL
 * `services/financeService.ts` KANONİK katmandır ve kendi belgesinde şunu açıkça
 * taahhüt eder: kullanıcı varsayımlarını BİLEREK okumaz ve okumamalıdır — bir
 * alana değer girilmesi modülün kanonik hazırlığını, kaynak eşlemesini veya
 * kaynak türevi blokesini değiştirmez. Anlık görüntü okumasını oraya koymak tam
 * da o sınırı delerdi. Bu yüzden varsayım katmanının okuması AYRI bir serviste
 * yaşar; iki yüzey bilinçli olarak ayrıdır.
 *
 * NEDEN `assumptionStore.ts` DEĞİL
 * Depo genel amaçlıdır ve finans omurgasını tanımaz; omurga bilgisi (hangi beş
 * modül, hangi sırayla) finans alanına aittir. Depo yalnızca "modül → girdiler"
 * sözleşmesini sunar, bu servis o sözleşmeyi omurga için birleştirir.
 *
 * SAF ALAN KORUNUR: `domain/financeModels` ve `domain/financePropagation` depoyu
 * ASLA okumaz. Okuma burada olur, sonuç saf fonksiyonlara ARGÜMAN olarak verilir.
 * Böylece aynı anlık görüntü her zaman aynı sonucu verir ve hesap, kayıt
 * sırasından ya da render zamanından bağımsızdır.
 */

/** Omurganın beş aşaması — kararlı sıra. */
const SPINE_IDS = [
  SPINE.revenue.id,
  SPINE.tax.id,
  SPINE.pnl.id,
  SPINE.cash.id,
  SPINE.runway.id,
] as const;

/** Kayıt görünümünü model katmanının beklediği ham metin biçimine indirger. */
function rawValues(entries: ModuleAssumptions): Record<string, string> {
  return Object.fromEntries(Object.entries(entries).map(([k, v]) => [k, v.value]));
}

/**
 * React dışı okuma — test ve servis yolları için.
 *
 * Tek bir `readAssumptions()` çağrısı yerine modül başına okuma yapılır; depo
 * zaten tek anlık görüntü üzerinden yanıt verdiği için bu, aynı okumanın beş
 * kez indekslenmesidir ve modüller arasında yarım kalmış bir görüntü oluşamaz.
 */
export function readSpineSnapshot(): AssumptionSnapshot {
  const out: AssumptionSnapshot = {};
  for (const id of SPINE_IDS) out[id] = rawValues(getModuleAssumptions(id));
  return out;
}

/**
 * Tepkisel anlık görüntü.
 *
 * Beş abonelik AÇIKÇA ve KOŞULSUZ olarak sırayla kurulur; döngü içinde hook
 * çağrılmaz. Böylece kayıtlı bir modül değiştiğinde omurganın tamamı yeniden
 * hesaplanır — 06'daki senaryo değişikliği 15/16/18 sayfalarında da görünür.
 */
export function useSpineSnapshot(): AssumptionSnapshot {
  const revenue = useModuleAssumptions(SPINE.revenue.id);
  const tax = useModuleAssumptions(SPINE.tax.id);
  const pnl = useModuleAssumptions(SPINE.pnl.id);
  const cash = useModuleAssumptions(SPINE.cash.id);
  const runway = useModuleAssumptions(SPINE.runway.id);

  return useMemo(
    () => ({
      [SPINE.revenue.id]: rawValues(revenue),
      [SPINE.tax.id]: rawValues(tax),
      [SPINE.pnl.id]: rawValues(pnl),
      [SPINE.cash.id]: rawValues(cash),
      [SPINE.runway.id]: rawValues(runway),
    }),
    [revenue, tax, pnl, cash, runway],
  );
}
