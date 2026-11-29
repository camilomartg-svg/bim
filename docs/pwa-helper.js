// pwa-helper.js - Centralized PWA registration, continuous update checker, and installation prompt helper

(function() {
    let swRegistration = null;
    let latestRemoteBuild = 0;
    let updateBannerElement = null;
    let isUpdateBannerVisible = false;

    // --- 1. Service Worker Registration & Continuous Update Check ---
    if ('serviceWorker' in navigator) {
        const initServiceWorker = async () => {
            try {
                // Register with updateViaCache: 'none' so the browser always verifies sw.js against network
                const reg = await navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' });
                swRegistration = reg;
                console.log('[PWA] ServiceWorker registrado con éxito:', reg.scope);

                // 1. If an update is ALREADY waiting in background, notify user immediately
                if (reg.waiting) {
                    console.log('[PWA] ServiceWorker en estado WAITING detectado al iniciar.');
                    showUpdateBanner('Nueva versión lista para instalar.');
                }

                // 2. If a worker is currently installing, track when it becomes installed
                if (reg.installing) {
                    trackInstallingWorker(reg.installing);
                }

                // 3. Listen for future updates found
                reg.addEventListener('updatefound', () => {
                    console.log('[PWA] Evento updatefound recibido.');
                    if (reg.installing) {
                        trackInstallingWorker(reg.installing);
                    }
                });

                // 4. Trigger initial update check
                setTimeout(() => checkForUpdates(), 2500);

                // 5. Continuous polling: every 30 seconds check for updates on the internet
                setInterval(() => {
                    checkForUpdates();
                }, 30000);

                // 6. Check whenever the user switches back to the application
                document.addEventListener('visibilitychange', () => {
                    if (document.visibilityState === 'visible') {
                        checkForUpdates();
                    }
                });

                // 7. Check when regaining internet connectivity
                window.addEventListener('online', () => {
                    checkForUpdates();
                });

            } catch (error) {
                console.warn('[PWA] Error en registro de ServiceWorker:', error);
            }
        };

        if (document.readyState === 'complete') {
            initServiceWorker();
        } else {
            window.addEventListener('load', initServiceWorker);
        }

        // Clean reload when the new controller takes over
        let isRefreshing = false;
        navigator.serviceWorker.addEventListener('controllerchange', () => {
            if (isRefreshing) return;
            isRefreshing = true;
            console.log('[PWA] Controllerchange detectado. Recargando con nueva versión...');
            window.location.reload();
        });
    }

    function trackInstallingWorker(worker) {
        worker.addEventListener('statechange', () => {
            if (worker.state === 'installed' && navigator.serviceWorker.controller) {
                console.log('[PWA] Nuevo Service Worker instalado y listo.');
                showUpdateBanner('Nueva versión descargada en segundo plano.');
            }
        });
    }

    // Direct network check against version.json + sw.update()
    async function checkForUpdates() {
        if (!navigator.onLine) return;

        // Trigger Service Worker update check
        if (swRegistration) {
            try {
                await swRegistration.update();
            } catch (e) {
                // Silent catch for network hiccups
            }
            if (swRegistration.waiting) {
                showUpdateBanner('Nueva versión lista para instalar.');
                return;
            }
        }

        // Direct fetch to version.json bypassing all caches
        try {
            const versionUrl = 'version.json?_t=' + Date.now();
            const res = await fetch(versionUrl, {
                cache: 'no-store',
                headers: { 'Cache-Control': 'no-cache, no-store, must-revalidate', 'Pragma': 'no-cache' }
            });
            if (res.ok) {
                const data = await res.json();
                const remoteBuild = Number(data.build) || 0;
                const localBuild = Number(localStorage.getItem('nora_pwa_build') || '0');

                if (remoteBuild > 0) {
                    latestRemoteBuild = remoteBuild;
                    if (localBuild === 0) {
                        // First run, record current build
                        localStorage.setItem('nora_pwa_build', String(remoteBuild));
                    } else if (remoteBuild > localBuild) {
                        console.log(`[PWA] Nueva versión detectada en la nube: build ${remoteBuild} > local ${localBuild}`);
                        showUpdateBanner(data.message || 'Se han publicado mejoras recientes.');
                    }
                }
            }
        } catch (err) {
            // Offline or network error
        }
    }

    // --- 2. In-App Floating Update Banner ---
    function showUpdateBanner(customMsg) {
        if (isUpdateBannerVisible) return;
        if (sessionStorage.getItem('nora_update_dismissed') === 'true') return;

        createUpdateBannerUI();
        if (!updateBannerElement) return;

        if (customMsg) {
            const msgEl = updateBannerElement.querySelector('#pwa-update-msg');
            if (msgEl) msgEl.textContent = customMsg;
        }

        updateBannerElement.style.transform = 'translate(-50%, 0)';
        updateBannerElement.style.opacity = '1';
        updateBannerElement.style.pointerEvents = 'auto';
        isUpdateBannerVisible = true;
    }

    function hideUpdateBanner() {
        if (!updateBannerElement) return;
        updateBannerElement.style.transform = 'translate(-50%, -150%)';
        updateBannerElement.style.opacity = '0';
        updateBannerElement.style.pointerEvents = 'none';
        isUpdateBannerVisible = false;
    }

    function createUpdateBannerUI() {
        if (document.getElementById('pwa-update-banner')) {
            updateBannerElement = document.getElementById('pwa-update-banner');
            return;
        }

        const banner = document.createElement('div');
        banner.id = 'pwa-update-banner';
        banner.style.cssText = `
            position: fixed;
            top: 14px;
            left: 50%;
            transform: translate(-50%, -150%);
            z-index: 999999;
            width: min(94vw, 460px);
            transition: transform 0.4s cubic-bezier(0.16, 1, 0.3, 1), opacity 0.4s ease;
            opacity: 0;
            pointer-events: none;
            font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
        `;

        banner.innerHTML = `
            <div style="background: rgba(15, 23, 42, 0.96); backdrop-filter: blur(20px); -webkit-backdrop-filter: blur(20px); border: 1px solid rgba(255, 255, 255, 0.18); border-radius: 20px; padding: 14px 16px; box-shadow: 0 20px 45px rgba(0,0,0,0.55), 0 0 0 1px rgba(255,255,255,0.06); display: flex; align-items: center; gap: 12px; color: #ffffff;">
                <div style="width: 44px; height: 44px; border-radius: 14px; background: linear-gradient(135deg, #2563eb, #4f46e5); display: flex; align-items: center; justify-content: center; flex-shrink: 0; box-shadow: 0 4px 14px rgba(37, 99, 235, 0.45); border: 1px solid rgba(255,255,255,0.2);">
                    <span style="font-size: 22px;">🚀</span>
                </div>
                <div style="flex: 1; min-width: 0; text-align: left;">
                    <div style="font-weight: 800; font-size: 13px; letter-spacing: -0.01em; color: #ffffff; text-transform: uppercase;">
                        Nueva versión disponible
                    </div>
                    <div id="pwa-update-msg" style="font-size: 11px; color: #cbd5e1; margin-top: 2px; line-height: 1.35; white-space: normal;">
                        Actualización con mejoras en visor móvil y logo Nora lista.
                    </div>
                </div>
                <div style="display: flex; align-items: center; gap: 8px; flex-shrink: 0;">
                    <button id="pwa-update-now-btn" type="button" style="background: #ffffff; color: #0f172a; border: none; border-radius: 12px; padding: 9px 14px; font-weight: 800; font-size: 11px; text-transform: uppercase; letter-spacing: 0.05em; cursor: pointer; transition: all 0.2s; box-shadow: 0 2px 10px rgba(0,0,0,0.25);">
                        Actualizar
                    </button>
                    <button id="pwa-update-close-btn" type="button" style="background: transparent; border: none; color: #94a3b8; padding: 6px; cursor: pointer; display: flex; align-items: center; justify-content: center; font-size: 15px; border-radius: 8px;" title="Cerrar">
                        ✕
                    </button>
                </div>
            </div>
        `;

        document.body.appendChild(banner);
        updateBannerElement = banner;

        const updateBtn = banner.querySelector('#pwa-update-now-btn');
        const closeBtn = banner.querySelector('#pwa-update-close-btn');

        updateBtn?.addEventListener('click', async () => {
            updateBtn.textContent = 'Actualizando...';
            updateBtn.style.opacity = '0.7';
            updateBtn.disabled = true;

            try {
                // 1. Tell waiting service worker to skipWaiting
                if (swRegistration && swRegistration.waiting) {
                    swRegistration.waiting.postMessage({ type: 'SKIP_WAITING' });
                }
                if (navigator.serviceWorker.controller) {
                    navigator.serviceWorker.controller.postMessage({ type: 'SKIP_WAITING' });
                    navigator.serviceWorker.controller.postMessage({ type: 'CLEAR_ALL_CACHES' });
                }

                // 2. Clear browser CacheStorage
                if ('caches' in window) {
                    const keys = await caches.keys();
                    await Promise.all(keys.map(k => caches.delete(k)));
                }

                // 3. Update recorded build
                if (latestRemoteBuild > 0) {
                    localStorage.setItem('nora_pwa_build', String(latestRemoteBuild));
                }

                // 4. Force reload with cache-buster timestamp
                setTimeout(() => {
                    const u = new URL(window.location.href);
                    u.searchParams.set('_v', Date.now().toString());
                    window.location.replace(u.toString());
                }, 300);

            } catch (err) {
                console.error('[PWA] Error durante actualización forzada:', err);
                window.location.reload();
            }
        });

        closeBtn?.addEventListener('click', () => {
            sessionStorage.setItem('nora_update_dismissed', 'true');
            hideUpdateBanner();
        });
    }

    // Global helper method to manually trigger check
    window.NoraPWA = {
        checkForUpdates,
        applyUpdate: () => {
            const btn = document.getElementById('pwa-update-now-btn');
            if (btn) btn.click();
        }
    };

    // --- 3. PWA Installation Prompt Banner ---
    document.addEventListener('DOMContentLoaded', () => {
        // Create the install banner container
        const banner = document.createElement('div');
        banner.id = 'pwa-install-banner';
        banner.className = 'fixed bottom-6 left-4 right-4 md:left-auto md:right-6 md:w-96 z-50 transform translate-y-20 opacity-0 pointer-events-none transition-all duration-500 ease-out';
        
        banner.innerHTML = `
            <div class="bg-white/95 dark:bg-gray-900/95 backdrop-blur-md border border-gray-200/50 dark:border-gray-800/50 shadow-2xl rounded-2xl p-4 flex items-center gap-4">
                <div class="w-12 h-12 rounded-xl bg-black flex items-center justify-center flex-shrink-0 shadow-md border border-gray-800">
                    <img src="https://i.postimg.cc/SQ6JTZqj/LOGO-NORA-BLANCO.png" alt="nora BIM" class="w-8 h-auto">
                </div>
                <div class="flex-grow min-w-0">
                    <h4 class="text-sm font-semibold text-gray-900 dark:text-white truncate">Instalar nora BIM</h4>
                    <p class="text-xs text-gray-500 dark:text-gray-400">Acceso directo en tu pantalla de inicio</p>
                </div>
                <div class="flex items-center gap-2 flex-shrink-0">
                    <button id="pwa-install-btn" class="bg-black hover:bg-gray-800 dark:bg-white dark:hover:bg-gray-100 text-white dark:text-black px-4 py-2 rounded-xl text-xs font-semibold shadow-sm transition">
                        Instalar
                    </button>
                    <button id="pwa-close-btn" class="text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 p-1 transition flex items-center justify-center">
                        <span class="material-symbols-outlined text-[18px]">close</span>
                    </button>
                </div>
            </div>
        `;
        document.body.appendChild(banner);

        let deferredPrompt;
        const installBtn = document.getElementById('pwa-install-btn');
        const closeBtn = document.getElementById('pwa-close-btn');
        const navInstallBtns = document.querySelectorAll('.nav-pwa-install-btn');

        window.addEventListener('beforeinstallprompt', (e) => {
            e.preventDefault();
            deferredPrompt = e;
            
            navInstallBtns.forEach(btn => {
                btn.classList.remove('hidden');
                btn.style.display = 'flex';
            });

            if (sessionStorage.getItem('pwa-banner-dismissed') !== 'true') {
                showInstallBanner();
            }
        });

        const triggerPrompt = async () => {
            if (!deferredPrompt) return;
            deferredPrompt.prompt();
            const { outcome } = await deferredPrompt.userChoice;
            console.log(`PWA installation outcome: ${outcome}`);
            deferredPrompt = null;
            hideInstallBanner();
            hideNavButtons();
        };

        if (installBtn) {
            installBtn.addEventListener('click', triggerPrompt);
        }

        navInstallBtns.forEach(btn => {
            btn.addEventListener('click', triggerPrompt);
        });

        if (closeBtn) {
            closeBtn.addEventListener('click', () => {
                sessionStorage.setItem('pwa-banner-dismissed', 'true');
                hideInstallBanner();
            });
        }

        function showInstallBanner() {
            banner.classList.remove('translate-y-20', 'opacity-0', 'pointer-events-none');
            banner.classList.add('translate-y-0', 'opacity-100', 'pointer-events-auto');
        }

        function hideInstallBanner() {
            banner.classList.remove('translate-y-0', 'opacity-100', 'pointer-events-auto');
            banner.classList.add('translate-y-20', 'opacity-0', 'pointer-events-none');
        }

        function hideNavButtons() {
            navInstallBtns.forEach(btn => {
                btn.classList.add('hidden');
                btn.style.display = 'none';
            });
        }

        window.addEventListener('appinstalled', () => {
            deferredPrompt = null;
            hideInstallBanner();
            hideNavButtons();
            console.log('nora BIM PWA instalada con éxito.');
        });
    });

    // --- 4. Centralized Traffic & GeoIP Logger ---
    (async function initTrafficTracker() {
        try {
            const lastTrackTime = sessionStorage.getItem('nora_last_traffic_track');
            const now = Date.now();
            if (lastTrackTime && (now - parseInt(lastTrackTime, 10)) < 10000) {
                return;
            }
            sessionStorage.setItem('nora_last_traffic_track', now.toString());

            let userEmail = 'Anónimo';
            let userRole = 'Visitante';
            try {
                const ua = JSON.parse(sessionStorage.getItem('userAccount') || localStorage.getItem('userAccount') || 'null');
                if (ua) {
                    userEmail = ua.username || ua.email || 'Usuario Registrado';
                    userRole = ua.role || 'MIEMBRO';
                }
            } catch(e) {}

            let geoData = { ip: '181.135.24.102', city: 'Bogotá', region: 'Cundinamarca', country_name: 'Colombia', country_code: 'CO', latitude: 4.6097, longitude: -74.0817 };
            try {
                const controller = new AbortController();
                const timeoutId = setTimeout(() => controller.abort(), 3000);
                const res = await fetch('https://ipapi.co/json/', { signal: controller.signal });
                clearTimeout(timeoutId);
                if (res.ok) {
                    const data = await res.json();
                    if (data.ip) {
                        geoData = data;
                    }
                }
            } catch(e) {
                try {
                    const res2 = await fetch('https://ip-api.com/json/');
                    if (res2.ok) {
                        const data2 = await res2.json();
                        if (data2.query) {
                            geoData = {
                                ip: data2.query,
                                city: data2.city || 'Bogotá',
                                region: data2.regionName || '',
                                country_name: data2.country || 'Colombia',
                                countryCode: data2.countryCode || 'CO',
                                latitude: data2.lat || 4.6,
                                longitude: data2.lon || -74.08
                            };
                        }
                    }
                } catch(e2) {}
            }

            const visitLog = {
                id: 'log_' + Date.now() + '_' + Math.random().toString(36).substr(2, 5),
                ip: geoData.ip || 'Desconocida',
                city: geoData.city || 'Bogotá',
                region: geoData.region || '',
                country: geoData.country_name || 'Colombia',
                countryCode: geoData.country_code || 'CO',
                latitude: geoData.latitude || 4.6097,
                longitude: geoData.longitude || -74.0817,
                page: window.location.pathname.split('/').pop() || 'index.html',
                pageTitle: document.title || 'nora BIM',
                timestamp: new Date().toISOString(),
                userAgent: navigator.userAgent,
                userEmail: userEmail,
                userRole: userRole
            };

            const existingLogs = JSON.parse(localStorage.getItem('nora_traffic_logs') || '[]');
            existingLogs.unshift(visitLog);
            if (existingLogs.length > 500) existingLogs.pop();
            localStorage.setItem('nora_traffic_logs', JSON.stringify(existingLogs));

            fetch('https://script.google.com/macros/s/AKfycbx2RAQx_8K4o22xE0Mw-ETc7K_58vIoi6-PgVi64u80inuiw144ks3cgWSdCtXqIgB02g/exec?action=logTraffic', {
                method: 'POST',
                mode: 'no-cors',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(visitLog)
            }).catch(() => {});

        } catch (err) {
            console.warn('Traffic tracking silent notice:', err);
        }
    })();
})();
