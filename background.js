importScripts('collector.js');

class BackgroundLinkXPAuth {
    constructor() {
        this.apiBaseUrl = 'https://app.linkxp.net/api/v1';
        this.webBaseUrl = 'https://app.linkxp.net';
        this.storageKeys = {
            deviceId: 'linkxp_device_id',
            accessToken: 'linkxp_access_token',
            refreshToken: 'linkxp_refresh_token',
            tokenExpires: 'linkxp_token_expires'
        };
        // Appelé quand l'API refuse l'appareil (compte supprimé, appareil révoqué) : déliaison complète
        this.onRevoked = null;
    }

    getFullUrl(endpoint) {
        const cleanEndpoint = endpoint.startsWith('/') ? endpoint : `/${endpoint}`;
        return `${this.apiBaseUrl}${cleanEndpoint}`;
    }

    getWebUrl(path) {
        const cleanPath = path.startsWith('/') ? path : `/${path}`;
        return `${this.webBaseUrl}${cleanPath}`;
    }

    // Étape 1: Demander un Device Link Token
    async initDeviceLinking() {
        try {
            const response = await fetch(this.getFullUrl('/auth/device/init'), {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'X-Extension-ID': chrome.runtime.id,
                    'X-Extension-Version': chrome.runtime.getManifest().version,
                },
                body: JSON.stringify({
                    extension_version: chrome.runtime.getManifest().version
                })
            });

            if (!response.ok) {
                throw new Error(`Erreur API: ${response.status}`);
            }

            const data = await response.json();
            if (data.status === 'success') {
                return data.data;
            } else {
                throw new Error(data.message || 'Erreur inconnue');
            }
        } catch (error) {
            console.error('Erreur init device linking:', error);
            throw error;
        }
    }

    // Étape 2
    async saveTokensFromWeb(tokens) {
        try {
            const expiresAt = Date.now() + (7 * 60 * 60 * 1000); // 7 heures

            await chrome.storage.local.set({
                [this.storageKeys.accessToken]: tokens.access_token,
                [this.storageKeys.refreshToken]: tokens.refresh_token,
                [this.storageKeys.deviceId]: tokens.device_id,
                [this.storageKeys.tokenExpires]: expiresAt
            });
        } catch (error) {
            console.error('Erreur sauvegarde tokens web:', error);
        }
    }

    // Étape 3: Confirmer la liaison
    async confirmDeviceLinking(linkToken) {
        try {
            const response = await fetch(this.getFullUrl('/auth/device/confirm'), {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({
                    link_token: linkToken,
                    user_id: 123
                })
            });

            if (!response.ok) {
                throw new Error(`Erreur API: ${response.status}`);
            }

            const data = await response.json();
            if (data.status === 'success') {
                const tokens = data.data;
                await this.saveTokens(tokens);
                return tokens;
            } else {
                throw new Error(data.message || 'Erreur confirmation');
            }
        } catch (error) {
            console.error('Erreur confirmation device:', error);
            throw error;
        }
    }

    // Refresh token
    async refreshAccessToken() {
        try {
            const tokens = await this.getStoredTokens();
            if (!tokens.refreshToken) {
                throw new Error('Pas de refresh token');
            }

            const response = await fetch(this.getFullUrl('/auth/refresh'), {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({
                    refresh_token: tokens.refreshToken
                })
            });

            // Refresh token refusé (révoqué, expiré, compte supprimé) : la liaison est perdue
            if (response.status === 401 || response.status === 403) {
                await this.revoked('refresh_rejected');
                const rejected = new Error(`Erreur refresh: ${response.status}`);
                rejected.expected = true; // déliaison attendue, pas une erreur de l'extension
                throw rejected;
            }
            // Autre échec (serveur indisponible) : liaison conservée, nouvel essai au prochain appel
            if (!response.ok) {
                throw new Error(`Erreur refresh: ${response.status}`);
            }

            const data = await response.json();
            if (data.status === 'success') {
                await this.saveTokens(data.data);
                return data.data.access_token;
            } else {
                throw new Error(data.message || 'Erreur refresh');
            }
        } catch (error) {
            if (error.expected) {
                console.info('Refresh token refusé par LinkXP : extension déliée');
            } else {
                console.error('Erreur refresh token:', error);
            }
            throw error;
        }
    }

    async revoked(reason) {
        await this.clearTokens();
        if (this.onRevoked) await this.onRevoked(reason);
    }

    // Appel authentifié à l'API LinkXP (une nouvelle tentative après 60 s si la limite de débit est atteinte,
    // attente découpée pour que le service worker ne soit pas arrêté entre-temps)
    // Appareil refusé (403 DEVICE_REVOKED) : déliaison ; jeton refusé (401) : un refresh forcé, puis un nouvel essai
    async apiRequest(method, endpoint, body = null, retryOn429 = true, retryOn401 = true) {
        const accessToken = await this.getValidAccessToken();
        const options = {
            method,
            headers: {
                'Authorization': `Bearer ${accessToken}`,
                'Content-Type': 'application/json'
            }
        };
        if (body !== null) {
            options.body = JSON.stringify(body);
        }

        const response = await fetch(this.getFullUrl(endpoint), options);

        if (response.status === 429 && retryOn429) {
            await linkxpSleep(61000);
            return this.apiRequest(method, endpoint, body, false, retryOn401);
        }
        if (!response.ok) {
            const error = await response.json().catch(() => ({}));
            if (response.status === 403 && error.code === 'DEVICE_REVOKED') {
                await this.revoked('device_revoked');
                throw new Error('DEVICE_LINKING_REQUIRED');
            }
            if (response.status === 401 && retryOn401) {
                try {
                    await this.refreshAccessToken();
                } catch (refreshError) {
                    throw new Error('DEVICE_LINKING_REQUIRED');
                }
                return this.apiRequest(method, endpoint, body, retryOn429, false);
            }
            throw new Error(error.message || `Erreur ${response.status}`);
        }

        return await response.json();
    }

    // Méthodes utilitaires (storage, tokens, etc.)
    async saveTokens(tokens) {
        const expiresAt = Date.now() + (7 * 60 * 60 * 1000); // 7 heures fixe

        await chrome.storage.local.set({
            [this.storageKeys.accessToken]: tokens.access_token,
            [this.storageKeys.refreshToken]: tokens.refresh_token,
            [this.storageKeys.tokenExpires]: expiresAt
        });
    }

    async getStoredTokens() {
        const data = await chrome.storage.local.get([
            this.storageKeys.accessToken,
            this.storageKeys.refreshToken,
            this.storageKeys.tokenExpires
        ]);

        return {
            accessToken: data[this.storageKeys.accessToken],
            refreshToken: data[this.storageKeys.refreshToken],
            expiresAt: data[this.storageKeys.tokenExpires]
        };
    }

    async isTokenValid() {
        const tokens = await this.getStoredTokens();

        if (!tokens.accessToken || !tokens.expiresAt) {
            return false;
        }
        return tokens.expiresAt > (Date.now() + 120000);
    }


    async getValidAccessToken() {
        if (await this.isTokenValid()) {
            const tokens = await this.getStoredTokens();
            return tokens.accessToken;
        }

        try {
            return await this.refreshAccessToken();
        } catch (error) {
            // Refresh token refusé (tokens effacés) : liaison à refaire ; sinon panne passagère, liaison conservée
            if (!(await this.getStoredTokens()).refreshToken) throw new Error('DEVICE_LINKING_REQUIRED');
            throw new Error('LinkXP momentanément injoignable, réessayez dans quelques minutes.');
        }
    }

    async clearTokens() {
        await chrome.storage.local.remove([
            this.storageKeys.accessToken,
            this.storageKeys.refreshToken,
            this.storageKeys.tokenExpires
        ]);
    }

    // Lié tant qu'un jeton d'accès valide peut être obtenu (rafraîchi au besoin) : un jeton d'accès expiré
    // après 7 h ne veut pas dire que la liaison est perdue
    async isLinked() {
        // Jamais liée (ou déliée) : pas de rafraîchissement à tenter, ce n'est pas une erreur
        const tokens = await this.getStoredTokens();
        if (!tokens.refreshToken) {
            return false;
        }
        try {
            await this.getValidAccessToken();
            return true;
        } catch (error) {
            // LinkXP injoignable : toujours liée tant que le refresh token n'a pas été refusé
            return error.message !== 'DEVICE_LINKING_REQUIRED';
        }
    }

    async getDeviceId() {
        const data = await chrome.storage.local.get(this.storageKeys.deviceId);
        return data[this.storageKeys.deviceId] || null;
    }

    async syncSkills(skills) {
        return this.apiRequest('POST', '/linkedin/profile', {
            skills: skills,
            collectedAt: new Date().toISOString()
        });
    }
}

const backgroundAuth = new BackgroundLinkXPAuth();

// Installation de l'extension
chrome.runtime.onInstalled.addListener((details) => {
    if (details.reason === 'install') {
        console.log('LinkXP installé avec succès !');

    }

    if (details.reason === 'update') {
        console.log('LinkXP mis à jour !');
    }
});

// Écouter les messages des content scripts et popup
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    console.log('Message reçu:', request);

    (async () => {
        try {

            switch (request.action) {
                case 'getStoredData':
                    chrome.storage.local.get(null, (data) => {
                        sendResponse({ success: true, data });
                    });
                    return true;

                case 'clearStorage':
                    chrome.storage.local.clear(() => {
                        sendResponse({ success: true });
                    });
                    return true;

                case 'initDeviceLinking':
                    const deviceData = await backgroundAuth.initDeviceLinking();
                    sendResponse({ success: true, data: deviceData });
                    return;

                case 'confirmDeviceLinking':
                    const tokens = await backgroundAuth.confirmDeviceLinking(request.linkToken);
                    sendResponse({ success: true, data: tokens });
                    return;

                case 'checkAuthStatus':
                    const isLinked = await backgroundAuth.isLinked();
                    sendResponse({ success: true, data: { isLinked } });
                    return;

                case 'clearTokens':
                    // Déliaison depuis la popup : tokens et données de collecte du compte effacés
                    await unlinkDevice('manual');
                    sendResponse({ success: true });
                    return;

                case 'startCollection':
                    // Répond tout de suite : la collecte dure longtemps et continue popup fermée
                    sendResponse({ success: true, data: { started: await startCollection() } });
                    break;

                case 'pauseCollection':
                    sendResponse({ success: true, data: { paused: await pauseCollection() } });
                    break;

                case 'resumeCollection':
                    sendResponse({ success: true, data: { started: await resumeCollection() } });
                    break;

                case 'getAutoCollectInfo': {
                    // Popup : réglage à jour et date de la prochaine collecte automatique
                    const settings = await fetchAutoCollectSettings();
                    const nextAt = settings.autoCollect ? await nextAutoCollectAt(settings.intervalDays) : null;
                    sendResponse({ success: true, data: { ...settings, nextAt, suspended: settings.autoCollect && nextAt === null } });
                    break;
                }

                case 'syncSkills':
                    const skillsResult = await backgroundAuth.syncSkills(request.skills);
                    sendResponse({ success: true, data: skillsResult });
                    break;

                default:
                    sendResponse({ success: false, error: 'Action inconnue' });
            }
        } catch (error) {
            // Compte non lié ou délié : cas attendu, renvoyé à la popup qui l'affiche ; pas une erreur de l'extension
            if (error.message === 'DEVICE_LINKING_REQUIRED') {
                console.info(`Action ${request.action} : compte non lié`);
            } else {
                console.error('Erreur background:', error);
            }
            sendResponse({ success: false, error: error.message });
        }
    })();
    return true;
});

// Écouter les messages postMessage depuis les pages web
chrome.runtime.onMessageExternal.addListener((message, sender, sendResponse) => {
    console.log('Message externe reçu:', message);

    if (message.type === 'DEVICE_LINK_SUCCESS' && message.data) {
        // Sauvegarder les tokens reçus
        const tokens = message.data;
        backgroundAuth.saveTokensFromWeb(tokens);

        sendResponse({ success: true });
        console.log('✅ Tokens sauvegardés depuis la page web');
        return;
    }

    // Écran de constats : version installée, liaison (le serveur vérifie que l'appareil est lié au membre connecté)
    // et état de la collecte, suivi en direct par la page
    if (message.type === 'LINKXP_PING') {
        (async () => {
            const linked = await backgroundAuth.isLinked();
            sendResponse({
                success: true,
                data: {
                    version: chrome.runtime.getManifest().version,
                    linked,
                    deviceId: linked ? await backgroundAuth.getDeviceId() : null,
                    collect: linked ? await collectSummary() : null,
                },
            });
        })();
        return true;
    }

    // Suppression du compte (LXP-102) : l'app demande la déliaison de cet appareil. Seulement s'il s'agit bien de
    // l'appareil lié au compte supprimé (deviceId renvoyé par LINKXP_PING) : un autre compte ouvert dans ce
    // navigateur ne délie pas l'extension d'un autre membre.
    if (message.type === 'LINKXP_UNLINK') {
        (async () => {
            const deviceId = await backgroundAuth.getDeviceId();
            const unlinked = !!deviceId && message.deviceId === deviceId;
            if (unlinked) {
                await unlinkDevice('account_deleted');
            }
            sendResponse({ success: true, data: { unlinked } });
        })();
        return true;
    }

    // Écran de constats : ouvre la popup et y met en évidence le bouton à utiliser (link, relink ou collect)
    if (message.type === 'LINKXP_OPEN_POPUP') {
        (async () => {
            const target = ['link', 'relink', 'collect', 'resume'].includes(message.target) ? message.target : 'link';
            await chrome.storage.local.set({ popupFocus: { target, at: Date.now() } });

            let opened = false;
            try {
                // Chrome 127+ ; échoue si la fenêtre n'a pas le focus : la page affiche alors la consigne
                await chrome.action.openPopup(sender.tab ? { windowId: sender.tab.windowId } : {});
                opened = true;
            } catch (error) {
                console.warn('Ouverture de la popup impossible :', error.message);
            }
            sendResponse({ success: true, data: { opened } });
        })();
        return true;
    }
});

// ========================================
// Collecte des publications (voir collector.js)
// Passage persisté dans chrome.storage.local.collectJob ; état affiché par la popup dans collectState
// ========================================

const RESUME_ALARM = 'linkxp-collect-resume';
let activeCollector = null;

// Collecte automatique (LXP-75)
const AUTO_COLLECT_ALARM = 'linkxp-auto-collect';
const AUTO_COLLECT_CHECK_MINUTES = 60;                   // vérification toutes les heures, sans requête si rien n'est dû
const AUTO_COLLECT_SETTINGS_KEY = 'autoCollectSettings'; // dernière réponse de GET /linkedin/settings
const LAST_COLLECT_KEY = 'lastCollectStartedAt';         // début du dernier passage, manuel ou automatique
const DEV_AUTO_INTERVAL_KEY = 'devAutoCollectIntervalMinutes';
const DEFAULT_AUTO_COLLECT_DAYS = 7;
const AUTO_COLLECT_AFTER_PAUSE_MS = 24 * 60 * 60 * 1000; // une pause utilisateur ne bloque la collecte automatique que 24 h

// Écritures sérialisées : une progression tardive ne peut pas écraser l'état final
let collectStateQueue = Promise.resolve();

function setCollectState(patch, replace = false) {
    collectStateQueue = collectStateQueue.then(async () => {
        const { collectState } = await chrome.storage.local.get('collectState');
        await chrome.storage.local.set({ collectState: { ...(replace ? {} : collectState || {}), ...patch } });
    }).catch(error => console.error('Erreur état de collecte:', error));
    return collectStateQueue;
}

// ========================================
// Déliaison (LXP-102) : manuelle, compte supprimé (message de l'app) ou appareil refusé par l'API.
// Tokens et données de collecte du compte effacés : rien ne part vers un autre compte lié ensuite.
// Le compteur du plafond du jour est gardé : il protège le compte LinkedIn, pas le compte LinkXP.
// ========================================

const LINKXP_ACCOUNT_DATA_KEYS = ['collectJob', 'collectState', 'popupFocus'];
let wipeAfterRun = false;

async function wipeAccountData() {
    await collectStateQueue;
    await chrome.storage.local.remove([...LINKXP_ACCOUNT_DATA_KEYS, AUTO_COLLECT_SETTINGS_KEY, LAST_COLLECT_KEY, LINKXP_HEARTBEAT_KEY]);
}

async function unlinkDevice(reason) {
    await chrome.alarms.clear(RESUME_ALARM);
    await backgroundAuth.clearTokens();
    // Affiché une fois par la popup (sauf déliaison manuelle, déjà confirmée à l'écran)
    if (reason !== 'manual') {
        await chrome.storage.local.set({ unlinkNotice: { reason, at: Date.now() } });
    }
    // Passage en cours : arrêté au prochain point d'arrêt, données effacées une fois l'état final écrit
    if (activeCollector) {
        activeCollector.requestStop();
        wipeAfterRun = true;
        return;
    }
    await wipeAccountData();
}

backgroundAuth.onRevoked = reason => unlinkDevice(reason);

// Lendemain, peu après minuit : le plafond de requêtes est remis à zéro
function nextDayResumeTime() {
    const midnight = new Date();
    midnight.setHours(24, 0, 0, 0);
    return midnight.getTime() + linkxpRandomBetween([10 * 60 * 1000, 40 * 60 * 1000]);
}

async function scheduleResume(when) {
    await chrome.alarms.create(RESUME_ALARM, { when });
}

// État de la collecte exposé à l'écran de constats (LINKXP_PING) : avancement, sans détail technique
async function collectSummary() {
    const { collectState } = await chrome.storage.local.get('collectState');
    if (!collectState) {
        return null;
    }
    return {
        running: !!collectState.running,
        status: collectState.status || null,
        phase: collectState.phase || null,
        message: collectState.running ? collectState.message || null : null,
        coverage: collectState.coverage || null,
        estimate: collectState.running ? collectState.estimate || null : null,
    };
}

const COLLECT_END_MESSAGES = {
    done: 'Collecte terminée',
    paused: 'Collecte en pause',
    daily_cap: 'Limite du jour atteinte : la collecte reprendra seule demain, laissez Chrome ouvert.',
};

function runCollector(collector) {
    activeCollector = collector;
    const progress = (state) => setCollectState({ ...state, running: true, status: 'running' });

    collector.onProgress = progress;
    progress({ phase: 'start', message: collector.job.phase === 'inventory' ? 'Démarrage de la collecte…' : 'Reprise de la collecte…', coverage: collector.job.coverage });

    collector.run()
        .then(async result => {
            if (result.status === 'daily_cap') {
                await scheduleResume(nextDayResumeTime());
            }
            await setCollectState({
                running: false,
                status: result.status,
                finishedAt: Date.now(),
                ok: result.status === 'done',
                blocked: result.status === 'blocked',
                error: result.error,
                summary: result.summary,
                coverage: result.coverage,
                estimate: null,
                message: COLLECT_END_MESSAGES[result.status] || result.error,
            });
        })
        .catch(error => setCollectState({ running: false, status: 'error', finishedAt: Date.now(), ok: false, error: error.message, message: error.message }))
        .finally(async () => {
            activeCollector = null;
            if (wipeAfterRun) {
                wipeAfterRun = false;
                await wipeAccountData();
            }
        });
}

// Nouveau passage : profil, inventaire, puis file de collecte détaillée reconstruite.
// trigger : manual (popup) ou auto (collecte périodique), journalisé en tête du passage
async function startCollection(trigger = 'manual') {
    if (activeCollector) {
        return false;
    }
    // Rafraîchit le jeton si besoin, lève DEVICE_LINKING_REQUIRED sinon
    await backgroundAuth.getValidAccessToken();
    await chrome.alarms.clear(RESUME_ALARM);

    // Lignes et journal d'un passage précédent pas encore envoyés : repris par le nouveau passage
    const previous = await LinkXPCollector.loadJob();
    const collector = new LinkXPCollector(backgroundAuth, null);
    collector.job.pendingRows = previous?.pendingRows || [];
    collector.job.logs = previous?.logs || [];
    collector.job.coverage = previous?.coverage || null;
    collector.job.startCause = trigger;
    await chrome.storage.local.set({ [LAST_COLLECT_KEY]: Date.now() });

    await setCollectState({ running: true, status: 'running', startedAt: Date.now() }, true);
    runCollector(collector);
    return true;
}

/**
 * Reprend la file du passage persisté, sans refaire l'inventaire.
 * Reprise automatique (auto = true) : collecte interrompue ou plafond du jour, jamais après un blocage
 * LinkedIn ni une pause demandée par l'utilisateur.
 */
async function resumeCollection(auto = false) {
    if (activeCollector) {
        return false;
    }
    const job = await LinkXPCollector.loadJob();
    const resumable = auto ? ['running', 'daily_cap'] : ['running', 'paused', 'daily_cap', 'error'];
    if (!job || !resumable.includes(job.status)) {
        return false;
    }

    // Cause journalisée au début du prochain essai (LXP-51). Interruption : posée au démarrage du service worker.
    if (!auto) {
        job.resume = { cause: 'manual', since: job.endedAt || null };
    } else if (job.status === 'daily_cap') {
        job.resume = { cause: 'next_day', since: job.endedAt || null };
    } else if (!job.resume) {
        job.resume = { cause: 'unknown', since: job.lastLinkedInCall || null };
    }

    try {
        await backgroundAuth.getValidAccessToken();
    } catch (error) {
        await chrome.storage.local.set({ collectJob: { ...job, status: 'error', error: error.message } });
        await setCollectState({ running: false, status: 'error', ok: false, error: error.message, message: error.message === 'DEVICE_LINKING_REQUIRED' ? 'Liaison requise : liez votre compte, puis reprenez la collecte.' : error.message });
        throw error;
    }
    await chrome.alarms.clear(RESUME_ALARM);

    runCollector(new LinkXPCollector(backgroundAuth, null, job));
    return true;
}

async function pauseCollection() {
    await chrome.alarms.clear(RESUME_ALARM);

    if (activeCollector) {
        activeCollector.requestStop();
        await setCollectState({ message: 'Mise en pause après la publication en cours…' });
        return true;
    }

    // Reprise programmée (interruption ou plafond du jour) : annulée
    const job = await LinkXPCollector.loadJob();
    if (job && ['running', 'daily_cap'].includes(job.status)) {
        await chrome.storage.local.set({ collectJob: { ...job, status: 'paused', endedAt: Date.now() } });
        await setCollectState({ running: false, status: 'paused', message: COLLECT_END_MESSAGES.paused });
        return true;
    }
    return false;
}

// ========================================
// Collecte automatique (LXP-75)
// Une fois par intervalle (7 jours, fixé par l'app), si le réglage du membre l'autorise et qu'un onglet LinkedIn
// est ouvert : pas d'onglet ouvert sans l'utilisateur, ni de page de connexion prise pour un blocage.
// Même passage qu'une collecte manuelle : rythme discret, plafond du jour, arrêt sur blocage.
// ========================================

/**
 * Intervalle entre deux collectes automatiques. Une version non empaquetée peut le raccourcir pour tester :
 *   chrome.storage.local.set({ devAutoCollectIntervalMinutes: 5 })
 * Ignoré sur une installation du Store.
 */
async function autoCollectIntervalMs(days) {
    if (!('update_url' in chrome.runtime.getManifest())) {
        const { [DEV_AUTO_INTERVAL_KEY]: minutes } = await chrome.storage.local.get(DEV_AUTO_INTERVAL_KEY);
        if (Number.isFinite(minutes) && minutes > 0) return minutes * 60 * 1000;
    }
    const safeDays = Number.isFinite(days) && days >= 1 ? days : DEFAULT_AUTO_COLLECT_DAYS;
    return safeDays * DAY_MS;
}

// Réglages lus sur l'API et gardés pour la popup ; lève DEVICE_LINKING_REQUIRED si le compte n'est pas lié
async function fetchAutoCollectSettings() {
    const response = await backgroundAuth.apiRequest('GET', '/linkedin/settings');
    const settings = {
        autoCollect: response?.data?.autoCollect === true,
        intervalDays: response?.data?.autoCollectIntervalDays ?? DEFAULT_AUTO_COLLECT_DAYS,
        checkedAt: Date.now(),
    };
    await chrome.storage.local.set({ [AUTO_COLLECT_SETTINGS_KEY]: settings });
    return settings;
}

// Fin de la pause utilisateur, au-delà de laquelle la collecte automatique peut repartir (nouveau passage)
function pauseExpiresAt(job) {
    return (job.endedAt || job.lastLinkedInCall || 0) + AUTO_COLLECT_AFTER_PAUSE_MS;
}

/**
 * Date de la prochaine collecte automatique possible, ou null si elle est suspendue (blocage LinkedIn : seule une
 * relance manuelle la réactive). Passage en cours ou au plafond : la date normale, la collecte en cours la repousse.
 */
async function nextAutoCollectAt(intervalDays) {
    const job = await LinkXPCollector.loadJob();
    if (job?.status === 'blocked') return null;
    const next = await lastCollectAt() + await autoCollectIntervalMs(intervalDays);
    return job?.status === 'paused' ? Math.max(next, pauseExpiresAt(job)) : next;
}

async function lastCollectAt() {
    const { [LAST_COLLECT_KEY]: last, collectState } = await chrome.storage.local.get([LAST_COLLECT_KEY, 'collectState']);
    // Installation antérieure à la 1.3.6 : date du dernier passage connu
    return last || collectState?.startedAt || collectState?.finishedAt || 0;
}

/**
 * Lance une collecte automatique si elle est due. Renvoie la raison de la décision (appelable depuis la console
 * du service worker pour tester : await maybeAutoCollect()).
 * Vérifications sans requête d'abord ; l'API n'est interrogée qu'une fois l'intervalle écoulé.
 */
async function maybeAutoCollect() {
    if (activeCollector) return 'collecte déjà en cours';

    // Passage en cours, au plafond (reprise prévue) ou arrêté sur un blocage LinkedIn : rien de nouveau. Après un
    // blocage, seule une collecte relancée à la main repart. Pause utilisateur : bloquante 24 h, puis la collecte
    // automatique repart sur un nouveau passage (inventaire compris, la file en pause pouvant être ancienne).
    const job = await LinkXPCollector.loadJob();
    if (job && ['running', 'daily_cap', 'blocked'].includes(job.status)) return `passage ${job.status}`;
    if (job?.status === 'paused' && Date.now() < pauseExpiresAt(job)) return 'passage paused depuis moins de 24 h';

    if (!(await backgroundAuth.isLinked())) return 'compte non lié';

    const last = await lastCollectAt();
    const { [AUTO_COLLECT_SETTINGS_KEY]: cached } = await chrome.storage.local.get(AUTO_COLLECT_SETTINGS_KEY);
    if (Date.now() - last < await autoCollectIntervalMs(cached?.intervalDays)) return 'pas encore due';

    const tabs = await chrome.tabs.query({ url: 'https://www.linkedin.com/*' });
    if (!tabs.length) return 'aucun onglet LinkedIn ouvert';

    let settings;
    try {
        settings = await fetchAutoCollectSettings();
    } catch (error) {
        return `réglages illisibles (${error.message})`;
    }
    if (!settings.autoCollect) return 'désactivée dans le compte LinkXP';
    if (Date.now() - last < await autoCollectIntervalMs(settings.intervalDays)) return 'pas encore due';

    try {
        return await startCollection('auto') ? 'lancée' : 'non lancée';
    } catch (error) {
        return `non lancée (${error.message})`;
    }
}

chrome.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === RESUME_ALARM) {
        resumeCollection(true).catch(error => console.error('Reprise de la collecte impossible:', error));
    }
    if (alarm.name === AUTO_COLLECT_ALARM) {
        maybeAutoCollect()
            .then(reason => console.log('Collecte automatique :', reason))
            .catch(error => console.error('Collecte automatique impossible:', error));
    }
});

// Alarme créée une fois ; elle survit aux redémarrages du service worker et de Chrome
chrome.alarms.get(AUTO_COLLECT_ALARM).then(alarm => alarm || chrome.alarms.create(AUTO_COLLECT_ALARM, {
    delayInMinutes: 5,
    periodInMinutes: AUTO_COLLECT_CHECK_MINUTES,
})).catch(error => console.error('Alarme de collecte automatique:', error));

// Au démarrage du service worker (Chrome relancé, sortie de veille, arrêt pour inactivité) : une collecte
// « en cours » a été interrompue et reprend seule après un délai ; au plafond du jour, elle reprend le lendemain
(async () => {
    // chrome.storage.session est vidé à la fermeture de Chrome : vide ici, c'est Chrome qui vient de démarrer ;
    // sinon, c'est le service worker seul qui a été arrêté puis relancé
    const { swStarted } = await chrome.storage.session.get('swStarted');
    await chrome.storage.session.set({ swStarted: Date.now() });

    const job = await LinkXPCollector.loadJob();
    if (activeCollector) {
        return;
    }
    if (job?.status === 'running') {
        // Plusieurs redémarrages avant la reprise : on garde la première interruption
        if (!job.resume) {
            const { [LINKXP_HEARTBEAT_KEY]: heartbeat } = await chrome.storage.local.get(LINKXP_HEARTBEAT_KEY);
            const since = Math.max(heartbeat || 0, job.lastLinkedInCall || 0) || null;
            job.resume = { cause: swStarted ? 'sw_restart' : 'browser_start', since };
            await chrome.storage.local.set({ collectJob: job });
        }
        await scheduleResume(Date.now() + linkxpRandomBetween(LINKXP_COLLECT.RESUME_DELAY_MS));
        await setCollectState({ running: true, status: 'running', message: 'Collecte interrompue : reprise automatique dans un instant…' });
        return;
    }
    if (job?.status === 'daily_cap' && !(await chrome.alarms.get(RESUME_ALARM))) {
        await scheduleResume(nextDayResumeTime());
        return;
    }
    // État d'une version précédente sans passage persisté
    const { collectState } = await chrome.storage.local.get('collectState');
    if (collectState?.running && !job) {
        await setCollectState({ running: false, ok: false, finishedAt: Date.now(), message: 'Collecte interrompue, relancez-la.' });
    }
})().catch(error => console.error('Erreur reprise de collecte:', error));

// Gestion des erreurs globales
self.addEventListener('error', (event) => {
    console.error('Erreur dans le service worker:', event.error);
});

self.addEventListener('unhandledrejection', (event) => {
    console.error('Promise rejetée:', event.reason);
});
