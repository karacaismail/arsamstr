import { useEffect, useState } from 'react';
import type { FinanceModule } from '../../data/financeModules';
import { hasAssumptionModel } from '../../domain/financeModels';
import {
  resetModuleAssumptions,
  saveModuleAssumptions,
  useModuleAssumptions,
} from '../../services/assumptionStore';

/**
 * Düzenlenebilir varsayım / girdi formu.
 *
 * - Alanlar VARSAYILAN OLARAK BOŞTUR; panel hiçbir sayı önermez.
 * - Girilen her değer "KULLANICI VARSAYIMI — doğrulanmamış" olarak etiketlenir;
 *   kanonik veri veya gerçekleşen (actual) sayılmaz.
 * - Girdi kanonik modül tanımını (m.assumptions[].value === null) değiştirmez ve
 *   bloke edilmiş türev çıktının kilidini açmaz.
 */
export function AssumptionsForm({ module: m }: { module: FinanceModule }) {
  const stored = useModuleAssumptions(m.id);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [savedAt, setSavedAt] = useState<string | null>(null);
  /** Kalıcılık kırıldığında gösterilen somut hata — sessiz başarısızlık YOKTUR. */
  const [failure, setFailure] = useState<string | null>(null);

  // Depodaki değerler değişince taslağı tazele (yeniden yükleme dahil).
  useEffect(() => {
    const next: Record<string, string> = {};
    for (const a of m.assumptions) next[a.key] = stored[a.key]?.value ?? '';
    setDraft(next);
  }, [m.id, stored]);

  if (m.assumptions.length === 0) return null;

  const headingId = `asm-h-${m.id}`;
  const filled = m.assumptions.filter((a) => (stored[a.key]?.value ?? '') !== '');
  /** Bu modülün girdileri gerçekten bir modele giriyor mu — metin buna göre dürüst kalır. */
  const modelled = hasAssumptionModel(m.id);

  /**
   * Depolama hatasının kullanıcıya ne anlattığı önemlidir: "kaydedildi" izlenimi
   * ASLA verilmez. Gerekçe, gözlemlenen hata tipinden türetilir — uydurulmaz.
   */
  const describe = (err: unknown, action: 'kaydedilemedi' | 'silinemedi'): string => {
    const name = err instanceof Error ? err.name : '';
    const head = `Varsayımlar ${action}.`;
    if (name === 'RuntimeBlockedError') {
      return (
        `${head} Veri katmanı koruma modunda olduğu için düzenleme kapalıdır. ` +
        'Kayıtlı değerleriniz olduğu gibi duruyor; hiçbiri değiştirilmedi.'
      );
    }
    if (name === 'RepositoryBlockedError') {
      return (
        `${head} Bu tarayıcıda saklanan varsayım verisi okunamıyor; üzerine ` +
        'yazılmadı. Ham kayıt olduğu gibi yerinde bırakıldı.'
      );
    }
    return (
      `${head} Tarayıcı kalıcı deposu şu anda yazma kabul etmiyor (kota veya ` +
      'izin). Girdiğiniz değerler saklanmadı; mevcut kayıtlı veri olduğu gibi duruyor.'
    );
  };

  const onSave = (e: React.FormEvent) => {
    e.preventDefault();
    try {
      saveModuleAssumptions(m.id, draft, 'Kullanıcı (panel)');
    } catch (err) {
      // Başarı durumu güncellenMEZ: zaman damgası yoksa kullanıcı kaydedildiğini sanmaz.
      setFailure(describe(err, 'kaydedilemedi'));
      setSavedAt(null);
      return;
    }
    setFailure(null);
    setSavedAt(new Date().toISOString().slice(0, 16).replace('T', ' '));
  };

  const onReset = () => {
    try {
      resetModuleAssumptions(m.id);
    } catch (err) {
      // Silinmemiş veri silinmiş gibi gösterilmez: taslak olduğu gibi kalır.
      setFailure(describe(err, 'silinemedi'));
      setSavedAt(null);
      return;
    }
    setFailure(null);
    setDraft(Object.fromEntries(m.assumptions.map((a) => [a.key, ''])));
    setSavedAt(null);
  };

  return (
    <section className="card" aria-labelledby={headingId}>
      <h2 id={headingId}>Düzenlenebilir varsayımlar / girdiler</h2>
      <p className="desc">
        Bu alanların kanonik kaynağı yoktur. Alanlar boş başlar; panel varsayılan sayı
        üretmez. Girdiğiniz her değer <b>KULLANICI VARSAYIMI</b> olarak saklanır ve
        <b> doğrulanmamış</b> kabul edilir — gerçekleşen (actual) veri veya kanonik kaynak
        yerine geçmez ve <b>kanonik kaynak türevinin blokesini kaldırmaz</b>.
        {modelled
          ? ' Bu modülde girdileriniz ayrıca, aşağıdaki AYRI ve açıkça etiketli “kullanıcı ' +
            'varsayımı modeli” bölümünde hesaba girer. O bölümdeki her sonuç yalnızca sizin ' +
            'varsayımlarınızın çıktısıdır; kanonik, gerçekleşen, yasal veya denetlenmiş veri değildir.'
          : ' Bu modülde girdiler saklanır ancak herhangi bir türev çıktı hesaplanmaz.'}
      </p>

      <form onSubmit={onSave} className="ent-asmform">
        <div className="tbl-wrap">
          <table className="data">
            <caption className="ent-caption">
              {m.code} {m.title} — düzenlenebilir girdi şeması (kullanıcı varsayımları)
            </caption>
            <thead>
              <tr>
                <th scope="col">Girdi</th>
                <th scope="col">Birim</th>
                <th scope="col">Değeriniz</th>
                <th scope="col">Durum</th>
                <th scope="col">Sahip</th>
                <th scope="col">Not</th>
              </tr>
            </thead>
            <tbody>
              {m.assumptions.map((a) => {
                const id = `asm-${m.id}-${a.key}`;
                const entry = stored[a.key];
                return (
                  <tr key={a.key}>
                    <td>
                      <label htmlFor={id}>{a.label}</label>
                    </td>
                    <td>{a.unit}</td>
                    <td>
                      {a.options ? (
                        /*
                         * Kapalı seçenek kümesi. İLK seçenek BOŞTUR ve panel
                         * hiçbir seçeneği kendi seçmez: sessiz bir varsayılan,
                         * kullanıcının hiç vermediği bir kararı ona atfeder ve
                         * modeli tamamlanmış gibi gösterirdi.
                         */
                        <select
                          id={id}
                          className="ent-asminput"
                          value={draft[a.key] ?? ''}
                          onChange={(e) => setDraft((d) => ({ ...d, [a.key]: e.target.value }))}
                        >
                          <option value="">seçilmedi — seçim bekleniyor</option>
                          {a.options.map((o) => (
                            <option key={o.value} value={o.value}>
                              {o.label}
                            </option>
                          ))}
                        </select>
                      ) : a.multiline ? (
                        <textarea
                          id={id}
                          className="ent-asminput ent-asmtextarea"
                          rows={4}
                          value={draft[a.key] ?? ''}
                          placeholder="boş — girdi bekleniyor"
                          onChange={(e) => setDraft((d) => ({ ...d, [a.key]: e.target.value }))}
                        />
                      ) : (
                        <input
                          id={id}
                          type="text"
                          className="ent-asminput"
                          value={draft[a.key] ?? ''}
                          placeholder="boş — girdi bekleniyor"
                          onChange={(e) => setDraft((d) => ({ ...d, [a.key]: e.target.value }))}
                        />
                      )}
                    </td>
                    <td>
                      {entry ? (
                        <span className="badge user-assumption">
                          KULLANICI VARSAYIMI — doğrulanmamış
                        </span>
                      ) : (
                        <span className="cell-missing">boş — girdi bekleniyor</span>
                      )}
                    </td>
                    <td>{a.owner}</td>
                    <td>{a.note}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <div className="ent-asmactions">
          <button type="submit" className="btn primary">
            Varsayımları kaydet
          </button>
          <button type="button" className="btn" onClick={onReset}>
            Sıfırla
          </button>
          <span className="desc" role="status" aria-live="polite">
            {filled.length > 0
              ? `${filled.length} kullanıcı varsayımı kayıtlı (doğrulanmamış)${savedAt ? ` · son kayıt ${savedAt}` : ''}`
              : 'Kayıtlı kullanıcı varsayımı yok — tüm alanlar boş.'}
          </span>
        </div>

        {failure && (
          <p className="warnbox ent-asmerror" role="alert">
            <b>İşlem tamamlanmadı:</b> {failure}
          </p>
        )}
      </form>

      {filled.length > 0 && (
        <div className="warnbox">
          <b>KULLANICI VARSAYIMI uyarısı:</b> aşağıdaki değerler panel kullanıcısı
          tarafından girilmiştir, <b>doğrulanmamıştır</b> ve kanonik kaynak ya da
          gerçekleşen veri değildir.{' '}
          {modelled
            ? 'Kanonik kaynak türevine dahil edilmez; yalnızca açıkça etiketli kullanıcı ' +
              'varsayımı modelinde kullanılır.'
            : 'Hesaplamalara ve türev çıktılara dahil edilmez.'}
          <ul>
            {filled.map((a) => {
              const raw = stored[a.key].value;
              // Seçenekli alanlarda GÖRÜNEN etiket ile SAKLANAN makine değeri
              // birlikte yazılır: kullanıcı neyi seçtiğini, panel neyi
              // sakladığını aynı satırda görür.
              const shown = a.options?.find((o) => o.value === raw);
              return (
                <li key={a.key}>
                  {a.label}: <b>{shown ? `${shown.label} (${raw})` : raw}</b> {a.unit} — giren:{' '}
                  {stored[a.key].enteredBy}
                  {stored[a.key].updatedAt ? ` · ${stored[a.key].updatedAt.slice(0, 10)}` : ''}
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </section>
  );
}
