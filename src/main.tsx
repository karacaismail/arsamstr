import React from 'react';
import ReactDOM from 'react-dom/client';
import { HashRouter } from 'react-router-dom';
import { bootstrapAndLoad, browserStorage } from './services/runtimeReadiness';
import './styles.css';

/**
 * Başlangıç sırası KRİTİKTİR.
 *
 * `App` (ve dolayısıyla `services/store`) statik olarak import EDİLMEZ: statik
 * import'lar modül gövdesinden önce değerlendirilir ve repository
 * constructor'ları sürüm taşıması daha çalışmadan tohum yazardı. Bu, taşınmamış
 * kullanıcı verisinin üzerine "geçerli görünen boş bir başlangıç" koyar.
 *
 * Bu yüzden önce hazırlık belirlenir, SONRA uygulama modülü dinamik yüklenir.
 */
async function start(): Promise<void> {
  const root = ReactDOM.createRoot(document.getElementById('root') as HTMLElement);

  await bootstrapAndLoad(browserStorage(), async () => {
    const { App } = await import('./app/App');
    root.render(
      <React.StrictMode>
        <HashRouter>
          <App />
        </HashRouter>
      </React.StrictMode>,
    );
  });
}

void start();
