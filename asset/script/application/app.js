// =========================================================================
// 1. CONFIG FIREBASE (AUTH + FIRESTORE) & APPLICATION STATE
// =========================================================================
const firebaseConfig = {
    apiKey: "AIzaSyCMCJL-0uN1uhqB4xnK0TpIw13cGZEvYfo",
    authDomain: "mona-finance-2d09c.firebaseapp.com",
    projectId: "mona-finance-2d09c",
    storageBucket: "mona-finance-2d09c.firebasestorage.app",
    messagingSenderId: "436142712801",
    appId: "1:436142712801:web:2e1a48565b135fe68fd4a0",
    measurementId: "G-VW99ZB4BSD"
};

let db = null;
let auth = null;
let isFirebaseActive = false;

try {
    if (typeof firebase !== 'undefined' && firebaseConfig.apiKey && !firebaseConfig.apiKey.includes("PASTE_")) {
        firebase.initializeApp(firebaseConfig);
        auth = firebase.auth();
        db = firebase.firestore();
        isFirebaseActive = true;
    }
} catch (e) {
    console.warn("Mode Lokal Aktif:", e.message || e);
}

let currentUser = null; // { uid, username, nickname }
let unsubscribeFirestore = null;
let isSyncInProgress = false;
let hasPendingSync = false;
let pendingSyncResolvers = [];
let localRevision = 0;
let isGuestNoticeDismissed = false;
let useGoalFundsForExpense = false;

let goals = [];
let dailyLogs = [];
let userSettings = sanitizeSettingsObject(null);

// =========================================================================
// 1B. THEME-AWARE SYSTEM ALERT MODAL (PENGGANTI BROWSER ALERT)
// =========================================================================
function showThemeAlert(message, title = 'Informasi Sistem', variant = 'info') {
    return new Promise(resolve => {
        const modal = document.getElementById('systemAlertModal');
        const titleEl = document.getElementById('systemAlertTitle');
        const msgEl = document.getElementById('systemAlertMessage');
        const badgeEl = document.getElementById('systemAlertBadge');
        const okBtn = document.getElementById('btnSystemAlertOk');

        if (!modal || !titleEl || !msgEl || !okBtn) {
            resolve();
            return;
        }

        titleEl.textContent = title;
        msgEl.textContent = String(message || '');

        if (badgeEl) {
            badgeEl.className = 'alert-modal-badge';
            if (variant === 'success') {
                badgeEl.classList.add('success');
                badgeEl.textContent = 'Berhasil';
            } else if (variant === 'error') {
                badgeEl.classList.add('error');
                badgeEl.textContent = 'Perhatian';
            } else if (variant === 'warning') {
                badgeEl.classList.add('warning');
                badgeEl.textContent = 'Peringatan';
            } else {
                badgeEl.textContent = 'Notifikasi';
            }
        }

        modal.classList.add('active');
        setTimeout(() => okBtn.focus(), 30);

        const cleanup = () => {
            modal.classList.remove('active');
            okBtn.removeEventListener('click', onOk);
            document.removeEventListener('keydown', onKey);
            resolve();
        };

        const onOk = () => cleanup();
        const onKey = (e) => {
            if (e.key === 'Escape' || e.key === 'Enter') {
                e.preventDefault();
                cleanup();
            }
        };

        okBtn.addEventListener('click', onOk);
        document.addEventListener('keydown', onKey);
    });
}

// =========================================================================
// 2. THEME SYSTEM ENGINE (4 THEMES + RETRO TERMINAL LIGHT/DARK SHADE)
// =========================================================================
function readSavedRetroShade() {
    try {
        const shade = localStorage.getItem('mona_retro_modern_shade');
        return (shade === 'dark') ? 'dark' : 'light';
    } catch (e) {
        return 'light';
    }
}

function setTheme(theme, shadeOverride = null) {
    const validThemes = ['light', 'dark', 'retro', 'retro-modern'];
    const chosen = validThemes.includes(theme) ? theme : 'light';
    const shade = (shadeOverride === 'light' || shadeOverride === 'dark')
        ? shadeOverride
        : readSavedRetroShade();

    document.body.classList.remove('dark-mode', 'retro-mode', 'retro-modern-light', 'retro-modern-dark');
    if (chosen === 'dark') {
        document.body.classList.add('dark-mode');
    } else if (chosen === 'retro') {
        document.body.classList.add('retro-mode');
    } else if (chosen === 'retro-modern') {
        document.body.classList.add(shade === 'dark' ? 'retro-modern-dark' : 'retro-modern-light');
    }

    try {
        localStorage.setItem('mona_theme', chosen);
        localStorage.setItem('mona_retro_modern_shade', shade);
    } catch (e) {
        // Fallback jika penyimpanan dibatasi
    }

    const btnLight = document.getElementById('btnThemeLight');
    const btnDark = document.getElementById('btnThemeDark');
    const btnRetro = document.getElementById('btnThemeRetro');
    const btnRetroModern = document.getElementById('btnThemeRetroModern');

    if (btnLight) btnLight.classList.toggle('active', chosen === 'light');
    if (btnDark) btnDark.classList.toggle('active', chosen === 'dark');
    if (btnRetro) btnRetro.classList.toggle('active', chosen === 'retro');
    if (btnRetroModern) btnRetroModern.classList.toggle('active', chosen === 'retro-modern');

    const subToggle = document.getElementById('appRetroSubToggle');
    const btnShadeLight = document.getElementById('btnRetroShadeLight');
    const btnShadeDark = document.getElementById('btnRetroShadeDark');
    if (subToggle) {
        subToggle.style.display = (chosen === 'retro-modern') ? 'inline-flex' : 'none';
    }
    if (btnShadeLight) btnShadeLight.classList.toggle('active', shade === 'light');
    if (btnShadeDark) btnShadeDark.classList.toggle('active', shade === 'dark');

    updateAllCalculations();
}

function initTheme() {
    let savedTheme = 'light';
    try {
        savedTheme = localStorage.getItem('mona_theme') || 'light';
    } catch (e) {
        savedTheme = 'light';
    }
    setTheme(savedTheme, readSavedRetroShade());
}

// =========================================================================
// 3. PARSING & LOCAL CALENDAR UTILITIES
// =========================================================================
function parseMoneyInput(val) {
    if (val === null || val === undefined || val === '') return 0;
    if (typeof val === 'number') return sanitizeFiniteAmount(val);
    const cleaned = val.toString().replace(/[^0-9]/g, '');
    return cleaned === '' ? 0 : sanitizeFiniteAmount(parseFloat(cleaned));
}

function formatRupiah(number, showCents = true) {
    if (number === null || number === undefined || !Number.isFinite(number)) number = 0;
    const isNeg = number < 0;
    const absVal = Math.abs(number);
    const parts = absVal.toFixed(showCents ? 2 : 0).split('.');
    const integerPart = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, '.');
    const prefix = isNeg ? '-Rp' : 'Rp';
    return showCents ? `${prefix}${integerPart},${parts[1]}` : `${prefix}${integerPart}`;
}

function formatInputValue(inputElem) {
    if (!inputElem) return;
    const rawVal = parseMoneyInput(inputElem.value);
    inputElem.value = rawVal ? rawVal.toLocaleString('id-ID') : '';
}

function setupMoneyInputFormatting() {
    document.querySelectorAll('.money-input').forEach(elem => {
        elem.setAttribute('inputmode', 'numeric');
        elem.setAttribute('pattern', '[0-9.]*');
        elem.addEventListener('input', function() {
            const cursorOffset = this.value.length - (this.selectionEnd || 0);
            formatInputValue(this);
            const newCursor = Math.max(0, this.value.length - cursorOffset);
            if (this.setSelectionRange) this.setSelectionRange(newCursor, newCursor);
        });
    });
}

function getISOWeekNumber(d) {
    const date = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
    const dayNum = date.getUTCDay() || 7;
    date.setUTCDate(date.getUTCDate() + 4 - dayNum);
    const yearStart = new Date(Date.UTC(date.getUTCFullYear(), 0, 1));
    return Math.ceil((((date - yearStart) / 86400000) + 1) / 7);
}

function getDateFromISOWeek(w, y) {
    const simple = new Date(y, 0, 1 + (w - 1) * 7);
    const dow = simple.getDay();
    const ISOweekStart = simple;
    if (dow <= 4) ISOweekStart.setDate(simple.getDate() - simple.getDay() + 1);
    else ISOweekStart.setDate(simple.getDate() + 8 - simple.getDay());
    return ISOweekStart;
}

// =========================================================================
// 4. ACCOUNT BALANCE & GOAL STORE GROUPING ENGINE
// =========================================================================
function ensureDefaultAccount() {
    if (!Array.isArray(userSettings.accounts) || userSettings.accounts.length === 0) {
        userSettings.accounts = [{ id: 'acc_main', name: 'Kas Utama', type: 'Rekening Utama', initialBalance: 0 }];
    }
}

function getGoalStoreGroups() {
    const groupsMap = new Map();
    goals.forEach((g) => {
        const key = normalizeStoreKey(g.storeIn);
        const label = formatNormalizedStoreLabel(g.storeIn);
        const bal = sanitizeFiniteAmount(g.current);
        if (!groupsMap.has(key)) {
            groupsMap.set(key, {
                key,
                label,
                totalBalance: 0,
                goals: []
            });
        }
        const entry = groupsMap.get(key);
        entry.totalBalance = sanitizeFiniteAmount(entry.totalBalance + bal);
        entry.goals.push(g);
    });
    return Array.from(groupsMap.values());
}

function findGoalStoreGroupByKey(storeKey) {
    const normalized = normalizeStoreKey(storeKey);
    return getGoalStoreGroups().find(grp => grp.key === normalized) || null;
}

function calculateAccountBalances() {
    ensureDefaultAccount();
    const balances = {};
    userSettings.accounts.forEach(acc => {
        balances[acc.id] = Number(acc.initialBalance) || 0;
    });

    const defaultAccId = userSettings.accounts[0].id;

    dailyLogs.forEach(log => {
        const amt = Number(log.amount) || 0;
        const srcId = log.accountId || defaultAccId;
        const isGoalSource = String(srcId).startsWith('GOAL_') || (Array.isArray(log.goalAllocations) && log.goalAllocations.length > 0);

        if (log.type === 'PEMASUKAN' || log.type === 'TRANSFER_IN') {
            if (Object.prototype.hasOwnProperty.call(balances, srcId)) balances[srcId] += amt;
            else balances[defaultAccId] += amt;
        } else if (log.type === 'PENGELUARAN') {
            if (!isGoalSource) {
                if (Object.prototype.hasOwnProperty.call(balances, srcId)) balances[srcId] -= amt;
                else balances[defaultAccId] -= amt;
            }
        } else if (log.type === 'TABUNGAN_GOAL' || log.type === 'TRANSFER_OUT') {
            if (Object.prototype.hasOwnProperty.call(balances, srcId)) balances[srcId] -= amt;
            else balances[defaultAccId] -= amt;
        }
    });

    return balances;
}

function getAccountNameById(accId, logRef = null) {
    if (logRef && logRef.type === 'PENGELUARAN' && Array.isArray(logRef.goalAllocations) && logRef.goalAllocations.length > 0) {
        const storeLabel = logRef.goalStoreLabel || formatNormalizedStoreLabel(logRef.goalAllocations[0].storeKey);
        return `Impian (${storeLabel})`;
    }
    if (!accId) return userSettings.accounts[0]?.name || 'Kas Utama';
    if (String(accId).startsWith('GOAL_STORE_')) {
        const rawKey = String(accId).replace('GOAL_STORE_', '');
        const grp = findGoalStoreGroupByKey(rawKey);
        return grp ? `Impian (${grp.label})` : `Impian (${formatNormalizedStoreLabel(rawKey)})`;
    }
    if (String(accId).startsWith('GOAL_')) {
        const gid = Number(String(accId).replace('GOAL_', ''));
        const g = goals.find(x => x.id === gid);
        return g ? `Impian: ${g.name}` : 'Tabungan Impian (Terarsip)';
    }
    const found = userSettings.accounts.find(a => a.id === accId);
    return found ? found.name : (userSettings.accounts[0]?.name || 'Kas Utama');
}

// =========================================================================
// 5. DETERMINISTIC GOAL ALLOCATION & REVERSAL ENGINE
// =========================================================================
function computeDeterministicGoalAllocations(storeKey, totalAmount) {
    const cleanAmount = sanitizeFiniteAmount(totalAmount);
    if (cleanAmount <= 0) {
        return { ok: false, reason: 'Nominal pengeluaran harus lebih besar dari Rp0.', allocations: [], group: null };
    }

    const group = findGoalStoreGroupByKey(storeKey);
    if (!group || group.goals.length === 0) {
        return { ok: false, reason: 'Kelompok tempat penyimpanan Tabungan Impian tidak ditemukan.', allocations: [], group: null };
    }

    if (cleanAmount > group.totalBalance) {
        return {
            ok: false,
            reason: `Saldo gabungan Tabungan Impian di "${group.label}" (${formatRupiah(group.totalBalance, false)}) tidak mencukupi untuk penarikan ${formatRupiah(cleanAmount, false)}.`,
            allocations: [],
            group
        };
    }

    let remaining = cleanAmount;
    const allocations = [];

    for (let i = 0; i < group.goals.length && remaining > 0; i++) {
        const goal = group.goals[i];
        const available = sanitizeFiniteAmount(goal.current);
        if (available <= 0) continue;

        const take = Math.min(available, remaining);
        if (take > 0) {
            allocations.push({
                goalId: goal.id,
                goalName: goal.name,
                storeKey: group.key,
                amount: sanitizeFiniteAmount(take)
            });
            remaining = sanitizeFiniteAmount(remaining - take);
        }
    }

    const allocatedSum = sanitizeFiniteAmount(allocations.reduce((acc, item) => acc + (Number(item.amount) || 0), 0));
    if (remaining > 0 || allocatedSum !== cleanAmount) {
        return {
            ok: false,
            reason: 'Alokasi dana tidak dapat dipenuhi secara penuh dari saldo target yang tersedia.',
            allocations: [],
            group
        };
    }

    return { ok: true, allocations, group };
}

function applyGoalAllocations(allocations) {
    if (!Array.isArray(allocations)) return;
    allocations.forEach(alloc => {
        const g = goals.find(x => x.id === Number(alloc.goalId));
        if (g) {
            const take = sanitizeFiniteAmount(alloc.amount);
            g.current = sanitizeFiniteAmount(Math.max(0, (Number(g.current) || 0) - take));
        }
    });
}

function revertLogEffectOnGoals(log) {
    if (!log) return;
    const amt = Number(log.amount) || 0;

    if (log.type === 'TABUNGAN_GOAL' && String(log.category).startsWith('GOAL_')) {
        const gid = Number(String(log.category).replace('GOAL_', ''));
        const g = goals.find(x => x.id === gid);
        if (g) g.current = sanitizeFiniteAmount(Math.max(0, (Number(g.current) || 0) - amt));
        return;
    }

    if (log.type === 'PENGELUARAN') {
        if (Array.isArray(log.goalAllocations) && log.goalAllocations.length > 0) {
            log.goalAllocations.forEach(alloc => {
                const g = goals.find(x => x.id === Number(alloc.goalId));
                if (g) {
                    g.current = sanitizeFiniteAmount((Number(g.current) || 0) + (Number(alloc.amount) || 0));
                }
            });
            return;
        }
        if (String(log.accountId).startsWith('GOAL_') && !String(log.accountId).startsWith('GOAL_STORE_')) {
            const gid = Number(String(log.accountId).replace('GOAL_', ''));
            const g = goals.find(x => x.id === gid);
            if (g) g.current = sanitizeFiniteAmount((Number(g.current) || 0) + amt);
        }
    }
}

// =========================================================================
// 6. DATA PERSISTENCE & SERIALIZED QUEUE CLOUD SYNC ENGINE
// =========================================================================
function initApp() {
    initTheme();
    try {
        localStorage.removeItem('mona_user_session');
        localStorage.removeItem('mona_registered_accounts');
    } catch (e) {}

    const todayObj = new Date();
    const todayStr = getLocalDateString(todayObj);
    document.getElementById('dailyDate').value = todayStr;
    document.getElementById('filterMonthVal').value = todayStr.substring(0, 7);

    const weekNum = getISOWeekNumber(todayObj);
    document.getElementById('filterWeekVal').value = `${todayObj.getFullYear()}-W${weekNum < 10 ? '0' + weekNum : weekNum}`;
    document.getElementById('filterStartDate').value = todayStr.substring(0, 8) + '01';
    document.getElementById('filterEndDate').value = todayStr;

    if (isFirebaseActive && auth) {
        auth.onAuthStateChanged(async (firebaseUser) => {
            if (firebaseUser) {
                const email = firebaseUser.email || '';
                const extractedUsername = cleanAlphaNum(email.split('@')[0]);
                currentUser = {
                    uid: firebaseUser.uid,
                    username: extractedUsername,
                    nickname: normalizePlainText(firebaseUser.displayName, 32) || extractedUsername
                };
                loadLocalData(firebaseUser.uid);
                updateAuthUI('syncing');
                setupFirestoreSync();
            } else {
                if (unsubscribeFirestore) {
                    unsubscribeFirestore();
                    unsubscribeFirestore = null;
                }
                currentUser = null;
                localRevision = 0;
                updateAuthUI('offline');
                loadLocalData(null);
            }
        });
    } else {
        updateAuthUI('offline');
        loadLocalData(null);
    }
}

function loadLocalData(uid = null) {
    try {
        let rawGoals, rawLogs, rawSettings, rawRev;
        if (uid) {
            const prefix = `mona_uid_${uid}_`;
            rawGoals = JSON.parse(localStorage.getItem(`${prefix}goals_v14`) || '[]');
            rawLogs = JSON.parse(localStorage.getItem(`${prefix}daily_logs_v14`) || '[]');
            rawSettings = JSON.parse(localStorage.getItem(`${prefix}settings_v14`) || 'null');
            rawRev = localStorage.getItem(`${prefix}revision_v14`) || '0';
        } else {
            rawGoals = JSON.parse(localStorage.getItem('mona_goals_v14') || '[]');
            rawLogs = JSON.parse(localStorage.getItem('mona_daily_logs_v14') || '[]');
            rawSettings = JSON.parse(localStorage.getItem('mona_settings_v14') || 'null');
            rawRev = localStorage.getItem('mona_guest_revision_v14') || '0';
        }

        localRevision = Number(rawRev) || 0;
        goals = Array.isArray(rawGoals) ? rawGoals.slice(0, MAX_GOALS_COUNT).map((g, i) => sanitizeGoalObject(g, i)).filter(Boolean) : [];
        dailyLogs = Array.isArray(rawLogs) ? rawLogs.slice(0, MAX_LOGS_COUNT).map((l, i) => sanitizeLogObject(l, i)).filter(Boolean) : [];
        userSettings = sanitizeSettingsObject(rawSettings);
    } catch (e) {
        goals = [];
        dailyLogs = [];
        userSettings = sanitizeSettingsObject(null);
    }
    ensureDefaultAccount();
    refreshAllViews();
}

function persistLocalCache() {
    try {
        if (currentUser) {
            const prefix = `mona_uid_${currentUser.uid}_`;
            localStorage.setItem(`${prefix}goals_v14`, JSON.stringify(goals));
            localStorage.setItem(`${prefix}daily_logs_v14`, JSON.stringify(dailyLogs));
            localStorage.setItem(`${prefix}settings_v14`, JSON.stringify(userSettings));
            localStorage.setItem(`${prefix}revision_v14`, String(localRevision));
        } else {
            localStorage.setItem('mona_goals_v14', JSON.stringify(goals));
            localStorage.setItem('mona_daily_logs_v14', JSON.stringify(dailyLogs));
            localStorage.setItem('mona_settings_v14', JSON.stringify(userSettings));
            localStorage.setItem('mona_guest_revision_v14', String(localRevision));
        }
        return true;
    } catch (err) {
        console.warn('Penyimpanan lokal penuh atau dibatasi:', err);
        return false;
    }
}

function saveData() {
    localRevision += 1;
    const localSaved = persistLocalCache();
    if (!localSaved) {
        showThemeAlert(
            'Kapasitas penyimpanan browser penuh atau dibatasi. Perubahan berisiko tidak tersimpan secara lokal.',
            'Peringatan Penyimpanan Lokal',
            'warning'
        );
    }

    if (!(currentUser && isFirebaseActive && db && auth && auth.currentUser)) {
        return Promise.resolve(localSaved);
    }

    return new Promise((resolve) => {
        pendingSyncResolvers.push(resolve);
        if (isSyncInProgress) {
            hasPendingSync = true;
            return;
        }
        flushSyncQueue();
    });
}

async function flushSyncQueue() {
    if (isSyncInProgress) return;
    isSyncInProgress = true;

    while (true) {
        hasPendingSync = false;
        const batchResolvers = pendingSyncResolvers.splice(0, pendingSyncResolvers.length);

        if (!(currentUser && isFirebaseActive && db && auth && auth.currentUser)) {
            batchResolvers.forEach(r => r(false));
            break;
        }

        updateAuthUI('syncing');
        let success = false;
        try {
            await db.collection('users').doc(auth.currentUser.uid).set({
                nickname: normalizePlainText(currentUser.nickname, 32),
                username: cleanAlphaNum(currentUser.username),
                goals: goals.slice(0, MAX_GOALS_COUNT),
                dailyLogs: dailyLogs.slice(0, MAX_LOGS_COUNT),
                userSettings: userSettings,
                revision: localRevision,
                updatedAt: firebase.firestore.FieldValue.serverTimestamp()
            }, { merge: true });
            updateAuthUI('online');
            success = true;
        } catch (err) {
            console.error('Gagal menyinkronkan ke Firestore:', err);
            updateAuthUI('error');
            success = false;
        }

        batchResolvers.forEach(r => r(success));

        if (!hasPendingSync && pendingSyncResolvers.length === 0) {
            break;
        }
    }

    isSyncInProgress = false;
}

function setupFirestoreSync() {
    if (!currentUser || !isFirebaseActive || !db || !auth || !auth.currentUser) return;
    if (unsubscribeFirestore) unsubscribeFirestore();

    const uid = auth.currentUser.uid;
    unsubscribeFirestore = db.collection('users').doc(uid).onSnapshot((doc) => {
        if (doc.metadata.hasPendingWrites || isSyncInProgress) return;

        if (doc.exists) {
            const data = doc.data() || {};
            const remoteRev = Number(data.revision) || 0;
            if (remoteRev < localRevision && localRevision > 0) {
                saveData();
                return;
            }
            localRevision = remoteRev;

            if (typeof data.nickname === 'string' && data.nickname.trim()) {
                currentUser.nickname = normalizePlainText(data.nickname, 32);
            }
            if (typeof data.username === 'string' && data.username.trim()) {
                currentUser.username = cleanAlphaNum(data.username);
            }
            goals = Array.isArray(data.goals) ? data.goals.slice(0, MAX_GOALS_COUNT).map((g, i) => sanitizeGoalObject(g, i)).filter(Boolean) : [];
            dailyLogs = Array.isArray(data.dailyLogs) ? data.dailyLogs.slice(0, MAX_LOGS_COUNT).map((l, i) => sanitizeLogObject(l, i)).filter(Boolean) : [];
            userSettings = sanitizeSettingsObject(data.userSettings);
            ensureDefaultAccount();
            persistLocalCache();
            updateAuthUI('online');
            refreshAllViews();
        } else {
            saveData().then(() => refreshAllViews());
        }
    }, (error) => {
        console.error('Firestore listener error:', error);
        updateAuthUI('error');
    });
}

function refreshAllViews() {
    renderAvatarUI();
    updateTransactionFormOptions();
    renderGoals();
    renderDailyLogs();
    updateAllCalculations();
}

// =========================================================================
// 7. PROFIL TERPISAH, AUTH MODAL TERPISAH, AVATAR & MULTI-TABUNGAN
// =========================================================================
function switchProfileSection(sec) {
    ['PROFILE', 'SECURITY', 'SAVINGS', 'PREFS'].forEach(key => {
        const cap = key.charAt(0) + key.slice(1).toLowerCase();
        const tabEl = document.getElementById(`profTab${cap}`);
        const secEl = document.getElementById(`profSection${cap}`);
        if (tabEl) tabEl.classList.toggle('active', key === sec);
        if (secEl) secEl.style.display = (key === sec) ? 'block' : 'none';
    });

    if (sec === 'SAVINGS') renderSavingsAccountManager();
    if (sec === 'PREFS') {
        document.getElementById('inputDailyLimit').value = userSettings.dailyLimit ? userSettings.dailyLimit.toLocaleString('id-ID') : '';
        document.getElementById('inputMonthlyLimit').value = userSettings.monthlyLimit ? userSettings.monthlyLimit.toLocaleString('id-ID') : '';
    }
}

function openProfileModal(targetTab = 'PROFILE') {
    document.getElementById('avatarUploadMsg').textContent = '';
    if (document.getElementById('profileEditMsg')) document.getElementById('profileEditMsg').textContent = '';
    if (document.getElementById('oldPasswordForChange')) document.getElementById('oldPasswordForChange').value = '';
    if (document.getElementById('newPasswordInput')) document.getElementById('newPasswordInput').value = '';
    if (document.getElementById('oldPasswordForDelete')) document.getElementById('oldPasswordForDelete').value = '';

    renderAvatarUI();

    const guestNotice = document.getElementById('profileGuestNoticeBox');
    const editFormBox = document.getElementById('profileIdentityEditBox');
    const secLoggedIn = document.getElementById('securityLoggedInBox');
    const secGuest = document.getElementById('securityGuestBox');

    if (currentUser) {
        if (guestNotice) guestNotice.style.display = 'none';
        if (editFormBox) editFormBox.style.display = 'block';
        if (secLoggedIn) secLoggedIn.style.display = 'block';
        if (secGuest) secGuest.style.display = 'none';

        document.getElementById('editProfileNickname').value = normalizePlainText(currentUser.nickname, 32);
        document.getElementById('editProfileUsername').value = `@${cleanAlphaNum(currentUser.username)}`;
        document.getElementById('loggedInUserText').textContent = `${normalizePlainText(currentUser.nickname, 32)} (@${cleanAlphaNum(currentUser.username)})`;
    } else {
        if (guestNotice) guestNotice.style.display = 'block';
        if (editFormBox) editFormBox.style.display = 'none';
        if (secLoggedIn) secLoggedIn.style.display = 'none';
        if (secGuest) secGuest.style.display = 'block';
    }

    const mapped = (targetTab === 'TAB_ACCOUNTS' || targetTab === 'SAVINGS') ? 'SAVINGS'
    : (targetTab === 'LIMITS' || targetTab === 'PREFS') ? 'PREFS'
    : (targetTab === 'SECURITY') ? 'SECURITY'
    : 'PROFILE';

    switchProfileSection(mapped);
    document.getElementById('profileModal').classList.add('active');
}

function closeProfileModal() {
    document.getElementById('profileModal').classList.remove('active');
}

function switchAuthMode(mode) {
    const tabLogin = document.getElementById('tabSwitchLogin');
    const tabReg = document.getElementById('tabSwitchRegister');
    const formLogin = document.getElementById('formLoginMode');
    const formReg = document.getElementById('formRegisterMode');

    tabLogin.classList.toggle('active', mode === 'LOGIN');
    tabReg.classList.toggle('active', mode === 'REGISTER');
    formLogin.style.display = (mode === 'LOGIN') ? 'block' : 'none';
    formReg.style.display = (mode === 'REGISTER') ? 'block' : 'none';
}

function openAuthModal(defaultMode = 'LOGIN') {
    closeProfileModal();
    document.getElementById('loginNickname').value = '';
    document.getElementById('loginPassword').value = '';
    document.getElementById('regUsername').value = '';
    document.getElementById('regNickname').value = '';
    document.getElementById('regPassword').value = '';
    switchAuthMode(defaultMode);
    document.getElementById('authModal').classList.add('active');
}

function closeAuthModal() {
    document.getElementById('authModal').classList.remove('active');
}

async function handleUpdateProfileIdentity(e) {
    e.preventDefault();
    if (!currentUser || !auth || !auth.currentUser) return;

    const newNickname = normalizePlainText(document.getElementById('editProfileNickname').value, 32);
    const msgEl = document.getElementById('profileEditMsg');

    if (!newNickname) {
        await showThemeAlert('Nama tampilan tidak boleh kosong.', 'Validasi Profil', 'warning');
        return;
    }

    const btn = document.getElementById('btnSaveProfileIdentity');
    if (btn) btn.disabled = true;

    try {
        await auth.currentUser.updateProfile({ displayName: newNickname });
        currentUser.nickname = newNickname;
        const ok = await saveData();
        updateAuthUI(ok ? 'online' : 'error');
        if (msgEl) {
            msgEl.style.color = ok ? 'var(--accent-green)' : 'var(--accent-amber)';
            msgEl.textContent = ok
            ? 'Nama tampilan profil berhasil diperbarui.'
            : 'Tersimpan lokal, namun gagal menyinkronkan ke cloud.';
        }
    } catch (err) {
        if (msgEl) {
            msgEl.style.color = 'var(--accent-rose)';
            msgEl.textContent = 'Gagal memperbarui profil: ' + (err.message || 'Kesalahan sistem.');
        }
    } finally {
        if (btn) btn.disabled = false;
    }
}

async function handleSecureAvatarUpload(event) {
    const file = event.target.files && event.target.files[0];
    const msgEl = document.getElementById('avatarUploadMsg');
    if (!file) return;

    msgEl.style.color = 'var(--text-secondary)';
    msgEl.textContent = 'Memeriksa integritas biner & dimensi berkas...';

    const check = await inspectImageMagicBytes(file);
    if (!check.valid) {
        msgEl.style.color = 'var(--accent-rose)';
        msgEl.textContent = check.reason;
        event.target.value = '';
        return;
    }

    try {
        const cleanDataUrl = await sanitizeAndCompressAvatar(file, check.mime);
        userSettings.avatarDataUrl = cleanDataUrl;
        const ok = await saveData();
        renderAvatarUI();
        if (ok) {
            msgEl.style.color = 'var(--accent-green)';
            msgEl.textContent = 'Foto profil berhasil diverifikasi dan diperbarui.';
        } else {
            msgEl.style.color = 'var(--accent-amber)';
            msgEl.textContent = 'Foto tersimpan lokal, namun sinkronisasi cloud tertunda.';
        }
    } catch (err) {
        msgEl.style.color = 'var(--accent-rose)';
        msgEl.textContent = err.message || 'File gambar ditolak.';
    }
    event.target.value = '';
}

async function removeProfileAvatar() {
    userSettings.avatarDataUrl = '';
    const ok = await saveData();
    renderAvatarUI();
    document.getElementById('avatarUploadMsg').textContent = ok
    ? 'Foto profil dihapus.'
    : 'Foto profil dihapus secara lokal (sinkronisasi cloud tertunda).';
}

function renderAvatarUI() {
    const dataUrl = userSettings.avatarDataUrl;
    const hImg = document.getElementById('headerAvatarImg');
    const hDef = document.getElementById('headerAvatarDefault');
    const mImg = document.getElementById('modalAvatarImg');
    const mDef = document.getElementById('modalAvatarDefault');
    const btnRem = document.getElementById('btnRemoveAvatar');

    if (dataUrl && /^data:image\/(png|jpeg);base64,/.test(dataUrl)) {
        if (hImg) { hImg.src = dataUrl; hImg.style.display = 'block'; }
        if (hDef) hDef.style.display = 'none';
        if (mImg) { mImg.src = dataUrl; mImg.style.display = 'block'; }
        if (mDef) mDef.style.display = 'none';
        if (btnRem) btnRem.style.display = 'inline-flex';
    } else {
        if (hImg) { hImg.src = ''; hImg.style.display = 'none'; }
        if (hDef) hDef.style.display = 'block';
        if (mImg) { mImg.src = ''; mImg.style.display = 'none'; }
        if (mDef) mDef.style.display = 'block';
        if (btnRem) btnRem.style.display = 'none';
    }
}

async function handleSavingsModeChange() {
    const mode = document.getElementById('savingsModeSelect').value;
    userSettings.savingsMode = (mode === 'MULTI') ? 'MULTI' : 'SINGLE';
    await saveData();
    renderSavingsAccountManager();
    updateTransactionFormOptions();
    updateAllCalculations();
}

function renderSavingsAccountManager() {
    ensureDefaultAccount();
    const modeSelect = document.getElementById('savingsModeSelect');
    const descEl = document.getElementById('savingsModeDesc');
    const listEl = document.getElementById('accountsManageList');
    const addBox = document.getElementById('addAccountFormBox');

    modeSelect.value = userSettings.savingsMode || 'SINGLE';
    const isMulti = userSettings.savingsMode === 'MULTI';

    descEl.textContent = isMulti
    ? 'Mode Multi Tabungan aktif: Anda dapat mencatat dan melacak sisa saldo pada berbagai bank digital, bank konvensional, e-wallet, maupun tunai secara terpisah.'
    : 'Mode Single Tabungan aktif: Seluruh arus kas dipusatkan pada satu rekening utama.';

    addBox.style.display = isMulti ? 'block' : 'none';
    const balances = calculateAccountBalances();
    const visibleAccounts = isMulti ? userSettings.accounts : [userSettings.accounts[0]];

    listEl.textContent = '';
    visibleAccounts.forEach((acc) => {
        const bal = balances[acc.id] || 0;
        const canDelete = isMulti && userSettings.accounts.length > 1;

        const itemDiv = document.createElement('div');
        itemDiv.className = 'account-manage-item';

        const infoDiv = document.createElement('div');
        infoDiv.style.minWidth = '0';

        const typeDiv = document.createElement('div');
        typeDiv.style.cssText = 'font-size:0.68rem; color:var(--text-muted); font-weight:600; overflow-wrap:anywhere;';
        typeDiv.textContent = acc.type;

        const nameDiv = document.createElement('div');
        nameDiv.style.cssText = 'font-size:0.84rem; font-weight:700; overflow-wrap:anywhere;';
        nameDiv.textContent = acc.name;

        const balDiv = document.createElement('div');
        balDiv.style.cssText = 'font-size:0.78rem; color:var(--accent-blue); font-weight:700; overflow-wrap:anywhere;';
        balDiv.textContent = `Saldo Saat Ini: ${formatRupiah(bal)}`;

        infoDiv.append(typeDiv, nameDiv, balDiv);

        const actionsDiv = document.createElement('div');
        actionsDiv.style.cssText = 'display:flex; gap:5px; flex-shrink:0;';

        const editBtn = document.createElement('button');
        editBtn.type = 'button';
        editBtn.className = 'btn-blue';
        editBtn.style.cssText = 'padding:4px 8px; min-height:28px; font-size:0.72rem;';
        editBtn.textContent = 'Ubah';
        editBtn.addEventListener('click', () => openEditAccountModal(acc.id));
        actionsDiv.appendChild(editBtn);

        if (canDelete) {
            const delBtn = document.createElement('button');
            delBtn.type = 'button';
            delBtn.className = 'btn-rose';
            delBtn.style.cssText = 'padding:4px 8px; min-height:28px; font-size:0.72rem;';
            delBtn.textContent = 'Hapus';
            delBtn.addEventListener('click', () => deleteSavingsAccount(acc.id));
            actionsDiv.appendChild(delBtn);
        }

        itemDiv.append(infoDiv, actionsDiv);
        listEl.appendChild(itemDiv);
    });
}

async function handleAddSavingsAccount() {
    if (userSettings.accounts.length >= MAX_ACCOUNTS_COUNT) {
        await showThemeAlert(`Batas maksimum ${MAX_ACCOUNTS_COUNT} media tabungan telah tercapai.`, 'Batas Media Tabungan', 'warning');
        return;
    }

    const name = normalizePlainText(document.getElementById('newAccName').value, 30);
    const type = normalizePlainText(document.getElementById('newAccType').value, 30);
    const initialBalance = parseMoneyInput(document.getElementById('newAccBalance').value);

    if (!name) {
        await showThemeAlert('Nama media tabungan wajib diisi!', 'Validasi Media Tabungan', 'warning');
        return;
    }

    const btn = document.getElementById('btnAddSavingsAccount');
    if (btn) btn.disabled = true;

    try {
        userSettings.accounts.push({
            id: 'acc_' + generateUniqueNumericId(),
            name,
            type,
            initialBalance
        });

        document.getElementById('newAccName').value = '';
        document.getElementById('newAccBalance').value = '';
        await saveData();
        renderSavingsAccountManager();
        updateTransactionFormOptions();
        updateAllCalculations();
    } finally {
        if (btn) btn.disabled = false;
    }
}

function openEditAccountModal(accId) {
    ensureDefaultAccount();
    const acc = userSettings.accounts.find(a => a.id === accId);
    if (!acc) return;

    const balances = calculateAccountBalances();
    const currentBalance = Number(balances[acc.id]) || 0;

    document.getElementById('editAccId').value = acc.id;
    document.getElementById('editAccName').value = acc.name;

    const typeSelect = document.getElementById('editAccType');
    const hasOption = Array.from(typeSelect.options).some(opt => opt.value === acc.type);
    if (!hasOption && acc.type) {
        const customOpt = document.createElement('option');
        customOpt.value = acc.type;
        customOpt.textContent = acc.type;
        typeSelect.appendChild(customOpt);
    }
    typeSelect.value = acc.type || 'Bank Digital';

    const balInput = document.getElementById('editAccCurrentBalance');
    balInput.value = currentBalance === 0 ? '0' : Math.round(currentBalance).toLocaleString('id-ID');

    document.getElementById('editAccountModal').classList.add('active');
}

function closeEditAccountModal() {
    document.getElementById('editAccountModal').classList.remove('active');
}

async function saveEditAccountModal(e) {
    if (e) e.preventDefault();
    const accId = document.getElementById('editAccId').value;
    const acc = userSettings.accounts.find(a => a.id === accId);
    if (!acc) return;

    const newName = normalizePlainText(document.getElementById('editAccName').value, 30);
    const newType = normalizePlainText(document.getElementById('editAccType').value, 30);
    const rawBalStr = document.getElementById('editAccCurrentBalance').value.trim();

    if (!newName) {
        await showThemeAlert('Nama media tabungan wajib diisi.', 'Validasi Media Tabungan', 'warning');
        return;
    }
    if (!rawBalStr) {
        await showThemeAlert('Nominal saldo saat ini wajib diisi (isi 0 jika kosong).', 'Validasi Saldo', 'warning');
        return;
    }

    const newTargetBalance = parseMoneyInput(rawBalStr);
    const balances = calculateAccountBalances();
    const currentBalance = Number(balances[acc.id]) || 0;
    const oldInitialBalance = Number(acc.initialBalance) || 0;

    const transactionNetDelta = currentBalance - oldInitialBalance;
    const newInitialBalance = sanitizeFiniteAmount(newTargetBalance - transactionNetDelta);

    const prevName = acc.name;
    const prevType = acc.type;
    const prevInitial = acc.initialBalance;
    const prevGoals = goals.map(g => ({ ...g }));

    acc.name = newName;
    acc.type = newType || prevType;
    acc.initialBalance = newInitialBalance;

    goals.forEach(g => {
        if (g.sourceFromId === accId) {
            g.sourceFromName = newName;
        }
    });

    const btn = document.getElementById('btnSaveEditAccountModal');
    if (btn) btn.disabled = true;

    try {
        const saved = await saveData();
        if (!saved && currentUser && isFirebaseActive) {
            acc.name = prevName;
            acc.type = prevType;
            acc.initialBalance = prevInitial;
            goals = prevGoals;
            await showThemeAlert('Gagal menyimpan perubahan ke server. Data dikembalikan ke kondisi sebelumnya.', 'Gagal Menyimpan', 'error');
            return;
        }

        renderSavingsAccountManager();
        updateTransactionFormOptions();
        renderGoals();
        updateAllCalculations();
        closeEditAccountModal();
    } finally {
        if (btn) btn.disabled = false;
    }
}

async function deleteSavingsAccount(accId) {
    if (userSettings.accounts.length <= 1) return;
    const agreed = await showVerificationConfirmModal({
        title: 'Hapus Media Tabungan',
        message: 'Hapus media tabungan ini? Riwayat transaksi lama dan referensi sumber tabungan impian akan dialihkan ke rekening utama.',
        confirmLabel: 'Ya, Hapus Media'
    });
    if (!agreed) return;

    userSettings.accounts = userSettings.accounts.filter(a => a.id !== accId);
    const fallbackAcc = userSettings.accounts[0];

    goals.forEach(g => {
        if (g.sourceFromId === accId) {
            g.sourceFromId = fallbackAcc.id;
            g.sourceFromName = fallbackAcc.name;
        }
    });

    await saveData();
    renderSavingsAccountManager();
    updateTransactionFormOptions();
    renderGoals();
    updateAllCalculations();
}

async function handleSaveSpendingLimits() {
    userSettings.dailyLimit = parseMoneyInput(document.getElementById('inputDailyLimit').value);
    userSettings.monthlyLimit = parseMoneyInput(document.getElementById('inputMonthlyLimit').value);
    const ok = await saveData();
    updateAllCalculations();
    await showThemeAlert(
        ok ? 'Batas pengeluaran harian dan bulanan berhasil disimpan.' : 'Tersimpan lokal, namun gagal menyinkronkan ke cloud.',
        'Batas Pengeluaran',
        ok ? 'success' : 'warning'
    );
}

// =========================================================================
// FIREBASE AUTHENTICATION (USERNAME -> INTERNAL EMAIL ALIAS)
// =========================================================================
async function handleAuthRegister() {
    if (!isFirebaseActive || !auth) {
        await showThemeAlert('Layanan sinkronisasi cloud sedang tidak aktif.', 'Koneksi Cloud', 'warning');
        return;
    }

    const username = cleanAlphaNum(document.getElementById('regUsername').value);
    const nickname = normalizePlainText(document.getElementById('regNickname').value, 32);
    const rawPass = document.getElementById('regPassword').value;

    if (!username || username.length < 4) {
        await showThemeAlert('Username wajib diisi minimal 4 karakter (huruf, angka, garis bawah, atau tanda hubung).', 'Validasi Registrasi', 'warning');
        return;
    }
    if (!nickname) {
        await showThemeAlert('Nama tampilan wajib diisi.', 'Validasi Registrasi', 'warning');
        return;
    }
    if (!validateStrongPassword(rawPass)) {
        await showThemeAlert('Password wajib minimal 8 karakter dengan kombinasi huruf dan angka.', 'Validasi Password', 'warning');
        return;
    }

    const internalEmail = usernameToInternalEmail(username);
    const btn = document.getElementById('btnSubmitRegister');
    if (btn) btn.disabled = true;

    try {
        const cred = await auth.createUserWithEmailAndPassword(internalEmail, rawPass);
        await cred.user.updateProfile({ displayName: nickname });

        currentUser = {
            uid: cred.user.uid,
            username,
            nickname
        };

        await saveData();
        closeAuthModal();
        await showThemeAlert(`Akun ${nickname} (@${username}) berhasil didaftarkan dan tersinkronisasi aman.`, 'Registrasi Berhasil', 'success');
    } catch (err) {
        if (err.code === 'auth/email-already-in-use') {
            await showThemeAlert('Username telah digunakan. Silakan pilih username lain.', 'Registrasi Gagal', 'error');
        } else if (err.code === 'auth/weak-password') {
            await showThemeAlert('Password terlalu lemah. Gunakan minimal 8 karakter kombinasi huruf dan angka.', 'Registrasi Gagal', 'error');
        } else {
            await showThemeAlert('Gagal melakukan registrasi: ' + (err.message || 'Terjadi kesalahan.'), 'Registrasi Gagal', 'error');
        }
    } finally {
        if (btn) btn.disabled = false;
    }
}

async function handleAuthLogin() {
    if (!isFirebaseActive || !auth) {
        await showThemeAlert('Layanan sinkronisasi cloud sedang tidak aktif.', 'Koneksi Cloud', 'warning');
        return;
    }

    const rawUsername = document.getElementById('loginNickname').value;
    const rawPass = document.getElementById('loginPassword').value;
    const username = cleanAlphaNum(rawUsername);

    if (!username || !rawPass) {
        await showThemeAlert('Mohon isi Username dan Password.', 'Validasi Login', 'warning');
        return;
    }

    const internalEmail = usernameToInternalEmail(username);
    const btn = document.getElementById('btnSubmitLogin');
    if (btn) btn.disabled = true;

    try {
        await auth.signInWithEmailAndPassword(internalEmail, rawPass);
        closeAuthModal();
    } catch (err) {
        if (err.code === 'auth/too-many-requests') {
            await showThemeAlert('Terlalu banyak percobaan login gagal. Silakan tunggu beberapa menit sebelum mencoba lagi.', 'Akses Dibatasi Sementara', 'error');
        } else {
            await showThemeAlert('Username atau Password tidak sesuai.', 'Login Gagal', 'error');
        }
    } finally {
        if (btn) btn.disabled = false;
    }
}

async function handleChangePassword() {
    if (!currentUser || !auth || !auth.currentUser) return;

    const oldPass = document.getElementById('oldPasswordForChange').value;
    const newPass = document.getElementById('newPasswordInput').value;

    if (!oldPass) {
        await showThemeAlert('Masukkan password lama untuk verifikasi.', 'Validasi Keamanan', 'warning');
        return;
    }
    if (!validateStrongPassword(newPass)) {
        await showThemeAlert('Password baru wajib minimal 8 karakter dengan kombinasi huruf dan angka.', 'Validasi Password', 'warning');
        return;
    }

    const btn = document.getElementById('btnSubmitChangePassword');
    if (btn) btn.disabled = true;

    try {
        const credential = firebase.auth.EmailAuthProvider.credential(auth.currentUser.email, oldPass);
        await auth.currentUser.reauthenticateWithCredential(credential);
        await auth.currentUser.updatePassword(newPass);

        document.getElementById('oldPasswordForChange').value = '';
        document.getElementById('newPasswordInput').value = '';
        await showThemeAlert('Password akun berhasil diperbarui dengan aman.', 'Password Diperbarui', 'success');
    } catch (err) {
        if (err.code === 'auth/wrong-password' || err.code === 'auth/invalid-credential') {
            await showThemeAlert('Verifikasi Gagal: Password lama yang Anda masukkan tidak sesuai.', 'Verifikasi Gagal', 'error');
        } else {
            await showThemeAlert('Gagal memperbarui password: ' + (err.message || 'Terjadi kesalahan.'), 'Gagal Memperbarui', 'error');
        }
    } finally {
        if (btn) btn.disabled = false;
    }
}

async function handleAuthLogout() {
    if (unsubscribeFirestore) {
        unsubscribeFirestore();
        unsubscribeFirestore = null;
    }
    if (auth) {
        await auth.signOut();
    }
    currentUser = null;
    localRevision = 0;
    isGuestNoticeDismissed = false;
    updateAuthUI('offline');
    closeProfileModal();
    loadLocalData(null);
}

async function handleResetAppData() {
    const agreed = await showVerificationConfirmModal({
        title: 'Reset Seluruh Data Transaksi',
        message: 'PERINGATAN: Seluruh riwayat transaksi dan target impian akan dikosongkan. Tindakan ini tidak dapat dibatalkan. Lanjutkan?',
        confirmLabel: 'Ya, Reset Semua'
    });
    if (!agreed) return;
    goals = [];
    dailyLogs = [];
    userSettings.accounts.forEach(a => a.initialBalance = 0);
    const ok = await saveData();
    refreshAllViews();
    closeProfileModal();
    await showThemeAlert(
        ok ? 'Seluruh data mutasi berhasil di-reset dan tersinkronisasi.' : 'Data di-reset secara lokal, namun sinkronisasi ke cloud gagal.',
        'Reset Data',
        ok ? 'success' : 'warning'
    );
}

async function handleDeleteAccount() {
    if (!currentUser || !auth || !auth.currentUser || !db) return;

    const confirmOldPass = document.getElementById('oldPasswordForDelete').value;
    if (!confirmOldPass) {
        await showThemeAlert('Masukkan password lama Anda pada kolom konfirmasi untuk menghapus akun.', 'Konfirmasi Diperlukan', 'warning');
        return;
    }

    const agreed = await showVerificationConfirmModal({
        title: 'Hapus Akun Permanen',
        message: `KONFIRMASI AKHIR: Akun @${currentUser.username} beserta seluruh data keuangan akan dihapus permanen. Lanjutkan?`,
        confirmLabel: 'Ya, Hapus Permanen'
    });
    if (!agreed) return;

    const btn = document.getElementById('btnDeleteAccount');
    if (btn) btn.disabled = true;

    try {
        const user = auth.currentUser;
        const uid = user.uid;

        const credential = firebase.auth.EmailAuthProvider.credential(user.email, confirmOldPass);
        await user.reauthenticateWithCredential(credential);

        if (unsubscribeFirestore) {
            unsubscribeFirestore();
            unsubscribeFirestore = null;
        }

        const revAfterDeleteAttempt = localRevision + 1;
        await db.collection('users').doc(uid).delete();
        try {
            await user.delete();
        } catch (authDelErr) {
            await db.collection('users').doc(uid).set({
                nickname: currentUser.nickname,
                username: currentUser.username,
                goals: [],
                dailyLogs: [],
                userSettings: sanitizeSettingsObject(null),
                revision: revAfterDeleteAttempt,
                updatedAt: firebase.firestore.FieldValue.serverTimestamp()
            });
            throw authDelErr;
        }

        try {
            localStorage.removeItem(`mona_uid_${uid}_goals_v14`);
            localStorage.removeItem(`mona_uid_${uid}_daily_logs_v14`);
            localStorage.removeItem(`mona_uid_${uid}_settings_v14`);
            localStorage.removeItem(`mona_uid_${uid}_revision_v14`);
        } catch (e) {}

        goals = [];
        dailyLogs = [];
        currentUser = null;
        localRevision = 0;
        isGuestNoticeDismissed = false;
        updateAuthUI('offline');
        closeProfileModal();
        loadLocalData(null);
        await showThemeAlert('Akun dan seluruh data Anda telah dihapus secara permanen.', 'Akun Dihapus', 'success');
    } catch (err) {
        if (err.code === 'auth/wrong-password' || err.code === 'auth/invalid-credential') {
            await showThemeAlert('Verifikasi Gagal: Password lama salah. Penghapusan akun dibatalkan.', 'Verifikasi Gagal', 'error');
        } else {
            await showThemeAlert('Gagal menghapus akun: ' + (err.message || 'Terjadi kesalahan.'), 'Gagal Menghapus Akun', 'error');
        }
    } finally {
        if (btn) btn.disabled = false;
    }
}

function dismissGuestNotice() {
    isGuestNoticeDismissed = true;
    const localNoticeBanner = document.getElementById('localGuestSyncNotice');
    if (localNoticeBanner) localNoticeBanner.style.display = 'none';
}

function updateAuthUI(status = 'offline') {
    const dot = document.getElementById('syncStatusDot');
    const statusText = document.getElementById('userStatusText');
    const pdfOwner = document.getElementById('pdfPrintOwner');
    const localNoticeBanner = document.getElementById('localGuestSyncNotice');

    if (currentUser) {
        const nick = normalizePlainText(currentUser.nickname, 32);
        const uname = cleanAlphaNum(currentUser.username);
        if (status === 'error') {
            dot.classList.remove('online');
            statusText.textContent = `${nick} (Gagal Sinkron)`;
        } else if (status === 'syncing') {
            dot.classList.add('online');
            statusText.textContent = `${nick} (Menyinkronkan...)`;
        } else {
            dot.classList.add('online');
            statusText.textContent = `${nick} (Online)`;
        }
        if (pdfOwner) pdfOwner.textContent = `${nick} (@${uname})`;
        if (localNoticeBanner) localNoticeBanner.style.display = 'none';
    } else {
        dot.classList.remove('online');
        statusText.textContent = 'Mode Tamu (Lokal)';
        if (pdfOwner) pdfOwner.textContent = 'Pengguna Lokal';
        if (localNoticeBanner) {
            localNoticeBanner.style.display = isGuestNoticeDismissed ? 'none' : 'flex';
        }
    }
}

// =========================================================================
// 8. UI NAVIGATION, EXPENSE GOAL TOGGLE & DYNAMIC FORM SELECTORS
// =========================================================================
function switchTab(tabId, btnElem) {
    document.querySelectorAll('.tab-btn').forEach(btn => btn.classList.remove('active'));
    document.querySelectorAll('.tab-content').forEach(content => content.classList.remove('active'));

    if (btnElem) btnElem.classList.add('active');
    const target = document.getElementById(tabId);
    if (target) {
        target.classList.add('active');
        if (typeof animatePanelEntrance === 'function') animatePanelEntrance(target);
    }
}

function toggleFilterModeControls() {
    const mode = document.getElementById('timeFilterMode').value;
    document.getElementById('ctrlMonthGroup').style.display = (mode === 'MONTHLY') ? 'block' : 'none';
    document.getElementById('ctrlWeekGroup').style.display = (mode === 'WEEKLY') ? 'block' : 'none';
    document.getElementById('ctrlRangeStartGroup').style.display = (mode === 'RANGE') ? 'block' : 'none';
    document.getElementById('ctrlRangeEndGroup').style.display = (mode === 'RANGE') ? 'block' : 'none';
    updateAllCalculations();
}

function syncExpenseGoalToggleUI(type) {
    const toggleBox = document.getElementById('expenseGoalToggleBox');
    const switchBtn = document.getElementById('btnToggleUseGoalFunds');
    const statusLabel = document.getElementById('goalToggleStatusText');
    const descLabel = document.getElementById('goalToggleDescText');

    if (type !== 'PENGELUARAN') {
        useGoalFundsForExpense = false;
        if (toggleBox) toggleBox.style.display = 'none';
    } else if (toggleBox) {
        toggleBox.style.display = 'flex';
    }

    if (switchBtn) {
        switchBtn.setAttribute('aria-checked', useGoalFundsForExpense ? 'true' : 'false');
    }
    if (statusLabel) {
        statusLabel.textContent = useGoalFundsForExpense ? 'ON' : 'OFF';
        statusLabel.classList.toggle('is-on', useGoalFundsForExpense);
    }
    if (descLabel) {
        descLabel.textContent = useGoalFundsForExpense
        ? 'Mengambil dari saldo gabungan Tabungan Impian per tempat penyimpanan.'
        : 'Mengambil dari media tabungan utama (rekening, bank digital, e-wallet, tunai).';
    }
}

let lastGoalToggleTime = 0;

function toggleExpenseGoalSource(e) {
    if (e) {
        e.preventDefault();
        e.stopPropagation();
    }
    const now = Date.now();
    if (now - lastGoalToggleTime < 180) return;
    lastGoalToggleTime = now;

    const typeEl = document.getElementById('dailyType');
    const currentType = typeEl ? typeEl.value : 'PENGELUARAN';
    if (currentType !== 'PENGELUARAN') {
        useGoalFundsForExpense = false;
        syncExpenseGoalToggleUI(currentType);
        return;
    }

    useGoalFundsForExpense = !useGoalFundsForExpense;
    syncExpenseGoalToggleUI('PENGELUARAN');

    const accSelect = document.getElementById('dailyAccountSource');
    const lblAcc = document.getElementById('lblDailyAccount');
    if (lblAcc) {
        lblAcc.textContent = useGoalFundsForExpense
            ? 'Sumber Tabungan Impian'
            : 'Sumber Dana Pengeluaran';
    }
    populateAccountSourceSelect(accSelect, 'PENGELUARAN', '', null);
}

function populateAccountSourceSelect(selectElem, type, selectedVal = '', logContext = null) {
    if (!selectElem) return;
    ensureDefaultAccount();
    const isMulti = userSettings.savingsMode === 'MULTI';
    const visibleAccounts = isMulti ? userSettings.accounts : [userSettings.accounts[0]];
    const balances = calculateAccountBalances();

    selectElem.textContent = '';

    const isExpenseFromGoalGroup = (type === 'PENGELUARAN') && (
        (logContext && (Array.isArray(logContext.goalAllocations) && logContext.goalAllocations.length > 0 || String(logContext.accountId).startsWith('GOAL_'))) ||
        (!logContext && useGoalFundsForExpense)
    );

    if (isExpenseFromGoalGroup) {
        const storeGroups = getGoalStoreGroups();
        if (storeGroups.length === 0) {
            const emptyOpt = document.createElement('option');
            emptyOpt.value = '';
            emptyOpt.textContent = '-- Belum Ada Tabungan Impian --';
            selectElem.appendChild(emptyOpt);
            return;
        }

        const goalGroupOpt = document.createElement('optgroup');
        goalGroupOpt.label = 'Tabungan Impian (Per Tempat Penyimpanan)';
        storeGroups.forEach((grp) => {
            const opt = document.createElement('option');
            opt.value = `GOAL_STORE_${grp.key}`;
            opt.textContent = `${grp.label} — ${formatRupiah(grp.totalBalance, false)}`;
            goalGroupOpt.appendChild(opt);
        });
        selectElem.appendChild(goalGroupOpt);

        if (selectedVal && String(selectedVal).startsWith('GOAL_') && !String(selectedVal).startsWith('GOAL_STORE_')) {
            const legacyId = Number(String(selectedVal).replace('GOAL_', ''));
            const legacyGoal = goals.find(g => g.id === legacyId);
            if (legacyGoal) {
                const matchedGroup = findGoalStoreGroupByKey(legacyGoal.storeIn);
                if (matchedGroup) {
                    selectElem.value = `GOAL_STORE_${matchedGroup.key}`;
                    return;
                }
            }
            const archivedOpt = document.createElement('option');
            archivedOpt.value = selectedVal;
            archivedOpt.textContent = 'Tabungan Impian (Target Terarsip)';
            selectElem.appendChild(archivedOpt);
            selectElem.value = selectedVal;
            return;
        }

        if (selectedVal && Array.from(selectElem.options).some(o => o.value === selectedVal)) {
            selectElem.value = selectedVal;
        } else if (selectElem.options.length > 0) {
            selectElem.selectedIndex = 0;
        }
        return;
    }

    const mainGroup = document.createElement('optgroup');
    mainGroup.label = 'Media Tabungan Utama';
    visibleAccounts.forEach(acc => {
        const opt = document.createElement('option');
        opt.value = acc.id;
        opt.textContent = `${acc.name} (${formatRupiah(balances[acc.id] || 0, false)})`;
        mainGroup.appendChild(opt);
    });
    selectElem.appendChild(mainGroup);

    if (selectedVal && Array.from(selectElem.options).some(o => o.value === selectedVal)) {
        selectElem.value = selectedVal;
    } else if (selectElem.options.length > 0) {
        selectElem.selectedIndex = 0;
    }
}

function populateCategorySelect(selectElem, type, selectedVal = '') {
    if (!selectElem) return;
    selectElem.textContent = '';

    if (type === 'PEMASUKAN') {
        const items = [
            ['Gaji & Pendapatan', 'Gaji & Pendapatan Utama'],
            ['Honor & Lembur', 'Honor, Lembur & Proyek'],
            ['Bonus & Inisiatif', 'Bonus & Tunjangan'],
            ['Pemasukan Lainnya', 'Pemasukan Lainnya']
        ];
        items.forEach(([val, label]) => {
            const opt = document.createElement('option');
            opt.value = val;
            opt.textContent = label;
            selectElem.appendChild(opt);
        });
    } else if (type === 'PENGELUARAN') {
        const items = [
            ['Makan & Dapur', 'Konsumsi & Makan'],
            ['Transportasi', 'Transportasi & BBM'],
            ['Kost & Utilitas', 'Tempat Tinggal, Air & Listrik'],
            ['Kuota Internet', 'Internet & Komunikasi'],
            ['Kebutuhan Harian', 'Kebutuhan Harian & Belanja'],
            ['Kesehatan & Darurat', 'Kesehatan & Biaya Darurat'],
            ['Cicilan & Tagihan', 'Cicilan & Kewajiban'],
            ['Hiburan & Lainnya', 'Hiburan & Pengeluaran Lainnya']
        ];
        items.forEach(([val, label]) => {
            const opt = document.createElement('option');
            opt.value = val;
            opt.textContent = label;
            selectElem.appendChild(opt);
        });
    } else if (type === 'TABUNGAN_GOAL') {
        if (goals.length === 0) {
            const opt = document.createElement('option');
            opt.value = '';
            opt.textContent = '-- Buat Tabungan Impian Dahulu --';
            selectElem.appendChild(opt);
        } else {
            goals.forEach(g => {
                const opt = document.createElement('option');
                opt.value = `GOAL_${g.id}`;
                opt.textContent = `Target: ${g.name} [${g.storeIn}] (${formatRupiah(g.current, false)} / ${formatRupiah(g.target, false)})`;
                selectElem.appendChild(opt);
            });
        }
    }

    if (selectedVal && Array.from(selectElem.options).some(o => o.value === selectedVal)) {
        selectElem.value = selectedVal;
    }
}

function populateTransferDestinationSelect(destSelectElem, excludedSourceId, preferredDestId = '') {
    if (!destSelectElem) return;
    ensureDefaultAccount();
    const isMulti = userSettings.savingsMode === 'MULTI';
    const visibleAccounts = isMulti ? userSettings.accounts : [userSettings.accounts[0]];
    const balances = calculateAccountBalances();

    destSelectElem.textContent = '';
    const candidates = visibleAccounts.filter(acc => acc.id !== excludedSourceId);

    if (candidates.length === 0) {
        const emptyOpt = document.createElement('option');
        emptyOpt.value = '';
        emptyOpt.textContent = '-- Butuh Minimal 2 Media Tabungan (Aktifkan Multi Tabungan) --';
        destSelectElem.appendChild(emptyOpt);
        return;
    }

    candidates.forEach(acc => {
        const opt = document.createElement('option');
        opt.value = acc.id;
        opt.textContent = `${acc.name} (${formatRupiah(balances[acc.id] || 0, false)})`;
        destSelectElem.appendChild(opt);
    });

    if (preferredDestId && Array.from(destSelectElem.options).some(o => o.value === preferredDestId)) {
        destSelectElem.value = preferredDestId;
    } else if (destSelectElem.options.length > 0) {
        destSelectElem.selectedIndex = 0;
    }
}

function updateTransactionFormOptions() {
    const type = document.getElementById('dailyType').value;
    const catGroup = document.getElementById('dailyCategoryGroup');
    const catSelect = document.getElementById('dailyCategory');
    const accSelect = document.getElementById('dailyAccountSource');
    const transferDestGroup = document.getElementById('dailyTransferDestGroup');
    const transferDestSelect = document.getElementById('dailyTransferDest');
    const lblAcc = document.getElementById('lblDailyAccount');
    const lblTitle = document.getElementById('lblDailyTitle');
    const titleInput = document.getElementById('dailyTitle');
    const submitBtn = document.getElementById('btnSubmitDailyForm');

    syncExpenseGoalToggleUI(type);

    if (type === 'TRANSFER') {
        lblAcc.textContent = 'Sumber Dana (Asal)';
        if (transferDestGroup) transferDestGroup.style.display = 'block';
        if (catGroup) catGroup.style.display = 'none';
        if (lblTitle) lblTitle.textContent = 'Keterangan Pemindahan (Opsional)';
        if (titleInput) {
            titleInput.required = false;
            titleInput.placeholder = 'Contoh: Pindah dana operasional / Top up';
        }
        if (submitBtn) submitBtn.textContent = 'Proses Pemindahan Uang';

        populateAccountSourceSelect(accSelect, 'TRANSFER', '', null);
        populateTransferDestinationSelect(transferDestSelect, accSelect.value);
    } else {
        if (transferDestGroup) transferDestGroup.style.display = 'none';
        if (catGroup) catGroup.style.display = 'block';
        if (lblTitle) lblTitle.textContent = 'Deskripsi Transaksi';
        if (titleInput) {
            titleInput.required = true;
            titleInput.placeholder = 'Contoh: Belanja bulanan / Gaji';
        }
        if (submitBtn) submitBtn.textContent = 'Simpan Mutasi';

        if (type === 'PEMASUKAN') {
            lblAcc.textContent = 'Tujuan Masuk Dana';
        } else if (type === 'TABUNGAN_GOAL') {
            lblAcc.textContent = 'Sumber Dana Alokasi';
        } else {
            lblAcc.textContent = useGoalFundsForExpense ? 'Sumber Tabungan Impian' : 'Sumber Dana Pengeluaran';
        }

        populateAccountSourceSelect(accSelect, type, '', null);
        populateCategorySelect(catSelect, type);
    }
}

// =========================================================================
// 9. DAILY MUTATION CRUD (WITH DETERMINISTIC GOAL STORE ALLOCATION)
// =========================================================================
async function handleAddDailyLog(e) {
    e.preventDefault();

    const dateVal = document.getElementById('dailyDate').value;
    const type = document.getElementById('dailyType').value;
    const accountId = document.getElementById('dailyAccountSource').value;
    const cat = document.getElementById('dailyCategory').value;
    const rawTitle = normalizePlainText(document.getElementById('dailyTitle').value, 80);
    const amount = parseMoneyInput(document.getElementById('dailyAmount').value);
    const notes = normalizePlainText(document.getElementById('dailyNotes').value, 120);

    if (!isValidIsoDate(dateVal) || amount <= 0) {
        await showThemeAlert('Mohon lengkapi tanggal valid dan nominal lebih dari Rp0.', 'Validasi Transaksi', 'warning');
        return;
    }

    if (type === 'TRANSFER') {
        if (userSettings.savingsMode !== 'MULTI' || userSettings.accounts.length < 2) {
            await showThemeAlert(
                'Fitur Pemindahan Uang memerlukan minimal 2 media tabungan pada Mode Multi Tabungan. Silakan aktifkan Multi Tabungan di menu Profil > Media Tabungan.',
                'Mode Multi Tabungan Diperlukan',
                'warning'
            );
            return;
        }

        const destAccountId = document.getElementById('dailyTransferDest').value;
        if (!isValidAccountId(accountId) || !isValidAccountId(destAccountId)) {
            await showThemeAlert('Silakan pilih media tabungan sumber dan tujuan yang valid.', 'Validasi Pemindahan Uang', 'warning');
            return;
        }
        if (accountId === destAccountId) {
            await showThemeAlert('Media tabungan tujuan tidak boleh sama dengan sumber.', 'Validasi Pemindahan Uang', 'warning');
            return;
        }
        if (dailyLogs.length + 2 > MAX_LOGS_COUNT) {
            await showThemeAlert(`Batas maksimum ${MAX_LOGS_COUNT} mutasi tercapai. Silakan ekspor dan arsipkan mutasi lama.`, 'Batas Riwayat Mutasi', 'warning');
            return;
        }

        const balances = calculateAccountBalances();
        const sourceBalance = Number(balances[accountId]) || 0;
        const sourceName = getAccountNameById(accountId);
        const destName = getAccountNameById(destAccountId);

        if (amount > sourceBalance) {
            await showThemeAlert(
                `Saldo ${sourceName} (${formatRupiah(sourceBalance, false)}) tidak mencukupi untuk pemindahan sebesar ${formatRupiah(amount, false)}.`,
                'Saldo Sumber Tidak Mencukupi',
                'error'
            );
            return;
        }

        const pairId = generateUniqueNumericId();
        const outId = generateUniqueNumericId();
        const inId = generateUniqueNumericId();
        const customSuffix = rawTitle ? ` — ${rawTitle}` : '';

        const outLog = {
            id: outId,
            date: dateVal,
            type: 'TRANSFER_OUT',
            accountId: accountId,
            counterpartAccountId: destAccountId,
            transferPairId: pairId,
            category: 'Pemindahan Dana',
            title: `Transfer Keluar: ${sourceName} → ${destName}${customSuffix}`,
            amount,
            notes: notes || `Dana keluar dari ${sourceName} ke ${destName}`
        };

        const inLog = {
            id: inId,
            date: dateVal,
            type: 'TRANSFER_IN',
            accountId: destAccountId,
            counterpartAccountId: accountId,
            transferPairId: pairId,
            category: 'Pemindahan Dana',
            title: `Transfer Masuk: ${sourceName} → ${destName}${customSuffix}`,
            amount,
            notes: notes || `Dana masuk ke ${destName} dari ${sourceName}`
        };

        // Masukkan berurutan agar di riwayat langsung tampil 2 catatan: keluar dari sumber & masuk ke tujuan
        dailyLogs.unshift(inLog);
        dailyLogs.unshift(outLog);

        document.getElementById('dailyTitle').value = '';
        document.getElementById('dailyAmount').value = '';
        document.getElementById('dailyNotes').value = '';

        await saveData();
        refreshAllViews();
        return;
    }

    const title = rawTitle;
    if (!title) {
        await showThemeAlert('Mohon lengkapi deskripsi transaksi.', 'Validasi Transaksi', 'warning');
        return;
    }

    if (dailyLogs.length >= MAX_LOGS_COUNT) {
        await showThemeAlert(`Batas maksimum ${MAX_LOGS_COUNT} mutasi tercapai. Silakan ekspor dan arsipkan mutasi lama.`, 'Batas Riwayat Mutasi', 'warning');
        return;
    }

    let goalAllocations = [];
    let goalStoreLabel = '';
    let resolvedAccountId = accountId;

    if (type === 'PENGELUARAN' && useGoalFundsForExpense) {
        if (!accountId || !String(accountId).startsWith('GOAL_STORE_')) {
            await showThemeAlert('Belum ada tempat penyimpanan Tabungan Impian yang tersedia. Matikan saklar "Gunakan Tabungan Impian" atau tambahkan Tabungan Impian terlebih dahulu.', 'Sumber Dana Impian', 'warning');
            return;
        }
        const storeKey = String(accountId).replace('GOAL_STORE_', '');
        const allocResult = computeDeterministicGoalAllocations(storeKey, amount);
        if (!allocResult.ok) {
            await showThemeAlert(allocResult.reason, 'Saldo Impian Tidak Mencukupi', 'error');
            return;
        }
        goalAllocations = allocResult.allocations;
        goalStoreLabel = allocResult.group.label;
        resolvedAccountId = `GOAL_STORE_${allocResult.group.key}`;
    } else if (!isValidAccountId(accountId)) {
        await showThemeAlert('Sumber atau tujuan dana tidak valid.', 'Validasi Sumber Dana', 'warning');
        return;
    }

    if (type === 'TABUNGAN_GOAL') {
        if (!cat || !String(cat).startsWith('GOAL_')) {
            await showThemeAlert('Silakan buat pos Tabungan Impian terlebih dahulu sebelum mencatat alokasi.', 'Target Impian Kosong', 'warning');
            return;
        }
        const gid = Number(String(cat).replace('GOAL_', ''));
        const g = goals.find(x => x.id === gid);
        if (g) g.current = sanitizeFiniteAmount((Number(g.current) || 0) + amount);
    } else if (type === 'PENGELUARAN' && goalAllocations.length > 0) {
        applyGoalAllocations(goalAllocations);
    }

    const newLog = {
        id: generateUniqueNumericId(),
        date: dateVal,
        type,
        accountId: resolvedAccountId,
        category: type === 'TABUNGAN_GOAL' ? cat : (cat || 'Lainnya'),
        title,
        amount,
        notes
    };

    if (goalAllocations.length > 0) {
        newLog.goalAllocations = goalAllocations;
        newLog.goalStoreLabel = goalStoreLabel;
    }

    dailyLogs.unshift(newLog);

    document.getElementById('dailyTitle').value = '';
    document.getElementById('dailyAmount').value = '';
    document.getElementById('dailyNotes').value = '';

    await saveData();
    refreshAllViews();
}

async function deleteDailyLog(id) {
    const idx = dailyLogs.findIndex(item => item.id === id);
    if (idx === -1) return;

    const log = dailyLogs[idx];
    const isTransfer = (log.type === 'TRANSFER_OUT' || log.type === 'TRANSFER_IN');

    const agreed = await showVerificationConfirmModal({
        title: isTransfer ? 'Hapus Mutasi Pemindahan Uang' : 'Hapus Mutasi Transaksi',
        message: isTransfer
            ? 'Hapus mutasi pemindahan uang ini? Kedua catatan keluar dan masuk yang berpasangan akan dihapus dan saldo masing-masing rekening dikembalikan otomatis.'
            : 'Hapus catatan transaksi ini? Saldo media tabungan maupun tabungan impian akan dikembalikan otomatis.',
        confirmLabel: 'Ya, Hapus Mutasi'
    });
    if (!agreed) return;

    if (isTransfer && log.transferPairId) {
        dailyLogs = dailyLogs.filter(item => item.transferPairId !== log.transferPairId);
    } else {
        revertLogEffectOnGoals(log);
        dailyLogs.splice(idx, 1);
    }

    await saveData();
    refreshAllViews();
}

function openEditLogModal(id) {
    const log = dailyLogs.find(item => item.id === id);
    if (!log) return;

    const isTransfer = (log.type === 'TRANSFER_OUT' || log.type === 'TRANSFER_IN');
    const editTypeSelect = document.getElementById('editLogType');
    const editAccSelect = document.getElementById('editLogAccountSource');
    const editCatGroup = document.getElementById('editCategoryGroup');
    const editCatSelect = document.getElementById('editLogCategory');

    document.getElementById('editLogId').value = log.id;
    document.getElementById('editLogDate').value = log.date;

    if (isTransfer) {
        editTypeSelect.innerHTML = `<option value="${log.type}">${log.type === 'TRANSFER_OUT' ? 'Pemindahan Uang (Keluar)' : 'Pemindahan Uang (Masuk)'}</option>`;
        editTypeSelect.value = log.type;
        editTypeSelect.disabled = true;
        if (editCatGroup) editCatGroup.style.display = 'none';
        populateAccountSourceSelect(editAccSelect, 'TRANSFER', log.accountId, log);
        editAccSelect.disabled = true;
    } else {
        editTypeSelect.disabled = false;
        editAccSelect.disabled = false;
        editTypeSelect.innerHTML = `
            <option value="PENGELUARAN">Pengeluaran (Debet)</option>
            <option value="PEMASUKAN">Pemasukan (Kredit)</option>
            <option value="TABUNGAN_GOAL">Alokasi Tabungan Impian</option>
        `;
        editTypeSelect.value = log.type;
        if (editCatGroup) editCatGroup.style.display = 'block';

        let initialAccValue = log.accountId;
        if (log.type === 'PENGELUARAN' && Array.isArray(log.goalAllocations) && log.goalAllocations.length > 0) {
            initialAccValue = `GOAL_STORE_${log.goalAllocations[0].storeKey}`;
        }

        populateAccountSourceSelect(editAccSelect, log.type, initialAccValue, log);
        populateCategorySelect(editCatSelect, log.type, log.category);
    }

    document.getElementById('editLogTitle').value = log.title;
    document.getElementById('editLogAmount').value = log.amount.toLocaleString('id-ID');
    document.getElementById('editLogNotes').value = log.notes || '';

    document.getElementById('editLogModal').classList.add('active');
}

function closeEditLogModal() {
    document.getElementById('editLogModal').classList.remove('active');
}

async function saveEditedLog() {
    const id = Number(document.getElementById('editLogId').value);
    const log = dailyLogs.find(item => item.id === id);
    if (!log) return;

    const newDate = document.getElementById('editLogDate').value;
    const newType = document.getElementById('editLogType').value;
    const newAccId = document.getElementById('editLogAccountSource').value;
    const newCategory = document.getElementById('editLogCategory').value;
    const newTitle = normalizePlainText(document.getElementById('editLogTitle').value, 80);
    const newAmount = parseMoneyInput(document.getElementById('editLogAmount').value);
    const newNotes = normalizePlainText(document.getElementById('editLogNotes').value, 120);

    if (!isValidIsoDate(newDate) || !newTitle || newAmount <= 0 || !isValidAccountId(newAccId)) {
        await showThemeAlert('Pastikan tanggal, sumber dana, deskripsi, dan nominal terisi valid.', 'Validasi Perubahan', 'warning');
        return;
    }

    const isTransfer = (log.type === 'TRANSFER_OUT' || log.type === 'TRANSFER_IN');
    if (isTransfer) {
        const pairedLogs = log.transferPairId
            ? dailyLogs.filter(item => item.transferPairId === log.transferPairId)
            : [log];

        const outEntry = pairedLogs.find(item => item.type === 'TRANSFER_OUT') || log;
        const balances = calculateAccountBalances();
        const availableForSource = (Number(balances[outEntry.accountId]) || 0) + (Number(outEntry.amount) || 0);

        if (newAmount > availableForSource) {
            await showThemeAlert(
                `Saldo ${getAccountNameById(outEntry.accountId)} tidak mencukupi untuk nominal perubahan ${formatRupiah(newAmount, false)}.`,
                'Saldo Sumber Tidak Mencukupi',
                'error'
            );
            return;
        }

        pairedLogs.forEach(item => {
            item.date = newDate;
            item.amount = newAmount;
            item.notes = newNotes;
            if (item.id === log.id) {
                item.title = newTitle;
            }
        });

        await saveData();
        closeEditLogModal();
        refreshAllViews();
        return;
    }

    const goalsSnapshot = goals.map(g => ({ ...g }));

    revertLogEffectOnGoals(log);

    let newGoalAllocations = [];
    let newGoalStoreLabel = '';
    let resolvedNewAccId = newAccId;

    if (newType === 'TABUNGAN_GOAL') {
        if (!newCategory || !String(newCategory).startsWith('GOAL_')) {
            goals = goalsSnapshot;
            await showThemeAlert('Target tabungan impian tujuan belum dipilih.', 'Target Impian Kosong', 'warning');
            return;
        }
        const newGid = Number(String(newCategory).replace('GOAL_', ''));
        const newGoal = goals.find(x => x.id === newGid);
        if (newGoal) {
            newGoal.current = sanitizeFiniteAmount((Number(newGoal.current) || 0) + newAmount);
        }
    } else if (newType === 'PENGELUARAN') {
        if (String(newAccId).startsWith('GOAL_STORE_')) {
            const storeKey = String(newAccId).replace('GOAL_STORE_', '');
            const allocResult = computeDeterministicGoalAllocations(storeKey, newAmount);
            if (!allocResult.ok) {
                goals = goalsSnapshot;
                await showThemeAlert(allocResult.reason, 'Saldo Impian Tidak Mencukupi', 'error');
                return;
            }
            newGoalAllocations = allocResult.allocations;
            newGoalStoreLabel = allocResult.group.label;
            resolvedNewAccId = `GOAL_STORE_${allocResult.group.key}`;
            applyGoalAllocations(newGoalAllocations);
        } else if (String(newAccId).startsWith('GOAL_')) {
            const newGid = Number(String(newAccId).replace('GOAL_', ''));
            const newGoal = goals.find(x => x.id === newGid);
            if (!newGoal || newAmount > newGoal.current) {
                goals = goalsSnapshot;
                await showThemeAlert('Saldo Tabungan Impian tidak mencukupi untuk nominal perubahan ini.', 'Saldo Impian Tidak Mencukupi', 'error');
                return;
            }
            newGoal.current = sanitizeFiniteAmount(newGoal.current - newAmount);
            newGoalAllocations = [{
                goalId: newGoal.id,
                goalName: newGoal.name,
                storeKey: normalizeStoreKey(newGoal.storeIn),
                amount: newAmount
            }];
            newGoalStoreLabel = formatNormalizedStoreLabel(newGoal.storeIn);
        }
    }

    log.date = newDate;
    log.type = ALLOWED_MUTATION_TYPES.has(newType) ? newType : 'PENGELUARAN';
    log.accountId = resolvedNewAccId;
    log.category = newCategory || 'Lainnya';
    log.title = newTitle;
    log.amount = newAmount;
    log.notes = newNotes;

    if (newGoalAllocations.length > 0) {
        log.goalAllocations = newGoalAllocations;
        log.goalStoreLabel = newGoalStoreLabel;
    } else {
        delete log.goalAllocations;
        delete log.goalStoreLabel;
    }

    await saveData();
    closeEditLogModal();
    refreshAllViews();
}

// =========================================================================
// 10. FILTER ENGINE
// =========================================================================
function getFilteredDailyLogs() {
    const mode = document.getElementById('timeFilterMode').value;
    if (mode === 'ALL') return [...dailyLogs];

    if (mode === 'MONTHLY') {
        const monthVal = document.getElementById('filterMonthVal').value;
        if (!monthVal) return [...dailyLogs];
        return dailyLogs.filter(item => item.date.startsWith(monthVal));
    }

    if (mode === 'WEEKLY') {
        const weekVal = document.getElementById('filterWeekVal').value;
        if (!weekVal) return [...dailyLogs];
        const parts = weekVal.split('-W');
        const year = parseInt(parts[0], 10);
        const week = parseInt(parts[1], 10);
        const startOfWeek = getDateFromISOWeek(week, year);
        const endOfWeek = new Date(startOfWeek);
        endOfWeek.setDate(startOfWeek.getDate() + 6);

        const startStr = getLocalDateString(startOfWeek);
        const endStr = getLocalDateString(endOfWeek);
        return dailyLogs.filter(item => item.date >= startStr && item.date <= endStr);
    }

    if (mode === 'RANGE') {
        const startStr = document.getElementById('filterStartDate').value;
        const endStr = document.getElementById('filterEndDate').value;
        return dailyLogs.filter(item => {
            if (startStr && item.date < startStr) return false;
            if (endStr && item.date > endStr) return false;
            return true;
        });
    }

    return [...dailyLogs];
}

function getActivePeriodText() {
    const mode = document.getElementById('timeFilterMode').value;
    if (mode === 'ALL') return 'Semua Riwayat Dari Awal';
    if (mode === 'MONTHLY') {
        const val = document.getElementById('filterMonthVal').value;
        return val ? `Periode Bulan ${val}` : 'Bulan Terpilih';
    }
    if (mode === 'WEEKLY') {
        const val = document.getElementById('filterWeekVal').value;
        return val ? `Periode Minggu ${val}` : 'Minggu Terpilih';
    }
    if (mode === 'RANGE') {
        const s = document.getElementById('filterStartDate').value || '...';
        const e = document.getElementById('filterEndDate').value || '...';
        return `${s} s/d ${e}`;
    }
    return '';
}

function getCategoryTagClass(cat) {
    if (cat === 'Makan & Dapur') return 'tag-makan';
    if (cat === 'Transportasi') return 'tag-transport';
    if (cat === 'Kost & Utilitas' || cat === 'Kuota Internet') return 'tag-kost';
    return 'tag-lainnya';
}

function renderDailyLogs() {
    const tbody = document.getElementById('dailyLogsTableBody');
    const typeFilter = document.getElementById('dailyFilterType').value;

    let filtered = getFilteredDailyLogs();
    if (typeFilter === 'TRANSFER') {
        filtered = filtered.filter(item => item.type === 'TRANSFER_OUT' || item.type === 'TRANSFER_IN');
    } else if (typeFilter !== 'ALL') {
        filtered = filtered.filter(item => item.type === typeFilter);
    }

    filtered.sort((a, b) => new Date(b.date) - new Date(a.date) || b.id - a.id);
    tbody.textContent = '';

    if (filtered.length === 0) {
        const tr = document.createElement('tr');
        const td = document.createElement('td');
        td.colSpan = 4;
        td.className = 'text-center';
        td.style.cssText = 'padding: 20px; color: var(--text-muted);';
        td.textContent = 'Belum ada catatan transaksi pada filter periode ini.';
        tr.appendChild(td);
        tbody.appendChild(tr);
        return;
    }

    filtered.forEach(item => {
        const isInc = item.type === 'PEMASUKAN';
        const isSav = item.type === 'TABUNGAN_GOAL';
        const isTrfOut = item.type === 'TRANSFER_OUT';
        const isTrfIn = item.type === 'TRANSFER_IN';
        const accLabel = getAccountNameById(item.accountId, item);

        let tagClass = 'tag-lainnya';
        let catDisplay = item.category;
        let amountColor = 'var(--accent-rose)';
        let amountPrefix = '-';

        if (isInc) {
            tagClass = 'tag-pemasukan';
            amountColor = 'var(--accent-green)';
            amountPrefix = '+';
        } else if (isTrfOut) {
            tagClass = 'tag-transfer-out';
            catDisplay = 'Transfer Keluar';
            amountColor = 'var(--accent-amber)';
            amountPrefix = '-';
        } else if (isTrfIn) {
            tagClass = 'tag-transfer-in';
            catDisplay = 'Transfer Masuk';
            amountColor = 'var(--accent-blue)';
            amountPrefix = '+';
        } else if (isSav) {
            tagClass = 'tag-tabungan';
            amountColor = 'var(--accent-purple)';
            amountPrefix = '-';
            const gId = Number(String(item.category).replace('GOAL_', ''));
            const goalObj = goals.find(g => g.id === gId);
            catDisplay = goalObj ? `Setor Impian: ${goalObj.name}` : 'Setor Tabungan Impian';
        } else {
            tagClass = getCategoryTagClass(item.category);
        }

        const tr = document.createElement('tr');

        const tdDate = document.createElement('td');
        tdDate.style.cssText = 'color: var(--text-secondary); font-size: 0.78rem; white-space: nowrap;';
        tdDate.textContent = item.date;

        const tdInfo = document.createElement('td');
        tdInfo.className = 'item-info-cell';

        const titleRow = document.createElement('div');
        titleRow.className = 'item-title-row';

        const titleSpan = document.createElement('span');
        titleSpan.className = 'item-title-text';
        titleSpan.textContent = item.title;

        const badgeCat = document.createElement('span');
        badgeCat.className = `badge-tag ${tagClass}`;
        badgeCat.textContent = catDisplay;

        const badgeAcc = document.createElement('span');
        badgeAcc.className = 'badge-tag tag-media';
        badgeAcc.textContent = accLabel;

        titleRow.append(titleSpan, badgeCat, badgeAcc);
        tdInfo.appendChild(titleRow);

        if (item.notes) {
            const noteDiv = document.createElement('div');
            noteDiv.className = 'item-meta';
            noteDiv.textContent = item.notes;
            tdInfo.appendChild(noteDiv);
        }

        if (!isInc && !isSav && Array.isArray(item.goalAllocations) && item.goalAllocations.length > 0) {
            const allocDiv = document.createElement('div');
            allocDiv.className = 'item-meta';
            allocDiv.style.color = 'var(--accent-purple)';
            const breakdownText = item.goalAllocations
            .map(a => `${a.goalName}: ${formatRupiah(a.amount, false)}`)
            .join(' • ');
            allocDiv.textContent = `Rincian penarikan impian: ${breakdownText}`;
            tdInfo.appendChild(allocDiv);
        }

        const tdAmount = document.createElement('td');
        tdAmount.className = 'text-right font-bold';
        tdAmount.style.cssText = `color: ${amountColor}; white-space: nowrap;`;
        tdAmount.textContent = `${amountPrefix}${formatRupiah(item.amount)}`;

        const tdAction = document.createElement('td');
        tdAction.className = 'text-center no-print';

        const actionWrap = document.createElement('div');
        actionWrap.style.cssText = 'display: inline-flex; gap: 4px; align-items: center;';

        const editBtn = document.createElement('button');
        editBtn.type = 'button';
        editBtn.className = 'btn-blue';
        editBtn.style.cssText = 'padding: 3px 7px; font-size: 0.7rem; min-height: 28px;';
        editBtn.textContent = 'Edit';
        editBtn.addEventListener('click', () => openEditLogModal(item.id));

        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'btn-rose';
        delBtn.style.cssText = 'padding: 3px 7px; font-size: 0.7rem; min-height: 28px;';
        delBtn.textContent = '×';
        delBtn.addEventListener('click', () => deleteDailyLog(item.id));

        actionWrap.append(editBtn, delBtn);
        tdAction.appendChild(actionWrap);

        tr.append(tdDate, tdInfo, tdAmount, tdAction);
        tbody.appendChild(tr);
    });
}

// =========================================================================
// 11. GOALS MANAGEMENT & STORE-GROUPED DISPLAY
// =========================================================================
function populateGoalModalSelectors(selectedStore = '', selectedSourceId = '') {
    ensureDefaultAccount();
    const storeSelect = document.getElementById('modalGoalStoreIn');
    const sourceSelect = document.getElementById('modalGoalSourceFrom');

    storeSelect.textContent = '';
    const storeOptions = [
        ['Rekening Utama', 'Rekening Utama'],
        ['Bank Digital', 'Bank Digital'],
        ['E-Wallet / Dompet Digital', 'E-Wallet / Dompet Digital'],
        ['Celengan / Uang Tunai', 'Celengan / Uang Tunai'],
        ['CUSTOM', '+ Ketik Nama Media Lainnya...']
    ];
    userSettings.accounts.forEach(acc => {
        if (!storeOptions.some(o => o[0] === acc.name)) {
            storeOptions.splice(storeOptions.length - 1, 0, [acc.name, `${acc.name} (${acc.type})`]);
        }
    });
    storeOptions.forEach(([val, label]) => {
        const opt = document.createElement('option');
        opt.value = val;
        opt.textContent = label;
        storeSelect.appendChild(opt);
    });

    if (selectedStore) {
        const exists = Array.from(storeSelect.options).some(o => o.value === selectedStore);
        if (exists) {
            storeSelect.value = selectedStore;
            document.getElementById('customGoalStoreGroup').style.display = 'none';
        } else {
            storeSelect.value = 'CUSTOM';
            document.getElementById('customGoalStoreGroup').style.display = 'block';
            document.getElementById('modalGoalCustomStore').value = selectedStore;
        }
    } else {
        document.getElementById('customGoalStoreGroup').style.display = 'none';
        document.getElementById('modalGoalCustomStore').value = '';
    }

    sourceSelect.textContent = '';
    const visibleAccounts = (userSettings.savingsMode === 'MULTI') ? userSettings.accounts : [userSettings.accounts[0]];
    visibleAccounts.forEach(acc => {
        const opt = document.createElement('option');
        opt.value = acc.id;
        opt.textContent = `${acc.name} (${acc.type})`;
        sourceSelect.appendChild(opt);
    });
    if (selectedSourceId && Array.from(sourceSelect.options).some(o => o.value === selectedSourceId)) {
        sourceSelect.value = selectedSourceId;
    }
}

function handleGoalStoreChange() {
    const val = document.getElementById('modalGoalStoreIn').value;
    document.getElementById('customGoalStoreGroup').style.display = (val === 'CUSTOM') ? 'block' : 'none';
}

function renderGoals() {
    const container = document.getElementById('goalsCardsList');
    container.textContent = '';

    if (goals.length === 0) {
        const emptyP = document.createElement('p');
        emptyP.style.cssText = 'color: var(--text-muted); font-size: 0.85rem; padding: 12px 0;';
        emptyP.textContent = 'Belum ada target tabungan impian. Klik "+ Tambah Tabungan Impian" untuk memulai.';
        container.appendChild(emptyP);
        return;
    }

    const storeGroups = getGoalStoreGroups();
    const storeGroupMap = new Map(storeGroups.map(grp => [grp.key, grp]));

    goals.forEach(g => {
        const pct = g.target > 0 ? Math.min(100, (g.current / g.target) * 100) : 0;
        const remaining = Math.max(0, g.target - g.current);
        const monthsLeft = (g.monthly > 0 && remaining > 0) ? Math.ceil(remaining / g.monthly) : 0;
        const sourceLabel = getAccountNameById(g.sourceFromId) || g.sourceFromName || 'Kas Utama';

        const grp = storeGroupMap.get(normalizeStoreKey(g.storeIn));
        const sharedCount = grp ? grp.goals.length : 1;
        const sharedTotal = grp ? grp.totalBalance : g.current;

        const card = document.createElement('div');
        card.className = 'goal-card';

        const topSection = document.createElement('div');

        const header = document.createElement('div');
        header.className = 'goal-header';

        const titleDiv = document.createElement('div');
        titleDiv.className = 'goal-title';
        titleDiv.textContent = g.name;

        const catDiv = document.createElement('div');
        catDiv.className = 'goal-category';
        catDiv.textContent = g.category;

        header.append(titleDiv, catDiv);

        const metaTags = document.createElement('div');
        metaTags.className = 'goal-meta-tags';

        const pillStore = document.createElement('span');
        pillStore.className = 'goal-meta-pill';
        pillStore.textContent = sharedCount > 1
        ? `Disimpan di: ${g.storeIn} (Gabungan ${sharedCount} target: ${formatRupiah(sharedTotal, false)})`
        : `Disimpan di: ${g.storeIn}`;

        const pillSource = document.createElement('span');
        pillSource.className = 'goal-meta-pill';
        pillSource.textContent = `Sumber: ${sourceLabel}`;

        metaTags.append(pillStore, pillSource);

        const amountsRow = document.createElement('div');
        amountsRow.className = 'goal-amounts';

        const spanCur = document.createElement('span');
        spanCur.style.color = 'var(--accent-green)';
        spanCur.textContent = formatRupiah(g.current);

        const spanTar = document.createElement('span');
        spanTar.style.color = 'var(--text-secondary)';
        spanTar.textContent = formatRupiah(g.target);

        amountsRow.append(spanCur, spanTar);

        const barBg = document.createElement('div');
        barBg.className = 'progress-bar-bg';

        const barFill = document.createElement('div');
        barFill.className = 'progress-bar-fill';
        barFill.style.width = `${pct.toFixed(1)}%`;
        barBg.appendChild(barFill);

        const subRow = document.createElement('div');
        subRow.style.cssText = 'display:flex; justify-content:space-between; font-size:0.75rem; color:var(--text-secondary); margin-top:6px;';

        const spanPct = document.createElement('span');
        const strongPct = document.createElement('strong');
        strongPct.textContent = `${pct.toFixed(1)}%`;
        spanPct.append('Tercapai: ', strongPct);

        const spanEst = document.createElement('span');
        spanEst.textContent = remaining === 0 ? 'Target Tercapai!' : (monthsLeft > 0 ? `Est. ${monthsLeft} bln lagi` : 'Setor Fleksibel');

        subRow.append(spanPct, spanEst);
        topSection.append(header, metaTags, amountsRow, barBg, subRow);

        const actions = document.createElement('div');
        actions.className = 'goal-actions';

        const btnDeposit = document.createElement('button');
        btnDeposit.type = 'button';
        btnDeposit.className = 'btn-amber';
        btnDeposit.textContent = '+ Setor';
        btnDeposit.addEventListener('click', () => openDepositGoalModal(g.id));

        const btnEdit = document.createElement('button');
        btnEdit.type = 'button';
        btnEdit.className = 'btn-blue';
        btnEdit.textContent = 'Edit';
        btnEdit.addEventListener('click', () => openGoalModal(g.id));

        const btnDelete = document.createElement('button');
        btnDelete.type = 'button';
        btnDelete.className = 'btn-rose btn-goal-trash';
        btnDelete.setAttribute('aria-label', `Hapus target ${g.name}`);
        btnDelete.title = 'Hapus Target Impian';
        btnDelete.innerHTML = SVG_TRASH_ICON;
        btnDelete.addEventListener('click', () => deleteGoal(g.id));

        actions.append(btnDeposit, btnEdit, btnDelete);
        card.append(topSection, actions);
        container.appendChild(card);
    });
}

function openGoalModal(editId = null) {
    const modal = document.getElementById('goalModal');
    const titleEl = document.getElementById('modalGoalTitle');

    if (editId) {
        const g = goals.find(item => item.id === editId);
        if (!g) return;
        titleEl.textContent = 'Edit Tabungan Impian';
        document.getElementById('modalGoalId').value = g.id;
        document.getElementById('modalGoalName').value = g.name;
        document.getElementById('modalGoalTarget').value = g.target.toLocaleString('id-ID');
        document.getElementById('modalGoalCurrent').value = g.current.toLocaleString('id-ID');
        document.getElementById('modalGoalMonthly').value = g.monthly.toLocaleString('id-ID');
        document.getElementById('modalGoalCategory').value = g.category;
        populateGoalModalSelectors(g.storeIn, g.sourceFromId);
    } else {
        titleEl.textContent = 'Tambah Tabungan Impian';
        document.getElementById('modalGoalId').value = '';
        document.getElementById('modalGoalName').value = '';
        document.getElementById('modalGoalTarget').value = '';
        document.getElementById('modalGoalCurrent').value = '';
        document.getElementById('modalGoalMonthly').value = '';
        populateGoalModalSelectors('Rekening Utama', userSettings.accounts[0]?.id || 'acc_main');
    }
    modal.classList.add('active');
}

function closeGoalModal() {
    document.getElementById('goalModal').classList.remove('active');
}

async function saveGoalModal() {
    const idVal = document.getElementById('modalGoalId').value;
    const name = normalizePlainText(document.getElementById('modalGoalName').value, 50);
    const target = parseMoneyInput(document.getElementById('modalGoalTarget').value);
    const current = parseMoneyInput(document.getElementById('modalGoalCurrent').value);
    const monthly = parseMoneyInput(document.getElementById('modalGoalMonthly').value);
    const category = normalizePlainText(document.getElementById('modalGoalCategory').value, 40);

    const storeSelectVal = document.getElementById('modalGoalStoreIn').value;
    const storeIn = formatNormalizedStoreLabel(
        storeSelectVal === 'CUSTOM'
        ? document.getElementById('modalGoalCustomStore').value
        : storeSelectVal
    );
    const sourceFromId = document.getElementById('modalGoalSourceFrom').value || 'acc_main';
    const sourceFromName = getAccountNameById(sourceFromId);

    if (!name || target <= 0) {
        await showThemeAlert('Nama Barang/Impian dan Target Nominal wajib diisi!', 'Validasi Tabungan Impian', 'warning');
        return;
    }

    if (!idVal && goals.length >= MAX_GOALS_COUNT) {
        await showThemeAlert(`Batas maksimum ${MAX_GOALS_COUNT} target tabungan impian telah tercapai.`, 'Batas Target Tercapai', 'warning');
        return;
    }

    if (idVal) {
        const g = goals.find(item => item.id === Number(idVal));
        if (g) {
            g.name = name;
            g.target = target;
            g.current = current;
            g.monthly = monthly;
            g.category = category;
            g.storeIn = storeIn;
            g.sourceFromId = sourceFromId;
            g.sourceFromName = sourceFromName;
        }
    } else {
        goals.push({
            id: generateUniqueNumericId(),
            name,
            target,
            current,
            monthly,
            category,
            storeIn,
            sourceFromId,
            sourceFromName
        });
    }

    await saveData();
    closeGoalModal();
    refreshAllViews();
}

function openDepositGoalModal(id) {
    const g = goals.find(item => item.id === id);
    if (!g) return;

    const modal = document.getElementById('depositGoalModal');
    const idInput = document.getElementById('depositGoalId');
    const titleText = document.getElementById('depositGoalTitleText');
    const routeText = document.getElementById('depositGoalRouteText');
    const amtInput = document.getElementById('depositGoalAmount');

    if (!modal || !idInput || !amtInput) return;

    const sourceAccId = g.sourceFromId || userSettings.accounts[0]?.id || 'acc_main';
    const sourceAccName = getAccountNameById(sourceAccId);
    const plannedMonthly = Number(g.monthly) || 0;

    idInput.value = String(g.id);
    if (titleText) titleText.textContent = `${g.name} (${g.storeIn})`;
    if (routeText) {
        routeText.textContent = `Sumber Dana: ${sourceAccName} • Rencana Rutin: ${plannedMonthly > 0 ? formatRupiah(plannedMonthly, false) + '/bln' : 'Fleksibel'}`;
    }

    amtInput.value = plannedMonthly > 0 ? plannedMonthly.toLocaleString('id-ID') : '';
    modal.classList.add('active');
    setTimeout(() => amtInput.focus(), 40);
}

function closeDepositGoalModal() {
    const modal = document.getElementById('depositGoalModal');
    if (modal) modal.classList.remove('active');
}

async function handleDepositGoalSubmit(e) {
    if (e) e.preventDefault();
    const id = Number(document.getElementById('depositGoalId').value);
    const g = goals.find(item => item.id === id);
    if (!g) return;

    const addVal = parseMoneyInput(document.getElementById('depositGoalAmount').value);
    if (addVal <= 0) {
        await showThemeAlert('Nominal setoran harus lebih besar dari Rp0.', 'Validasi Setoran', 'warning');
        return;
    }

    const sourceAccId = g.sourceFromId || userSettings.accounts[0]?.id || 'acc_main';
    g.current = sanitizeFiniteAmount((Number(g.current) || 0) + addVal);

    dailyLogs.unshift({
        id: generateUniqueNumericId(),
        date: getLocalDateString(),
        type: 'TABUNGAN_GOAL',
        accountId: sourceAccId,
        category: `GOAL_${g.id}`,
        title: `Setor Impian: ${g.name}`,
        amount: addVal,
        notes: `Alokasi dari ${getAccountNameById(sourceAccId)} ke ${g.storeIn}`
    });

    closeDepositGoalModal();
    await saveData();
    refreshAllViews();
}

async function deleteGoal(id) {
    const targetGoal = goals.find(item => item.id === id);
    const goalLabel = targetGoal ? `"${targetGoal.name}"` : 'ini';
    const agreed = await showVerificationConfirmModal({
        title: 'Hapus Target Tabungan Impian',
        message: `Apakah Anda yakin ingin menghapus target tabungan impian ${goalLabel}? Riwayat mutasi sebelumnya tetap tercatat di jurnal transaksi.`,
        confirmLabel: 'Ya, Hapus Target'
    });
    if (!agreed) return;
    goals = goals.filter(item => item.id !== id);
    await saveData();
    refreshAllViews();
}

// =========================================================================
// 12. ANALYTICS CHARTS (DESKTOP/TABLET) & SMART SPENDING WARNINGS
// =========================================================================
function renderSpendingAlertsAndCharts(filteredLogs, totalExpensePeriod) {
    const alertBanner = document.getElementById('spendingAlertBanner');
    const dailyLimit = Number(userSettings.dailyLimit) || 0;
    const monthlyLimit = Number(userSettings.monthlyLimit) || 0;

    const todayStr = getLocalDateString();
    const currentMonthStr = todayStr.substring(0, 7);

    const todayExpense = dailyLogs
        .filter(l => l.type === 'PENGELUARAN' && l.date === todayStr)
        .reduce((s, l) => s + (Number(l.amount) || 0), 0);

    const monthExpense = dailyLogs
        .filter(l => l.type === 'PENGELUARAN' && l.date.startsWith(currentMonthStr))
        .reduce((s, l) => s + (Number(l.amount) || 0), 0);

    const warnings = [];
    if (dailyLimit > 0 && todayExpense > dailyLimit) {
        warnings.push(`Pengeluaran HARI INI (${formatRupiah(todayExpense, false)}) telah MELEBIHI batas harian Anda (${formatRupiah(dailyLimit, false)})!`);
    } else if (dailyLimit > 0 && todayExpense >= dailyLimit * 0.85) {
        warnings.push(`Pengeluaran hari ini (${formatRupiah(todayExpense, false)}) sudah mencapai >=85% batas harian (${formatRupiah(dailyLimit, false)}).`);
    }

    if (monthlyLimit > 0 && monthExpense > monthlyLimit) {
        warnings.push(`Pengeluaran BULAN INI (${formatRupiah(monthExpense, false)}) telah MELEBIHI batas bulanan Anda (${formatRupiah(monthlyLimit, false)})!`);
    } else if (monthlyLimit > 0 && monthExpense >= monthlyLimit * 0.85) {
        warnings.push(`Pengeluaran bulan ini (${formatRupiah(monthExpense, false)}) mendekati batas bulanan (${formatRupiah(monthlyLimit, false)}).`);
    }

    if (warnings.length > 0) {
        alertBanner.style.display = 'flex';
        alertBanner.textContent = '';

        const textWrap = document.createElement('div');
        const titleStrong = document.createElement('strong');
        titleStrong.textContent = 'Peringatan Batas Pengeluaran: ';
        textWrap.append(titleStrong, warnings.join(' | '));

        const cfgBtn = document.createElement('button');
        cfgBtn.type = 'button';
        cfgBtn.className = 'btn-rose';
        cfgBtn.style.cssText = 'padding:3px 9px; min-height:26px; font-size:0.7rem; flex:none;';
        cfgBtn.textContent = 'Atur Batas';
        cfgBtn.addEventListener('click', () => openProfileModal('PREFS'));

        alertBanner.append(textWrap, cfgBtn);
    } else {
        alertBanner.style.display = 'none';
    }

    drawCategoryBarChart(filteredLogs, totalExpensePeriod);
    drawDailyTrendChart(dailyLimit);
}

function drawCategoryBarChart(filteredLogs, totalExpensePeriod) {
    const canvas = document.getElementById('categoryChart');
    if (!canvas || !canvas.getContext) return;
    const ctx = canvas.getContext('2d');
    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    const isDark = document.body.classList.contains('dark-mode') || document.body.classList.contains('retro-modern-dark');
    const textColor = isDark ? '#cbd5e1' : '#334155';
    const barBgColor = isDark ? '#334155' : '#e2e8f0';

    const catMap = {};
    filteredLogs.filter(l => l.type === 'PENGELUARAN').forEach(l => {
        catMap[l.category] = (catMap[l.category] || 0) + (Number(l.amount) || 0);
    });

    const entries = Object.entries(catMap).sort((a, b) => b[1] - a[1]).slice(0, 5);
    if (entries.length === 0 || totalExpensePeriod <= 0) {
        ctx.fillStyle = textColor;
        ctx.font = '12px sans-serif';
        ctx.fillText('Belum ada data pengeluaran pada periode ini.', 16, 82);
        return;
    }

    const palette = ['#2563eb', '#16a34a', '#d97706', '#dc2626', '#7c3aed'];
    let y = 16;
    entries.forEach(([cat, val], idx) => {
        const pct = Math.min(1, val / totalExpensePeriod);
        ctx.fillStyle = textColor;
        ctx.font = 'bold 11px sans-serif';
        ctx.fillText(`${cat} (${(pct * 100).toFixed(0)}%)`, 10, y + 10);

        ctx.fillStyle = barBgColor;
        ctx.fillRect(155, y, 145, 13);

        ctx.fillStyle = palette[idx % palette.length];
        ctx.fillRect(155, y, Math.max(4, 145 * pct), 13);

        ctx.fillStyle = textColor;
        ctx.font = '10px sans-serif';
        ctx.fillText(formatRupiah(val, false), 306, y + 10);
        y += 28;
    });
}

function drawDailyTrendChart(dailyLimit) {
    const canvas = document.getElementById('trendChart');
    if (!canvas || !canvas.getContext) return;
    const ctx = canvas.getContext('2d');
    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    const isDark = document.body.classList.contains('dark-mode') || document.body.classList.contains('retro-modern-dark');
    const textColor = isDark ? '#cbd5e1' : '#334155';

    const days = [];
    for (let i = 6; i >= 0; i--) {
        const d = new Date();
        d.setDate(d.getDate() - i);
        const iso = getLocalDateString(d);
        const sum = dailyLogs
            .filter(l => l.type === 'PENGELUARAN' && l.date === iso)
            .reduce((s, l) => s + (Number(l.amount) || 0), 0);
        days.push({ label: iso.slice(5), sum });
    }

    const maxVal = Math.max(dailyLimit, ...days.map(d => d.sum), 10000);
    const chartTop = 20;
    const chartBottom = 135;
    const chartHeight = chartBottom - chartTop;

    if (dailyLimit > 0) {
        const limitY = chartBottom - ((dailyLimit / maxVal) * chartHeight);
        ctx.strokeStyle = '#dc2626';
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.moveTo(15, limitY);
        ctx.lineTo(w - 15, limitY);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = '#dc2626';
        ctx.font = 'bold 10px sans-serif';
        ctx.fillText(`Batas: ${formatRupiah(dailyLimit, false)}`, 18, Math.max(12, limitY - 4));
    }

    const barWidth = 28;
    const gap = (w - 40 - barWidth * 7) / 6;
    days.forEach((d, idx) => {
        const x = 20 + idx * (barWidth + gap);
        const barH = (d.sum / maxVal) * chartHeight;
        const y = chartBottom - barH;

        ctx.fillStyle = (dailyLimit > 0 && d.sum > dailyLimit) ? '#dc2626' : '#2563eb';
        ctx.fillRect(x, y, barWidth, Math.max(2, barH));

        ctx.fillStyle = textColor;
        ctx.font = '10px sans-serif';
        ctx.fillText(d.label, x + 2, 152);
    });
}

// =========================================================================
// 13. CENTRAL FINANCIAL ENGINE & RECAP / PROJECTION
// =========================================================================
function updateAllCalculations() {
    ensureDefaultAccount();
    const filtered = getFilteredDailyLogs();
    const periodText = getActivePeriodText();
    const balances = calculateAccountBalances();

    const isMulti = userSettings.savingsMode === 'MULTI';
    const visibleAccounts = isMulti ? userSettings.accounts : [userSettings.accounts[0]];
    const totalRemainingBalance = visibleAccounts.reduce((acc, a) => acc + (balances[a.id] || 0), 0);

    const stripPanel = document.getElementById('multiAccountStrip');
    const stripRow = document.getElementById('accountsCardsRow');
    if (isMulti && visibleAccounts.length > 0) {
        stripPanel.style.display = 'block';
        stripRow.textContent = '';
        visibleAccounts.forEach(acc => {
            const card = document.createElement('div');
            card.className = 'acc-mini-card';

            const typeDiv = document.createElement('div');
            typeDiv.className = 'acc-mini-type';
            typeDiv.textContent = acc.type;

            const nameDiv = document.createElement('div');
            nameDiv.className = 'acc-mini-name';
            nameDiv.textContent = acc.name;

            const balDiv = document.createElement('div');
            balDiv.className = 'acc-mini-bal';
            balDiv.textContent = formatRupiah(balances[acc.id] || 0, false);

            card.append(typeDiv, nameDiv, balDiv);
            stripRow.appendChild(card);
        });
    } else {
        stripPanel.style.display = 'none';
    }

    let totalIncomePeriod = 0;
    let totalExpensePeriod = 0;
    let totalGoalDepositPeriod = 0;
    const categoryTotals = {};
    const activeDates = new Set();

    filtered.forEach(item => {
        const amt = Number(item.amount) || 0;
        activeDates.add(item.date);
        if (item.type === 'PEMASUKAN') {
            totalIncomePeriod += amt;
        } else if (item.type === 'TABUNGAN_GOAL') {
            totalGoalDepositPeriod += amt;
        } else if (item.type === 'TRANSFER_OUT' || item.type === 'TRANSFER_IN') {
            // Pemindahan internal antar media tabungan tidak dihitung sebagai pemasukan/pengeluaran baru
        } else {
            totalExpensePeriod += amt;
            const cat = item.category || 'Lainnya';
            categoryTotals[cat] = (categoryTotals[cat] || 0) + amt;
        }
    });

    const totalGoalAccumulation = goals.reduce((sum, g) => sum + (Number(g.current) || 0), 0);

    document.getElementById('dispIncome').textContent = formatRupiah(totalIncomePeriod);
    document.getElementById('dispExpense').textContent = formatRupiah(totalExpensePeriod);
    document.getElementById('dispNet').textContent = formatRupiah(totalRemainingBalance);
    document.getElementById('dispTotalGoalAccumulation').textContent = formatRupiah(totalGoalAccumulation);

    document.getElementById('dispFilterLabel1').textContent = periodText;
    document.getElementById('dispFilterLabel2').textContent = periodText;
    document.getElementById('dispAccountModeSub').textContent = isMulti
    ? `Gabungan ${visibleAccounts.length} Media Tabungan`
    : `Media: ${visibleAccounts[0].name}`;

    const pdfFilterEl = document.getElementById('pdfPrintFilter');
    const pdfDateEl = document.getElementById('pdfPrintDate');
    if (pdfFilterEl) pdfFilterEl.textContent = periodText;
    if (pdfDateEl) {
        pdfDateEl.textContent = new Date().toLocaleDateString('id-ID', { day: '2-digit', month: 'long', year: 'numeric' });
    }

    const pdfIncEl = document.getElementById('pdfPrintPeriodIncome');
    const pdfExpEl = document.getElementById('pdfPrintPeriodExpense');
    const pdfGoalEl = document.getElementById('pdfPrintPeriodGoal');
    if (pdfIncEl) pdfIncEl.textContent = formatRupiah(totalIncomePeriod);
    if (pdfExpEl) pdfExpEl.textContent = formatRupiah(totalExpensePeriod);
    if (pdfGoalEl) pdfGoalEl.textContent = formatRupiah(totalGoalDepositPeriod);

    document.getElementById('recapPeriodTitle').textContent = periodText;
    renderRecapTable(categoryTotals, totalExpensePeriod, activeDates.size || 1);
    renderTimeline(totalIncomePeriod, totalExpensePeriod, totalRemainingBalance);
    renderSpendingAlertsAndCharts(filtered, totalExpensePeriod);
}

function renderRecapTable(categoryTotals, totalExpensePeriod, activeDaysCount) {
    const tbody = document.getElementById('recapTableBody');
    const categories = Object.keys(categoryTotals);
    tbody.textContent = '';

    if (categories.length === 0) {
        const tr = document.createElement('tr');
        const td = document.createElement('td');
        td.colSpan = 5;
        td.className = 'text-center';
        td.style.cssText = 'padding: 18px; color: var(--text-muted);';
        td.textContent = 'Belum ada pengeluaran pada periode ini untuk direkapitulasi.';
        tr.appendChild(td);
        tbody.appendChild(tr);
        return;
    }

    categories.sort((a, b) => categoryTotals[b] - categoryTotals[a]);

    categories.forEach(cat => {
        const amt = categoryTotals[cat];
        const avgPerDay = amt / activeDaysCount;
        const pct = totalExpensePeriod > 0 ? (amt / totalExpensePeriod) * 100 : 0;

        let badgeClass = 'tag-pemasukan';
        let statusText = 'Terkendali';
        if (pct > 45) {
            badgeClass = 'tag-transport';
            statusText = 'Porsi Dominan';
        } else if (pct > 25) {
            badgeClass = 'tag-makan';
            statusText = 'Perlu Pantauan';
        }

        const tr = document.createElement('tr');

        const tdCat = document.createElement('td');
        tdCat.className = 'font-bold';
        tdCat.textContent = cat;

        const tdAmt = document.createElement('td');
        tdAmt.className = 'text-right font-bold';
        tdAmt.textContent = formatRupiah(amt);

        const tdAvg = document.createElement('td');
        tdAvg.className = 'text-right';
        tdAvg.style.color = 'var(--text-secondary)';
        tdAvg.textContent = formatRupiah(avgPerDay);

        const tdPct = document.createElement('td');
        tdPct.className = 'text-right font-bold';
        tdPct.textContent = `${pct.toFixed(1)}%`;

        const tdStat = document.createElement('td');
        tdStat.className = 'text-center';
        const spanStat = document.createElement('span');
        spanStat.className = `badge-tag ${badgeClass}`;
        spanStat.textContent = statusText;
        tdStat.appendChild(spanStat);

        tr.append(tdCat, tdAmt, tdAvg, tdPct, tdStat);
        tbody.appendChild(tr);
    });
}

function renderTimeline(estMonthlyIncome, estMonthlyExpense, currentNetBalance) {
    const tbody = document.getElementById('timelineTableBody');
    const netMonthlyFlow = Math.max(0, estMonthlyIncome - estMonthlyExpense);
    const totalTargets = goals.reduce((s, g) => s + Math.max(0, (Number(g.target) || 0) - (Number(g.current) || 0)), 0);

    tbody.textContent = '';

    if (estMonthlyIncome === 0 && currentNetBalance === 0) {
        const tr = document.createElement('tr');
        const td = document.createElement('td');
        td.colSpan = 5;
        td.className = 'text-center';
        td.style.cssText = 'padding: 18px; color: var(--text-muted);';
        td.textContent = 'Catat pemasukan terlebih dahulu untuk menghitung proyeksi 12 bulan ke depan.';
        tr.appendChild(td);
        tbody.appendChild(tr);
        return;
    }

    for (let m = 1; m <= 12; m++) {
        const accum = currentNetBalance + (netMonthlyFlow * m);
        const statusDesc = (totalTargets > 0 && accum >= totalTargets)
            ? 'Seluruh Target Impian Tercapai'
            : (totalTargets > 0 ? `Progres ${Math.min(100, (accum / totalTargets) * 100).toFixed(0)}% dari Kebutuhan Target` : 'Akumulasi Dana Bebas');

        const tr = document.createElement('tr');

        const tdM = document.createElement('td');
        tdM.className = 'text-center font-bold';
        tdM.textContent = `Bulan ke-${m}`;

        const tdInc = document.createElement('td');
        tdInc.className = 'text-right';
        tdInc.style.color = 'var(--accent-green)';
        tdInc.textContent = formatRupiah(estMonthlyIncome, false);

        const tdExp = document.createElement('td');
        tdExp.className = 'text-right';
        tdExp.style.color = 'var(--accent-rose)';
        tdExp.textContent = formatRupiah(estMonthlyExpense, false);

        const tdAcc = document.createElement('td');
        tdAcc.className = 'text-right font-bold';
        tdAcc.style.color = 'var(--accent-blue)';
        tdAcc.textContent = formatRupiah(accum, false);

        const tdStat = document.createElement('td');
        tdStat.style.fontSize = '0.78rem';
        tdStat.textContent = statusDesc;

        tr.append(tdM, tdInc, tdExp, tdAcc, tdStat);
        tbody.appendChild(tr);
    }
}

// =========================================================================
// 14. PROFESSIONAL EXPORT: PDF (PRINT) & COLORED EXCEL (.XLSX)
// =========================================================================
function populatePdfPrintBalances() {
    ensureDefaultAccount();
    const balances = calculateAccountBalances();
    const isMulti = userSettings.savingsMode === 'MULTI';
    const visibleAccounts = isMulti ? userSettings.accounts : [userSettings.accounts[0]];

    const tbody = document.getElementById('pdfPrintBalanceBody');
    const totalEl = document.getElementById('pdfPrintTotalBalance');
    if (!tbody || !totalEl) return;

    tbody.textContent = '';
    let grandTotal = 0;

    visibleAccounts.forEach((acc, idx) => {
        const bal = Number(balances[acc.id]) || 0;
        grandTotal += bal;

        const tr = document.createElement('tr');

        const tdNo = document.createElement('td');
        tdNo.className = 'text-center';
        tdNo.textContent = String(idx + 1);

        const tdName = document.createElement('td');
        tdName.className = 'font-bold';
        tdName.textContent = acc.name;

        const tdType = document.createElement('td');
        tdType.textContent = acc.type;

        const tdBal = document.createElement('td');
        tdBal.className = 'text-right font-bold';
        tdBal.textContent = formatRupiah(bal);

        tr.append(tdNo, tdName, tdType, tdBal);
        tbody.appendChild(tr);
    });

    totalEl.textContent = formatRupiah(grandTotal);
}

function triggerPDFPrint() {
    const dailyTabBtn = document.querySelector('.tab-btn[data-tab="tab-daily"]');
    switchTab('tab-daily', dailyTabBtn);
    closeProfileModal();
    populatePdfPrintBalances();
    updateAllCalculations();
    setTimeout(() => { window.print(); }, 180);
}

async function exportStyledExcel() {
    if (typeof XLSX === 'undefined') {
        await showThemeAlert('Library Excel sedang dimuat. Silakan coba beberapa saat lagi.', 'Memuat Modul', 'warning');
        return;
    }

    const filtered = getFilteredDailyLogs().sort((a, b) => new Date(b.date) - new Date(a.date));
    const periodText = sanitizeExcelCellText(getActivePeriodText());
    const ownerText = sanitizeExcelCellText(
        currentUser ? `${currentUser.nickname} (@${currentUser.username})` : 'Pengguna Lokal'
    );
    const balances = calculateAccountBalances();
    const isMulti = userSettings.savingsMode === 'MULTI';
    const visibleAccounts = isMulti ? userSettings.accounts : [userSettings.accounts[0]];

    const wb = XLSX.utils.book_new();
    const wsData = [
        ['LAPORAN SISA SALDO MEDIA TABUNGAN & MUTASI KEUANGAN'],
        [`Pemilik Akun: ${ownerText} | Periode: ${periodText}`],
        [],
        ['POSISI SISA SALDO MEDIA TABUNGAN'],
        ['No', 'Nama Media / Rekening', 'Jenis Media', 'Sisa Saldo (Rp)']
    ];

    let totalSaldoKeseluruhan = 0;
    visibleAccounts.forEach((acc, i) => {
        const bal = Number(balances[acc.id]) || 0;
        totalSaldoKeseluruhan += bal;
        wsData.push([
            i + 1,
            sanitizeExcelCellText(acc.name),
            sanitizeExcelCellText(acc.type),
            bal
        ]);
    });
    wsData.push(['', 'TOTAL SISA SALDO SELURUH MEDIA', '', totalSaldoKeseluruhan]);
    wsData.push([]);
    wsData.push(['RIWAYAT MUTASI TRANSAKSI']);
    wsData.push(['No', 'Tanggal', 'Jenis Mutasi', 'Media / Sumber Dana', 'Kategori Pos', 'Deskripsi Transaksi', 'Nominal (Rp)', 'Catatan']);

    let totInc = 0, totExp = 0, totSav = 0;

    filtered.forEach((item, idx) => {
        const amt = Number(item.amount) || 0;
        let jenisLabel = 'Pengeluaran';
        if (item.type === 'PEMASUKAN') { jenisLabel = 'Pemasukan'; totInc += amt; }
        else if (item.type === 'TABUNGAN_GOAL') { jenisLabel = 'Alokasi Impian'; totSav += amt; }
        else if (item.type === 'TRANSFER_OUT') { jenisLabel = 'Transfer Keluar'; }
        else if (item.type === 'TRANSFER_IN') { jenisLabel = 'Transfer Masuk'; }
        else { totExp += amt; }

        wsData.push([
            idx + 1,
            sanitizeExcelCellText(item.date),
            jenisLabel,
            sanitizeExcelCellText(getAccountNameById(item.accountId, item)),
            sanitizeExcelCellText(item.category),
            sanitizeExcelCellText(item.title),
            amt,
            sanitizeExcelCellText(item.notes || '-')
        ]);
    });

    wsData.push([]);
    wsData.push(['', '', '', '', '', 'TOTAL PEMASUKAN PERIODE', totInc, '']);
    wsData.push(['', '', '', '', '', 'TOTAL PENGELUARAN PERIODE', totExp, '']);
    wsData.push(['', '', '', '', '', 'TOTAL ALOKASI IMPIAN PERIODE', totSav, '']);

    const ws = XLSX.utils.aoa_to_sheet(wsData);

    ws['!cols'] = [
        { wch: 6 },
        { wch: 16 },
        { wch: 18 },
        { wch: 24 },
        { wch: 22 },
        { wch: 30 },
        { wch: 20 },
        { wch: 26 }
    ];

    const headerStyle = {
        font: { bold: true, color: { rgb: "FFFFFF" }, sz: 11 },
        fill: { fgColor: { rgb: "1E3A8A" } },
        alignment: { horizontal: "center", vertical: "center" }
    };
    const titleStyle = {
        font: { bold: true, color: { rgb: "0F172A" }, sz: 13 }
    };

    if (ws['A1']) ws['A1'].s = titleStyle;
    if (ws['A4']) ws['A4'].s = { font: { bold: true, color: { rgb: "1E3A8A" }, sz: 11 } };

    ['A5', 'B5', 'C5', 'D5'].forEach(ref => {
        if (ws[ref]) ws[ref].s = headerStyle;
    });

    const balStartRow = 6;
    const balEndRow = balStartRow + visibleAccounts.length - 1;
    for (let r = balStartRow; r <= balEndRow; r++) {
        const cellD = ws[`D${r}`];
        if (cellD) {
            cellD.z = '#,##0';
            cellD.s = { font: { bold: true, color: { rgb: "1E3A8A" } } };
        }
    }

    const totalBalRow = balEndRow + 1;
    if (ws[`B${totalBalRow}`]) ws[`B${totalBalRow}`].s = { font: { bold: true } };
    if (ws[`D${totalBalRow}`]) {
        ws[`D${totalBalRow}`].z = '#,##0';
        ws[`D${totalBalRow}`].s = {
            font: { bold: true, color: { rgb: "166534" } },
            fill: { fgColor: { rgb: "DCFCE7" } }
        };
    }

    const mutationSectionRow = totalBalRow + 2;
    const mutationHeaderRow = mutationSectionRow + 1;
    if (ws[`A${mutationSectionRow}`]) {
        ws[`A${mutationSectionRow}`].s = { font: { bold: true, color: { rgb: "1E3A8A" }, sz: 11 } };
    }

    ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'].forEach(col => {
        const cellRef = `${col}${mutationHeaderRow}`;
        if (ws[cellRef]) ws[cellRef].s = headerStyle;
    });

    const mutStartRow = mutationHeaderRow + 1;
    for (let i = 0; i < filtered.length; i++) {
        const r = mutStartRow + i;
        const item = filtered[i];
        let rowBg = "FEE2E2";
        let fontColor = "991B1B";

        if (item.type === 'PEMASUKAN') {
            rowBg = "DCFCE7";
            fontColor = "166534";
        } else if (item.type === 'TABUNGAN_GOAL') {
            rowBg = "F3E8FF";
            fontColor = "6B21A8";
        } else if (item.type === 'TRANSFER_OUT') {
            rowBg = "FEF3C7";
            fontColor = "92400E";
        } else if (item.type === 'TRANSFER_IN') {
            rowBg = "E0F2FE";
            fontColor = "075985";
        }

        ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'].forEach(col => {
            const cell = ws[`${col}${r}`];
            if (cell) {
                cell.s = {
                    fill: { fgColor: { rgb: rowBg } },
                    font: { color: { rgb: fontColor }, bold: (col === 'C' || col === 'G') }
                };
                if (col === 'G') cell.z = '#,##0';
            }
        });
    }

    const summaryStart = mutStartRow + filtered.length + 1;
    for (let s = 0; s < 3; s++) {
        const r = summaryStart + s;
        if (ws[`F${r}`]) ws[`F${r}`].s = { font: { bold: true } };
        if (ws[`G${r}`]) {
            ws[`G${r}`].s = { font: { bold: true } };
            ws[`G${r}`].z = '#,##0';
        }
    }

    XLSX.utils.book_append_sheet(wb, ws, 'Saldo_dan_Mutasi');
    XLSX.writeFile(wb, `MoNa_Mutasi_Saldo_${getLocalDateString()}.xlsx`);
}

// =========================================================================
// 15. INITIALIZE EVENT LISTENERS (ZERO INLINE HANDLERS)
// =========================================================================
document.addEventListener('DOMContentLoaded', () => {
    document.querySelectorAll('.btn-toggle-eye').forEach(btn => {
        btn.innerHTML = SVG_EYE_OPEN;
        btn.addEventListener('click', () => {
            togglePasswordVisibility(btn.dataset.eyeTarget, btn);
        });
    });

    document.getElementById('headerAvatarBox').addEventListener('click', () => openProfileModal('PROFILE'));
    document.getElementById('userAuthStatus').addEventListener('click', () => openProfileModal('PROFILE'));
    document.getElementById('btnBannerOpenLogin').addEventListener('click', () => openAuthModal('LOGIN'));

    const btnCloseNotice = document.getElementById('btnCloseGuestNotice');
    if (btnCloseNotice) btnCloseNotice.addEventListener('click', dismissGuestNotice);

    document.getElementById('btnExportPDF').addEventListener('click', triggerPDFPrint);
    document.getElementById('btnExportExcel').addEventListener('click', exportStyledExcel);

    document.getElementById('timeFilterMode').addEventListener('change', toggleFilterModeControls);
    ['filterMonthVal', 'filterWeekVal', 'filterStartDate', 'filterEndDate'].forEach(id => {
        document.getElementById(id).addEventListener('change', updateAllCalculations);
    });

    document.querySelectorAll('#mainTabsHeader .tab-btn').forEach(btn => {
        btn.addEventListener('click', () => switchTab(btn.dataset.tab, btn));
    });

    document.getElementById('dailyForm').addEventListener('submit', handleAddDailyLog);
    document.getElementById('dailyType').addEventListener('change', updateTransactionFormOptions);
    document.getElementById('dailyAccountSource').addEventListener('change', function() {
        if (document.getElementById('dailyType').value === 'TRANSFER') {
            const destSelect = document.getElementById('dailyTransferDest');
            const prevDest = destSelect ? destSelect.value : '';
            populateTransferDestinationSelect(destSelect, this.value, prevDest);
        }
    });

    const btnGoalToggle = document.getElementById('btnToggleUseGoalFunds');
    const lblGoalToggle = document.getElementById('lblToggleUseGoalFunds');
    if (btnGoalToggle) {
        btnGoalToggle.addEventListener('click', toggleExpenseGoalSource);
    }
    if (lblGoalToggle) {
        lblGoalToggle.addEventListener('click', toggleExpenseGoalSource);
    }

    document.getElementById('dailyFilterType').addEventListener('change', renderDailyLogs);
    document.getElementById('btnTabAddGoal').addEventListener('click', () => openGoalModal());

    document.getElementById('btnCloseProfileModal').addEventListener('click', closeProfileModal);
    document.querySelectorAll('#profileModal .auth-tab-item').forEach(tab => {
        tab.addEventListener('click', () => switchProfileSection(tab.dataset.profSec));
    });

    document.getElementById('avatarFileInput').addEventListener('change', handleSecureAvatarUpload);
    document.getElementById('btnRemoveAvatar').addEventListener('click', removeProfileAvatar);
    document.getElementById('btnProfileOpenLogin').addEventListener('click', () => openAuthModal('LOGIN'));
    document.getElementById('btnSecurityOpenLogin').addEventListener('click', () => openAuthModal('LOGIN'));
    document.getElementById('formEditProfileIdentity').addEventListener('submit', handleUpdateProfileIdentity);

    document.getElementById('formChangePassword').addEventListener('submit', (e) => {
        e.preventDefault();
        handleChangePassword();
    });
    document.getElementById('btnAuthLogout').addEventListener('click', handleAuthLogout);
    document.getElementById('btnDeleteAccount').addEventListener('click', handleDeleteAccount);

    document.getElementById('savingsModeSelect').addEventListener('change', handleSavingsModeChange);
    document.getElementById('btnAddSavingsAccount').addEventListener('click', handleAddSavingsAccount);
    document.getElementById('btnSaveSpendingLimits').addEventListener('click', handleSaveSpendingLimits);
    document.getElementById('btnResetAppData').addEventListener('click', handleResetAppData);

    document.getElementById('btnCloseEditAccountModal').addEventListener('click', closeEditAccountModal);
    document.getElementById('btnCancelEditAccountModal').addEventListener('click', closeEditAccountModal);
    document.getElementById('formEditAccountModal').addEventListener('submit', saveEditAccountModal);

    document.getElementById('btnThemeLight').addEventListener('click', () => setTheme('light'));
    document.getElementById('btnThemeDark').addEventListener('click', () => setTheme('dark'));
    document.getElementById('btnThemeRetro').addEventListener('click', () => setTheme('retro'));
    document.getElementById('btnThemeRetroModern').addEventListener('click', () => setTheme('retro-modern'));
    document.getElementById('btnRetroShadeLight').addEventListener('click', () => setTheme('retro-modern', 'light'));
    document.getElementById('btnRetroShadeDark').addEventListener('click', () => setTheme('retro-modern', 'dark'));

    document.getElementById('btnCloseAuthModal').addEventListener('click', closeAuthModal);
    document.getElementById('tabSwitchLogin').addEventListener('click', () => switchAuthMode('LOGIN'));
    document.getElementById('tabSwitchRegister').addEventListener('click', () => switchAuthMode('REGISTER'));
    document.getElementById('formLoginMode').addEventListener('submit', (e) => {
        e.preventDefault();
        handleAuthLogin();
    });
    document.getElementById('formRegisterMode').addEventListener('submit', (e) => {
        e.preventDefault();
        handleAuthRegister();
    });

    document.getElementById('btnCloseGoalModal').addEventListener('click', closeGoalModal);
    document.getElementById('btnCancelGoalModal').addEventListener('click', closeGoalModal);
    document.getElementById('btnSaveGoalModal').addEventListener('click', saveGoalModal);
    document.getElementById('modalGoalStoreIn').addEventListener('change', handleGoalStoreChange);

    document.getElementById('btnCloseDepositGoalModal').addEventListener('click', closeDepositGoalModal);
    document.getElementById('btnCancelDepositGoalModal').addEventListener('click', closeDepositGoalModal);
    document.getElementById('formDepositGoalModal').addEventListener('submit', handleDepositGoalSubmit);

    document.getElementById('btnCloseEditLogModal').addEventListener('click', closeEditLogModal);
    document.getElementById('btnCancelEditLogModal').addEventListener('click', closeEditLogModal);
    document.getElementById('btnSaveEditLogModal').addEventListener('click', saveEditedLog);
    document.getElementById('editLogType').addEventListener('change', function() {
        const editAccSelect = document.getElementById('editLogAccountSource');
        const editCatSelect = document.getElementById('editLogCategory');
        populateAccountSourceSelect(editAccSelect, this.value, '', null);
        populateCategorySelect(editCatSelect, this.value);
    });

    setupMoneyInputFormatting();
    initApp();
});
