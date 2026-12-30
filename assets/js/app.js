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

let currentUser = null;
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
// 1B. THEME-AWARE SYSTEM ALERT MODAL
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
// 2. THEME SYSTEM ENGINE (STANDAR & RETRO KLASIK)
// =========================================================================
function setTheme(theme) {
    const chosen = theme === 'retro' ? 'retro' : 'light';
    document.body.classList.toggle('retro-mode', chosen === 'retro');
    try {
        localStorage.setItem('mona_theme', chosen);
    } catch (e) {}

    document.getElementById('btnThemeLight')?.classList.toggle('active', chosen === 'light');
    document.getElementById('btnThemeRetro')?.classList.toggle('active', chosen === 'retro');
    updateAllCalculations();
}

function initTheme() {
    let savedTheme = 'light';
    try {
        savedTheme = localStorage.getItem('mona_theme') || 'light';
    } catch (e) {}
    setTheme(savedTheme);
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
        } else if (log.type === 'TABUNGAN_GOAL') {
            const sourceDebited = (Number(log.grossAmount) > 0 && Number(log.adminFee) > 0)
                ? Number(log.grossAmount)
                : amt;
            if (Object.prototype.hasOwnProperty.call(balances, srcId)) balances[srcId] -= sourceDebited;
            else balances[defaultAccId] -= sourceDebited;
        } else if (log.type === 'TRANSFER_OUT') {
            if (Object.prototype.hasOwnProperty.call(balances, srcId)) balances[srcId] -= amt;
            else balances[defaultAccId] -= amt;
        }
    });

    return balances;
}

function buildTransactionBalanceSnapshots() {
    ensureDefaultAccount();
    const running = {};
    userSettings.accounts.forEach(acc => {
        running[acc.id] = Number(acc.initialBalance) || 0;
    });
    const snapshots = new Map();
    const defaultAccId = userSettings.accounts[0]?.id || 'acc_main';
    const ordered = [...dailyLogs].sort((a, b) =>
        a.date.localeCompare(b.date) || Number(a.id) - Number(b.id)
    );

    ordered.forEach(log => {
        const rawAccountId = log.accountId || defaultAccId;
        const isGoalSource = String(rawAccountId).startsWith('GOAL_') ||
            (Array.isArray(log.goalAllocations) && log.goalAllocations.length > 0);
        const accountId = Object.prototype.hasOwnProperty.call(running, rawAccountId)
            ? rawAccountId : defaultAccId;
        const before = Number(running[accountId]) || 0;
        let delta = 0;

        if (log.type === 'PEMASUKAN' || log.type === 'TRANSFER_IN') {
            delta = Number(log.amount) || 0;
        } else if (log.type === 'PENGELUARAN') {
            delta = isGoalSource ? 0 : -(Number(log.amount) || 0);
        } else if (log.type === 'TABUNGAN_GOAL') {
            const debit = Number(log.grossAmount) > 0 && Number(log.adminFee) > 0
                ? Number(log.grossAmount) : (Number(log.amount) || 0);
            delta = -debit;
        } else if (log.type === 'TRANSFER_OUT') {
            delta = -(Number(log.amount) || 0);
        }

        const after = before + delta;
        snapshots.set(String(log.id), {
            before,
            after,
            accountId: rawAccountId,
            isGoalSource
        });
        running[accountId] = after;
    });
    return snapshots;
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
    const newInitialBalance = sanitizeSignedAmount(newTargetBalance - transactionNetDelta);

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
// FIREBASE AUTHENTICATION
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
function showPageFromHash() {
    const route = window.location.hash.replace('#/', '');
    const page = MONA_PAGES.find(p => p.route === route) || MONA_PAGES[0];

    document.body.dataset.page = page.route;
    document.querySelectorAll('.tab-content').forEach(el => el.classList.toggle('active', el.id === page.tab));
    document.querySelectorAll('.mona-nav-item').forEach(nav => {
        const active = nav.dataset.tab === page.tab;
        nav.classList.toggle('active', active);
        if (active) nav.setAttribute('aria-current', 'page');
        else nav.removeAttribute('aria-current');
    });
    animatePanelEntrance(document.getElementById(page.tab));
    const tip = document.getElementById('chartTooltip');
    if (tip) tip.hidden = true;
    window.scrollTo(0, 0);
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
    syncOptionalFields();
    updateAdminFeePreview();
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

function readCashbackInput() {
    const mode = document.getElementById('cashbackMode').value === 'FIXED' ? 'FIXED' : 'PERCENT';
    const raw = document.getElementById('cashbackValue').value.trim();
    const value = mode === 'FIXED' ? parseMoneyInput(raw) : Number(raw.replace(',', '.') || 0);
    return { mode, value };
}

function cashbackFrom(amount, mode, value) {
    if (!Number.isFinite(value) || value <= 0) return 0;
    return sanitizeFiniteAmount(mode === 'PERCENT' ? amount * Math.min(value, 100) / 100 : value);
}

// Satu tempat untuk menentukan field opsional mana yang tampil.
function syncOptionalFields() {
    const canCashback = document.getElementById('dailyType').value === 'PENGELUARAN' && !useGoalFundsForExpense;
    const cashbackToggle = document.getElementById('enableCashback');
    if (!canCashback) cashbackToggle.checked = false;
    document.getElementById('cashbackSettings').hidden = !canCashback;
    document.getElementById('cashbackControls').hidden = !cashbackToggle.checked;

    const feeOn = document.getElementById('enableAdminFee').checked;
    document.getElementById('adminFeeFieldGroup').hidden = !feeOn;
    document.getElementById('dailyAdminFee').disabled = !feeOn;
    if (!feeOn) document.getElementById('dailyAdminFee').value = '';

    const fixed = document.getElementById('cashbackMode').value === 'FIXED';
    document.getElementById('lblCashbackValue').textContent = fixed ? 'Cashback (Rp)' : 'Cashback (%)';
    document.getElementById('cashbackValue').placeholder = fixed ? 'Contoh: 5.000' : 'Contoh: 10';
}

function resetOptionalFields() {
    document.getElementById('enableAdminFee').checked = false;
    document.getElementById('enableCashback').checked = false;
    document.getElementById('cashbackValue').value = '';
    syncOptionalFields();
}

function updateAdminFeePreview() {
    const previewEl = document.getElementById('adminFeePreviewText');
    if (!previewEl) return;

    const type = document.getElementById('dailyType').value;
    const rawAmount = parseMoneyInput(document.getElementById('dailyAmount').value);
    const adminFee = document.getElementById('enableAdminFee')?.checked ? parseMoneyInput(document.getElementById('dailyAdminFee')?.value || 0) : 0;

    const cashbackEnabled = document.getElementById('enableCashback')?.checked && type === 'PENGELUARAN';
    if (rawAmount <= 0 || (adminFee <= 0 && !cashbackEnabled)) {
        previewEl.style.display = 'none';
        previewEl.textContent = '';
        return;
    }

    previewEl.style.display = 'block';
    if (type === 'TRANSFER') {
        const netReceived = Math.max(0, rawAmount - adminFee);
        previewEl.textContent = `Rincian Transfer: Keluar dari sumber ${formatRupiah(rawAmount, false)} − Biaya admin ${formatRupiah(adminFee, false)} = Dana masuk bersih ke tujuan ${formatRupiah(netReceived, false)}.`;
    } else if (type === 'PEMASUKAN') {
        const netIncome = Math.max(0, rawAmount - adminFee);
        previewEl.textContent = `Rincian Pemasukan: Bruto ${formatRupiah(rawAmount, false)} − Biaya admin ${formatRupiah(adminFee, false)} = Saldo masuk bersih ${formatRupiah(netIncome, false)}.`;
    } else if (type === 'TABUNGAN_GOAL') {
        const netAllocated = Math.max(0, rawAmount - adminFee);
        previewEl.textContent = `Rincian Alokasi: Terpotong dari sumber ${formatRupiah(rawAmount, false)} − Biaya admin ${formatRupiah(adminFee, false)} = Masuk ke Tabungan Impian ${formatRupiah(netAllocated, false)}.`;
    } else {
        const totalDebit = sanitizeFiniteAmount(rawAmount + adminFee);
        const enabled = document.getElementById('enableCashback')?.checked && type === 'PENGELUARAN';
        const { mode, value } = readCashbackInput();
        const cashback = enabled ? cashbackFrom(rawAmount, mode, value) : 0;
        previewEl.textContent = `Rincian Pengeluaran: ${formatRupiah(rawAmount, false)} + Admin ${formatRupiah(adminFee, false)} − Cashback ${formatRupiah(cashback, false)} = Dampak bersih saldo −${formatRupiah(Math.max(0, totalDebit - cashback), false)}.`;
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
    const lblAmount = document.getElementById('lblDailyAmount');
    const lblAdminFee = document.getElementById('lblDailyAdminFee');
    const titleInput = document.getElementById('dailyTitle');
    const submitBtn = document.getElementById('btnSubmitDailyForm');

    syncExpenseGoalToggleUI(type);

    if (type === 'TRANSFER') {
        lblAcc.textContent = 'Sumber Dana (Asal)';
        if (transferDestGroup) transferDestGroup.style.display = 'block';
        if (catGroup) catGroup.style.display = 'none';
        if (lblTitle) lblTitle.textContent = 'Keterangan Pemindahan (Opsional)';
        if (lblAmount) lblAmount.textContent = 'Nominal Transfer (Rp)';
        if (lblAdminFee) lblAdminFee.textContent = 'Biaya Admin Transfer (Rp)';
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
        if (lblAmount) lblAmount.textContent = 'Nominal (Rp)';
        if (lblAdminFee) lblAdminFee.textContent = 'Biaya Admin (Rp)';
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
    syncOptionalFields();
    updateAdminFeePreview();
}

// =========================================================================
// 9. DAILY MUTATION CRUD (WITH BIAYA ADMIN & DETERMINISTIC GOAL ALLOCATION)
// =========================================================================
function composeAdminFeeNote(baseNote, adminFee, detailPrefix = '') {
    const cleanBase = normalizePlainText(baseNote, 120);
    if (!adminFee || adminFee <= 0) return cleanBase;
    const feeText = detailPrefix
        ? `${detailPrefix} (Biaya admin ${formatRupiah(adminFee, false)})`
        : `Biaya admin ${formatRupiah(adminFee, false)}`;
    if (!cleanBase) return normalizePlainText(feeText, 160);
    if (cleanBase.toLowerCase().includes('biaya admin')) return cleanBase;
    return normalizePlainText(`${cleanBase} | ${feeText}`, 160);
}

// Buang teks biaya admin buatan sistem agar tidak tertinggal saat nominal diubah.
function stripAdminNote(note) {
    return String(note || '')
        .replace(/(^|\s*\|\s*)(Pokok|Masuk bersih dari|Dialokasikan bersih dari|Diterima bersih dari) Rp[\d.]+ \(Biaya admin [^)]*\)/g, '')
        .replace(/(^|\s*\|\s*)Biaya admin Rp[\d.]+/g, '')
        .replace(/ \(Biaya admin [^)]*\)/g, '')
        .replace(/ setelah potongan biaya admin Rp[\d.]+ \(dari Rp[\d.]+\)/g, '')
        .replace(/^\s*\|\s*/, '')
        .trim();
}

async function handleAddDailyLog(e) {
    e.preventDefault();

    const dateVal = document.getElementById('dailyDate').value;
    const type = document.getElementById('dailyType').value;
    const accountId = document.getElementById('dailyAccountSource').value;
    const cat = document.getElementById('dailyCategory').value;
    const rawTitle = normalizePlainText(document.getElementById('dailyTitle').value, 80);
    const amount = parseMoneyInput(document.getElementById('dailyAmount').value);
    const adminFee = document.getElementById('enableAdminFee')?.checked ? parseMoneyInput(document.getElementById('dailyAdminFee')?.value || 0) : 0;
    const cashbackEnabled = type === 'PENGELUARAN' && !!document.getElementById('enableCashback')?.checked;
    const { mode: cashbackMode, value: cashbackValue } = readCashbackInput();
    const cashbackAmount = cashbackEnabled ? cashbackFrom(amount, cashbackMode, cashbackValue) : 0;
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
        if (adminFee >= amount) {
            await showThemeAlert(
                `Biaya admin (${formatRupiah(adminFee, false)}) harus lebih kecil dari nominal transfer (${formatRupiah(amount, false)}).`,
                'Validasi Biaya Admin',
                'warning'
            );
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

        const netReceivedAmount = sanitizeFiniteAmount(amount - adminFee);
        const pairId = generateUniqueNumericId();
        const outId = generateUniqueNumericId();
        const inId = generateUniqueNumericId();
        const customSuffix = rawTitle ? ` — ${rawTitle}` : '';

        const defaultOutNote = adminFee > 0
            ? `Dana keluar dari ${sourceName} ke ${destName} (Biaya admin ${formatRupiah(adminFee, false)}, diterima ${formatRupiah(netReceivedAmount, false)})`
            : `Dana keluar dari ${sourceName} ke ${destName}`;

        const defaultInNote = adminFee > 0
            ? `Dana masuk ke ${destName} dari ${sourceName} setelah potongan biaya admin ${formatRupiah(adminFee, false)} (dari ${formatRupiah(amount, false)})`
            : `Dana masuk ke ${destName} dari ${sourceName}`;

        const outLog = {
            id: outId,
            date: dateVal,
            type: 'TRANSFER_OUT',
            accountId: accountId,
            counterpartAccountId: destAccountId,
            transferPairId: pairId,
            category: 'Pemindahan Dana',
            title: `Transfer Keluar: ${sourceName} → ${destName}${customSuffix}`,
            amount: amount,
            grossAmount: amount,
            notes: notes ? composeAdminFeeNote(notes, adminFee) : defaultOutNote
        };
        if (adminFee > 0) outLog.adminFee = adminFee;

        const inLog = {
            id: inId,
            date: dateVal,
            type: 'TRANSFER_IN',
            accountId: destAccountId,
            counterpartAccountId: accountId,
            transferPairId: pairId,
            category: 'Pemindahan Dana',
            title: `Transfer Masuk: ${sourceName} → ${destName}${customSuffix}`,
            amount: netReceivedAmount,
            grossAmount: amount,
            notes: notes ? composeAdminFeeNote(notes, adminFee, `Diterima bersih dari ${formatRupiah(amount, false)}`) : defaultInNote
        };
        if (adminFee > 0) inLog.adminFee = adminFee;

        dailyLogs.unshift(inLog);
        dailyLogs.unshift(outLog);

        document.getElementById('dailyTitle').value = '';
        document.getElementById('dailyAmount').value = '';
        if (document.getElementById('dailyAdminFee')) document.getElementById('dailyAdminFee').value = '';
        document.getElementById('dailyNotes').value = '';
        resetOptionalFields();
        updateAdminFeePreview();

        await saveData();
        refreshAllViews();
        return;
    }

    const title = rawTitle;
    if (!title) {
        await showThemeAlert('Mohon lengkapi deskripsi transaksi.', 'Validasi Transaksi', 'warning');
        return;
    }

    if ((type === 'PEMASUKAN' || type === 'TABUNGAN_GOAL') && adminFee >= amount) {
        await showThemeAlert(
            `Biaya admin (${formatRupiah(adminFee, false)}) harus lebih kecil dari nominal transaksi (${formatRupiah(amount, false)}).`,
            'Validasi Biaya Admin',
            'warning'
        );
        return;
    }

    if (cashbackAmount > 0 && (type !== 'PENGELUARAN' || String(accountId).startsWith('GOAL_') || useGoalFundsForExpense)) {
        await showThemeAlert('Cashback hanya dapat diterapkan pada pengeluaran dari media tabungan biasa, bukan Tabungan Impian.', 'Validasi Cashback', 'warning');
        return;
    }

    if (dailyLogs.length + (cashbackAmount > 0 ? 2 : 1) > MAX_LOGS_COUNT) {
        await showThemeAlert(`Batas maksimum ${MAX_LOGS_COUNT} mutasi tercapai. Silakan ekspor dan arsipkan mutasi lama.`, 'Batas Riwayat Mutasi', 'warning');
        return;
    }
    if (cashbackEnabled && cashbackMode === 'PERCENT' && cashbackValue > 100) {
        await showThemeAlert('Persentase cashback tidak boleh melebihi 100%.', 'Validasi Cashback', 'warning');
        return;
    }

    if (cashbackEnabled && (!Number.isFinite(cashbackValue) || cashbackValue <= 0 || cashbackAmount > amount)) {
        await showThemeAlert('Isi nilai cashback lebih dari 0 dan tidak melebihi nominal transaksi.', 'Validasi Cashback', 'warning');
        return;
    }

    let effectiveAmount = amount;
    let effectiveNote = notes;
    if (adminFee > 0) {
        if (type === 'PEMASUKAN') {
            effectiveAmount = sanitizeFiniteAmount(amount - adminFee);
            effectiveNote = composeAdminFeeNote(notes, adminFee, `Masuk bersih dari ${formatRupiah(amount, false)}`);
        } else if (type === 'TABUNGAN_GOAL') {
            effectiveAmount = sanitizeFiniteAmount(amount - adminFee);
            effectiveNote = composeAdminFeeNote(notes, adminFee, `Dialokasikan bersih dari ${formatRupiah(amount, false)}`);
        } else {
            effectiveAmount = sanitizeFiniteAmount(amount + adminFee);
            effectiveNote = composeAdminFeeNote(notes, adminFee, `Pokok ${formatRupiah(amount, false)}`);
        }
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
        const allocResult = computeDeterministicGoalAllocations(storeKey, effectiveAmount);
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
        if (g) g.current = sanitizeFiniteAmount((Number(g.current) || 0) + effectiveAmount);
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
        amount: effectiveAmount,
        grossAmount: amount,
        notes: effectiveNote
    };
    if (adminFee > 0) {
        newLog.adminFee = adminFee;
    }

    if (goalAllocations.length > 0) {
        newLog.goalAllocations = goalAllocations;
        newLog.goalStoreLabel = goalStoreLabel;
    }

    dailyLogs.unshift(newLog);
    if (cashbackAmount > 0 && type === 'PENGELUARAN' && !String(resolvedAccountId).startsWith('GOAL_')) {
        newLog.cashbackAmount = cashbackAmount;
        newLog.cashbackMode = cashbackMode;
        newLog.cashbackValue = cashbackValue;
        const cashbackLog = {
            id: generateUniqueNumericId(), date: dateVal, type: 'PEMASUKAN',
            accountId: resolvedAccountId, category: 'Cashback',
            title: `Cashback: ${title}`, amount: cashbackAmount, grossAmount: cashbackAmount,
            notes: `Cashback ${cashbackMode === 'PERCENT' ? `${cashbackValue}%` : 'nominal tetap'} dari transaksi ${formatRupiah(amount, false)}.`,
            cashbackOf: newLog.id, isCashback: true
        };
        dailyLogs.unshift(cashbackLog);
    }

    document.getElementById('dailyTitle').value = '';
    document.getElementById('dailyAmount').value = '';
    if (document.getElementById('dailyAdminFee')) document.getElementById('dailyAdminFee').value = '';
    resetOptionalFields();
    if (document.getElementById('dailyNotes')) document.getElementById('dailyNotes').value = '';
    updateTransactionFormOptions();
    updateAdminFeePreview();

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
        const linkedCashback = dailyLogs.filter(item => item.cashbackOf === log.id);
        dailyLogs = dailyLogs.filter(item => item.id !== log.id && item.cashbackOf !== log.id);
        if (log.isCashback && log.cashbackOf) {
            const parent = dailyLogs.find(item => item.id === log.cashbackOf);
            if (parent) { delete parent.cashbackAmount; delete parent.cashbackMode; delete parent.cashbackValue; }
        }
    }

    await saveData();
    refreshAllViews();
}

function openEditLogModal(id) {
    const log = dailyLogs.find(item => item.id === id);
    if (!log) return;
    if (log.isCashback) {
        showThemeAlert('Mutasi cashback mengikuti transaksi pengeluaran asal. Ubah atau hapus transaksi pengeluaran untuk mengelola cashback.', 'Informasi Cashback', 'info');
        return;
    }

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

    const baseDisplayAmount = (Number(log.grossAmount) > 0) ? Number(log.grossAmount) : Number(log.amount);
    const savedFee = Number(log.adminFee) || 0;

    document.getElementById('editLogTitle').value = log.title;
    document.getElementById('editLogAmount').value = baseDisplayAmount.toLocaleString('id-ID');
    if (document.getElementById('editLogAdminFee')) {
        document.getElementById('editLogAdminFee').value = savedFee > 0 ? savedFee.toLocaleString('id-ID') : '';
    }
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
    const newAdminFee = parseMoneyInput(document.getElementById('editLogAdminFee')?.value || 0);
    const newNotes = stripAdminNote(normalizePlainText(document.getElementById('editLogNotes').value, 160));

    if (!isValidIsoDate(newDate) || !newTitle || newAmount <= 0 || !isValidAccountId(newAccId)) {
        await showThemeAlert('Pastikan tanggal, sumber dana, deskripsi, dan nominal terisi valid.', 'Validasi Perubahan', 'warning');
        return;
    }

    const isTransfer = (log.type === 'TRANSFER_OUT' || log.type === 'TRANSFER_IN');
    if (isTransfer) {
        if (newAdminFee >= newAmount) {
            await showThemeAlert(
                `Biaya admin (${formatRupiah(newAdminFee, false)}) harus lebih kecil dari nominal transfer (${formatRupiah(newAmount, false)}).`,
                'Validasi Biaya Admin',
                'warning'
            );
            return;
        }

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

        const netReceived = sanitizeFiniteAmount(newAmount - newAdminFee);
        pairedLogs.forEach(item => {
            item.date = newDate;
            item.grossAmount = newAmount;
            if (newAdminFee > 0) item.adminFee = newAdminFee;
            else delete item.adminFee;

            if (item.type === 'TRANSFER_OUT') {
                item.amount = newAmount;
            } else if (item.type === 'TRANSFER_IN') {
                item.amount = netReceived;
            }
            item.notes = newAdminFee > 0 ? composeAdminFeeNote(newNotes, newAdminFee) : newNotes;
            if (item.id === log.id) {
                item.title = newTitle;
            }
        });

        await saveData();
        closeEditLogModal();
        refreshAllViews();
        return;
    }

    if ((newType === 'PEMASUKAN' || newType === 'TABUNGAN_GOAL') && newAdminFee >= newAmount) {
        await showThemeAlert(
            `Biaya admin (${formatRupiah(newAdminFee, false)}) harus lebih kecil dari nominal transaksi (${formatRupiah(newAmount, false)}).`,
            'Validasi Biaya Admin',
            'warning'
        );
        return;
    }

    let effectiveEditedAmount = newAmount;
    let effectiveEditedNotes = newNotes;
    if (newAdminFee > 0) {
        if (newType === 'PEMASUKAN') {
            effectiveEditedAmount = sanitizeFiniteAmount(newAmount - newAdminFee);
            effectiveEditedNotes = composeAdminFeeNote(newNotes, newAdminFee, `Masuk bersih dari ${formatRupiah(newAmount, false)}`);
        } else if (newType === 'TABUNGAN_GOAL') {
            effectiveEditedAmount = sanitizeFiniteAmount(newAmount - newAdminFee);
            effectiveEditedNotes = composeAdminFeeNote(newNotes, newAdminFee, `Dialokasikan bersih dari ${formatRupiah(newAmount, false)}`);
        } else {
            effectiveEditedAmount = sanitizeFiniteAmount(newAmount + newAdminFee);
            effectiveEditedNotes = composeAdminFeeNote(newNotes, newAdminFee, `Pokok ${formatRupiah(newAmount, false)}`);
        }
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
            newGoal.current = sanitizeFiniteAmount((Number(newGoal.current) || 0) + effectiveEditedAmount);
        }
    } else if (newType === 'PENGELUARAN') {
        if (String(newAccId).startsWith('GOAL_STORE_')) {
            const storeKey = String(newAccId).replace('GOAL_STORE_', '');
            const allocResult = computeDeterministicGoalAllocations(storeKey, effectiveEditedAmount);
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
            if (!newGoal || effectiveEditedAmount > newGoal.current) {
                goals = goalsSnapshot;
                await showThemeAlert('Saldo Tabungan Impian tidak mencukupi untuk nominal perubahan ini.', 'Saldo Impian Tidak Mencukupi', 'error');
                return;
            }
            newGoal.current = sanitizeFiniteAmount(newGoal.current - effectiveEditedAmount);
            newGoalAllocations = [{
                goalId: newGoal.id,
                goalName: newGoal.name,
                storeKey: normalizeStoreKey(newGoal.storeIn),
                amount: effectiveEditedAmount
            }];
            newGoalStoreLabel = formatNormalizedStoreLabel(newGoal.storeIn);
        }
    }

    log.date = newDate;
    log.type = ALLOWED_MUTATION_TYPES.has(newType) ? newType : 'PENGELUARAN';
    log.accountId = resolvedNewAccId;
    log.category = newCategory || 'Lainnya';
    log.title = newTitle;
    log.amount = effectiveEditedAmount;
    log.grossAmount = newAmount;
    if (newAdminFee > 0) log.adminFee = newAdminFee;
    else delete log.adminFee;
    log.notes = effectiveEditedNotes;

    const linkedCashback = dailyLogs.find(item => item.cashbackOf === log.id);
    if (linkedCashback) {
        if (log.type !== 'PENGELUARAN' || String(resolvedNewAccId).startsWith('GOAL_')) {
            dailyLogs = dailyLogs.filter(item => item.id !== linkedCashback.id);
            delete log.cashbackAmount; delete log.cashbackMode; delete log.cashbackValue;
        } else {
            const mode = log.cashbackMode === 'FIXED' ? 'FIXED' : 'PERCENT';
            const value = Math.max(0, Number(log.cashbackValue) || 0);
            const revisedCashback = sanitizeFiniteAmount(mode === 'PERCENT' ? newAmount * Math.min(value, 100) / 100 : value);
            linkedCashback.date = newDate;
            linkedCashback.accountId = resolvedNewAccId;
            linkedCashback.amount = revisedCashback;
            linkedCashback.grossAmount = revisedCashback;
            linkedCashback.title = `Cashback: ${newTitle}`;
            linkedCashback.notes = `Cashback ${mode === 'PERCENT' ? `${value}%` : 'nominal tetap'} dari transaksi ${formatRupiah(newAmount, false)}.`;
            log.cashbackAmount = revisedCashback;
        }
    }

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

function getFilteredLogs() {
    const mode = document.getElementById('timeFilterMode').value;
    if (mode === 'ALL') return dailyLogs;

    return dailyLogs.filter(log => {
        if (mode === 'MONTHLY') {
            const mVal = document.getElementById('filterMonthVal').value;
            return mVal ? log.date.startsWith(mVal) : true;
        } else if (mode === 'WEEKLY') {
            const wVal = document.getElementById('filterWeekVal').value;
            if (!wVal) return true;
            const [yStr, wStr] = wVal.split('-W');
            const startOfWeek = getDateFromISOWeek(parseInt(wStr, 10), parseInt(yStr, 10));
            const endOfWeek = new Date(startOfWeek);
            endOfWeek.setDate(startOfWeek.getDate() + 6);
            const startStr = getLocalDateString(startOfWeek);
            const endStr = getLocalDateString(endOfWeek);
            return log.date >= startStr && log.date <= endStr;
        } else if (mode === 'RANGE') {
            const sDate = document.getElementById('filterStartDate').value;
            const eDate = document.getElementById('filterEndDate').value;
            if (sDate && log.date < sDate) return false;
            if (eDate && log.date > eDate) return false;
            return true;
        }
        return true;
    });
}

function refreshHistoryAccountFilter() {
    const select = document.getElementById('dailyFilterAccount');
    if (!select) return;
    const current = select.value || 'ALL';
    select.textContent = '';
    const all = document.createElement('option'); all.value = 'ALL'; all.textContent = 'Semua media tabungan'; select.appendChild(all);
    (userSettings.accounts || []).forEach(acc => { const option = document.createElement('option'); option.value = acc.id; option.textContent = acc.name; select.appendChild(option); });
    select.value = Array.from(select.options).some(o => o.value === current) ? current : 'ALL';
}

function getFilteredHistoryLogs() {
    const accountFilter = document.getElementById('dailyFilterAccount')?.value || 'ALL';
    const known = new Set(userSettings.accounts.map(a => a.id));
    const resolve = (id) => (known.has(id) || String(id).startsWith('GOAL_')) ? id : userSettings.accounts[0].id;
    return getFilteredLogs().filter(log => accountFilter === 'ALL' || resolve(log.accountId) === accountFilter);
}

function renderDailyLogs() {
    refreshHistoryAccountFilter();
    const tbody = document.getElementById('dailyLogsTableBody');
    const typeFilter = document.getElementById('dailyFilterType').value;

    let filtered = getFilteredHistoryLogs();
    if (typeFilter === 'TRANSFER') {
        filtered = filtered.filter(item => item.type === 'TRANSFER_OUT' || item.type === 'TRANSFER_IN');
    } else if (typeFilter === 'PEMASUKAN') {
        filtered = filtered.filter(item => item.type === 'PEMASUKAN' || item.type === 'TRANSFER_IN');
    } else if (typeFilter === 'PENGELUARAN') {
        filtered = filtered.filter(item => item.type === 'PENGELUARAN' || item.type === 'TRANSFER_OUT');
    } else if (typeFilter !== 'ALL') {
        filtered = filtered.filter(item => item.type === typeFilter);
    }

    tbody.textContent = '';

    if (filtered.length === 0) {
        const emptyTr = document.createElement('tr');
        const emptyTd = document.createElement('td');
        emptyTd.colSpan = 4;
        emptyTd.className = 'text-center';
        emptyTd.style.cssText = 'color: var(--text-muted); padding: 24px;';
        emptyTd.textContent = 'Belum ada catatan transaksi pada periode ini.';
        emptyTr.appendChild(emptyTd);
        tbody.appendChild(emptyTr);
        return;
    }

    filtered.sort((a, b) => (b.date.localeCompare(a.date)) || (b.id - a.id));
    const balanceSnapshots = buildTransactionBalanceSnapshots();

    filtered.forEach(item => {
        const isIncome = item.type === 'PEMASUKAN';
        const isGoal = item.type === 'TABUNGAN_GOAL';
        const isTransferOut = item.type === 'TRANSFER_OUT';
        const isTransferIn = item.type === 'TRANSFER_IN';

        let catDisplay = item.category;
        let badgeClass = 'tag-lainnya';

        if (isIncome) {
            badgeClass = 'tag-pemasukan';
        } else if (isTransferOut) {
            catDisplay = 'Transfer Keluar';
            badgeClass = 'tag-transfer-out';
        } else if (isTransferIn) {
            catDisplay = 'Transfer Masuk';
            badgeClass = 'tag-transfer-in';
        } else if (isGoal) {
            const gid = Number(String(item.category).replace('GOAL_', ''));
            const gObj = goals.find(g => g.id === gid);
            catDisplay = gObj ? `Impian: ${gObj.name}` : 'Tabungan Impian';
            badgeClass = 'tag-tabungan';
        } else {
            if (item.category.includes('Makan')) badgeClass = 'tag-makan';
            else if (item.category.includes('Transport')) badgeClass = 'tag-transport';
            else if (item.category.includes('Kost')) badgeClass = 'tag-kost';
        }

        const amountColor = (isIncome || isTransferIn)
            ? 'var(--accent-green)'
            : (isGoal ? 'var(--accent-purple)' : (isTransferOut ? 'var(--accent-amber)' : 'var(--accent-rose)'));
        const sign = (isIncome || isTransferIn) ? '+' : '-';
        const accLabel = getAccountNameById(item.accountId, item);

        const tr = document.createElement('tr');

        const tdDate = document.createElement('td');
        tdDate.style.cssText = 'font-size:0.75rem; color:var(--text-secondary); white-space:nowrap;';
        tdDate.textContent = item.date;

        const tdInfo = document.createElement('td');
        tdInfo.className = 'item-info-cell';

        const titleRow = document.createElement('div');
        titleRow.className = 'item-title-row';

        const titleSpan = document.createElement('span');
        titleSpan.className = 'item-title-text';
        titleSpan.textContent = item.title;

        const badgeCat = document.createElement('span');
        badgeCat.className = `badge-tag ${badgeClass}`;
        badgeCat.textContent = catDisplay;

        const badgeAcc = document.createElement('span');
        badgeAcc.className = 'badge-tag tag-media';
        badgeAcc.textContent = accLabel;

        titleRow.append(titleSpan, badgeCat, badgeAcc);
        if (item.isCashback) {
            badgeCat.textContent = 'Cashback';
            badgeCat.className = 'badge-tag tag-pemasukan';
        }
        if (Number(item.adminFee) > 0) {
            const badgeFee = document.createElement('span');
            badgeFee.className = 'badge-tag tag-admin-fee';
            badgeFee.textContent = `Admin ${formatRupiah(item.adminFee, false)}`;
            titleRow.appendChild(badgeFee);
        }
        tdInfo.appendChild(titleRow);

        const metaParts = [];
        if (item.type === 'PENGELUARAN' && Array.isArray(item.goalAllocations) && item.goalAllocations.length > 0) {
            const allocSummary = item.goalAllocations
                .map(a => `${a.goalName} (${formatRupiah(a.amount, false)})`)
                .join(', ');
            metaParts.push(`Dialokasikan dari: ${allocSummary}`);
        }
        if (item.notes) {
            metaParts.push(item.notes);
        }

        if (metaParts.length > 0) {
            const metaDiv = document.createElement('div');
            metaDiv.className = 'item-meta';
            metaDiv.textContent = metaParts.join(' • ');
            tdInfo.appendChild(metaDiv);
        }

        const snapshot = balanceSnapshots.get(String(item.id));
        if (snapshot) {
            const balanceDiv = document.createElement('div');
            balanceDiv.className = 'transaction-balance-snapshot';
            if (snapshot.isGoalSource && item.type === 'PENGELUARAN') {
                balanceDiv.textContent = 'Sumber dana: Tabungan Impian';
            } else {
                const beforeSpan = document.createElement('span');
                beforeSpan.textContent = `Saldo sebelum: ${formatRupiah(snapshot.before, false)}`;
                const afterSpan = document.createElement('span');
                afterSpan.textContent = `Saldo sesudah: ${formatRupiah(snapshot.after, false)}`;
                balanceDiv.append(beforeSpan, afterSpan);
            }
            tdInfo.appendChild(balanceDiv);
        }

        const tdAmt = document.createElement('td');
        tdAmt.className = 'text-right font-bold';
        tdAmt.style.cssText = `color:${amountColor}; white-space:nowrap;`;
        tdAmt.textContent = `${sign}${formatRupiah(item.amount, false)}`;

        const tdAct = document.createElement('td');
        tdAct.className = 'text-center no-print';
        tdAct.style.whiteSpace = 'nowrap';

        const actWrap = document.createElement('div');
        actWrap.style.cssText = 'display:inline-flex; gap:4px;';

        const editBtn = document.createElement('button');
        editBtn.type = 'button';
        editBtn.className = 'btn-blue';
        editBtn.style.cssText = 'padding:3px 7px; min-height:26px; font-size:0.7rem;';
        editBtn.textContent = 'Edit';
        if (item.isCashback) { editBtn.disabled = true; editBtn.title = 'Edit transaksi pengeluaran asal'; editBtn.style.opacity = '0.45'; }
        else editBtn.addEventListener('click', () => openEditLogModal(item.id));

        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'btn-rose';
        delBtn.style.cssText = 'padding:3px 7px; min-height:26px; font-size:0.7rem;';
        delBtn.textContent = 'Hapus';
        delBtn.addEventListener('click', () => deleteDailyLog(item.id));

        actWrap.append(editBtn, delBtn);
        tdAct.appendChild(actWrap);

        tr.append(tdDate, tdInfo, tdAmt, tdAct);
        tbody.appendChild(tr);
    });
}

// =========================================================================
// 10. GOALS MANAGEMENT
// =========================================================================
function populateGoalModalSelectors(selectedStore = '', selectedSource = '') {
    ensureDefaultAccount();
    const storeSelect = document.getElementById('modalGoalStoreIn');
    const sourceSelect = document.getElementById('modalGoalSourceFrom');
    const customGroup = document.getElementById('customGoalStoreGroup');

    storeSelect.textContent = '';
    userSettings.accounts.forEach(acc => {
        const opt = document.createElement('option');
        opt.value = acc.name;
        opt.textContent = `${acc.name} (${acc.type})`;
        storeSelect.appendChild(opt);
    });
    const customOpt = document.createElement('option');
    customOpt.value = '__CUSTOM__';
    customOpt.textContent = '+ Media Penyimpanan Khusus (Ketik Manual)';
    storeSelect.appendChild(customOpt);

    sourceSelect.textContent = '';
    userSettings.accounts.forEach(acc => {
        const opt = document.createElement('option');
        opt.value = acc.id;
        opt.textContent = acc.name;
        sourceSelect.appendChild(opt);
    });

    if (selectedStore) {
        const exists = Array.from(storeSelect.options).some(o => o.value === selectedStore);
        if (exists) {
            storeSelect.value = selectedStore;
            customGroup.style.display = 'none';
        } else {
            storeSelect.value = '__CUSTOM__';
            customGroup.style.display = 'block';
            document.getElementById('modalGoalCustomStore').value = selectedStore;
        }
    } else {
        customGroup.style.display = 'none';
    }

    if (selectedSource && Array.from(sourceSelect.options).some(o => o.value === selectedSource)) {
        sourceSelect.value = selectedSource;
    }
}

function handleGoalStoreSelectChange() {
    const val = document.getElementById('modalGoalStoreIn').value;
    document.getElementById('customGoalStoreGroup').style.display = (val === '__CUSTOM__') ? 'block' : 'none';
}

function renderGoals() {
    const container = document.getElementById('goalsCardsList');
    container.textContent = '';

    if (goals.length === 0) {
        const emptyCard = document.createElement('div');
        emptyCard.className = 'goal-card';
        emptyCard.style.cssText = 'grid-column: 1 / -1; text-align:center; padding: 28px;';

        const msg = document.createElement('p');
        msg.style.cssText = 'color: var(--text-muted); font-size:0.86rem; margin-bottom: 12px;';
        msg.textContent = 'Belum ada target Tabungan Impian yang dibuat.';

        const addBtn = document.createElement('button');
        addBtn.type = 'button';
        addBtn.className = 'btn-blue';
        addBtn.style.margin = '0 auto';
        addBtn.textContent = '+ Buat Tabungan Impian Pertama';
        addBtn.addEventListener('click', () => openGoalModal());

        emptyCard.append(msg, addBtn);
        container.appendChild(emptyCard);
        return;
    }

    goals.forEach(goal => {
        const target = Number(goal.target) || 0;
        const current = Number(goal.current) || 0;
        const monthly = Number(goal.monthly) || 0;
        const pct = target > 0 ? Math.min(100, Math.round((current / target) * 100)) : 0;

        let estText = 'Belum ada rencana setoran';
        if (current >= target && target > 0) estText = 'Target Tercapai!';
        else if (monthly > 0) estText = `Estimasi ±${Math.ceil((target - current) / monthly)} bulan lagi`;

        const storeLabel = formatNormalizedStoreLabel(goal.storeIn);
        const sourceLabel = goal.sourceFromName || getAccountNameById(goal.sourceFromId);

        const card = document.createElement('div');
        card.className = 'goal-card';

        const topWrap = document.createElement('div');

        const header = document.createElement('div');
        header.className = 'goal-header';

        const titleDiv = document.createElement('div');
        titleDiv.className = 'goal-title';
        titleDiv.textContent = goal.name;

        const catSpan = document.createElement('span');
        catSpan.className = 'goal-category';
        catSpan.textContent = goal.category;

        header.append(titleDiv, catSpan);

        const tagsDiv = document.createElement('div');
        tagsDiv.className = 'goal-meta-tags';

        const storePill = document.createElement('span');
        storePill.className = 'goal-meta-pill';
        storePill.textContent = `Disimpan di: ${storeLabel}`;

        const sourcePill = document.createElement('span');
        sourcePill.className = 'goal-meta-pill';
        sourcePill.textContent = `Sumber: ${sourceLabel}`;

        tagsDiv.append(storePill, sourcePill);

        const amtDiv = document.createElement('div');
        amtDiv.className = 'goal-amounts';

        const curSpan = document.createElement('span');
        curSpan.style.color = 'var(--accent-green)';
        curSpan.textContent = formatRupiah(current, false);

        const tarSpan = document.createElement('span');
        tarSpan.style.color = 'var(--text-secondary)';
        tarSpan.textContent = `/ ${formatRupiah(target, false)}`;

        amtDiv.append(curSpan, tarSpan);

        const progBg = document.createElement('div');
        progBg.className = 'progress-bar-bg';

        const progFill = document.createElement('div');
        progFill.className = 'progress-bar-fill';
        progFill.style.width = `${pct}%`;
        progBg.appendChild(progFill);

        const subRow = document.createElement('div');
        subRow.style.cssText = 'display:flex; justify-content:space-between; font-size:0.7rem; color:var(--text-muted); margin-top:6px;';

        const pctSpan = document.createElement('span');
        pctSpan.textContent = `${pct}% Terkumpul`;

        const estSpan = document.createElement('span');
        estSpan.textContent = estText;

        subRow.append(pctSpan, estSpan);
        topWrap.append(header, tagsDiv, amtDiv, progBg, subRow);

        const actDiv = document.createElement('div');
        actDiv.className = 'goal-actions';

        const btnSetor = document.createElement('button');
        btnSetor.type = 'button';
        btnSetor.className = 'btn-amber';
        btnSetor.textContent = '+ Setor';
        btnSetor.addEventListener('click', () => quickDepositGoal(goal.id));

        const btnEdit = document.createElement('button');
        btnEdit.type = 'button';
        btnEdit.className = 'btn-blue';
        btnEdit.textContent = 'Edit';
        btnEdit.addEventListener('click', () => openGoalModal(goal.id));

        const btnDel = document.createElement('button');
        btnDel.type = 'button';
        btnDel.className = 'btn-rose btn-goal-trash';
        btnDel.title = 'Hapus Target Impian';
        btnDel.setAttribute('aria-label', `Hapus target ${goal.name}`);
        btnDel.innerHTML = SVG_TRASH_ICON;
        btnDel.addEventListener('click', () => deleteGoal(goal.id));

        actDiv.append(btnSetor, btnEdit, btnDel);
        card.append(topWrap, actDiv);
        container.appendChild(card);
    });
}

function openGoalModal(id = null) {
    const modal = document.getElementById('goalModal');
    document.getElementById('modalGoalCustomStore').value = '';

    if (id) {
        const g = goals.find(x => x.id === id);
        if (!g) return;
        document.getElementById('modalGoalTitle').textContent = 'Edit Tabungan Impian';
        document.getElementById('modalGoalId').value = g.id;
        document.getElementById('modalGoalName').value = g.name;
        document.getElementById('modalGoalTarget').value = g.target.toLocaleString('id-ID');
        document.getElementById('modalGoalCurrent').value = g.current.toLocaleString('id-ID');
        document.getElementById('modalGoalMonthly').value = g.monthly.toLocaleString('id-ID');
        document.getElementById('modalGoalCategory').value = g.category;
        populateGoalModalSelectors(g.storeIn, g.sourceFromId);
    } else {
        document.getElementById('modalGoalTitle').textContent = 'Tambah Tabungan Impian';
        document.getElementById('modalGoalId').value = '';
        document.getElementById('modalGoalName').value = '';
        document.getElementById('modalGoalTarget').value = '';
        document.getElementById('modalGoalCurrent').value = '0';
        document.getElementById('modalGoalMonthly').value = '';
        document.getElementById('modalGoalCategory').value = 'Gadget & Elektronik';
        populateGoalModalSelectors();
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
    const category = normalizePlainText(document.getElementById('modalGoalCategory').value, 40) || 'Target Lainnya';

    let storeIn = document.getElementById('modalGoalStoreIn').value;
    if (storeIn === '__CUSTOM__') {
        storeIn = formatNormalizedStoreLabel(document.getElementById('modalGoalCustomStore').value);
    } else {
        storeIn = formatNormalizedStoreLabel(storeIn);
    }

    const sourceFromId = document.getElementById('modalGoalSourceFrom').value || 'acc_main';
    const sourceFromName = getAccountNameById(sourceFromId);

    if (!name || target <= 0) {
        await showThemeAlert('Nama target dan nominal target wajib diisi dengan valid.', 'Validasi Tabungan Impian', 'warning');
        return;
    }

    if (idVal) {
        const g = goals.find(x => x.id === Number(idVal));
        if (g) {
            Object.assign(g, { name, target, current, monthly, category, storeIn, sourceFromId, sourceFromName });
        }
    } else {
        if (goals.length >= MAX_GOALS_COUNT) {
            await showThemeAlert(`Batas maksimum ${MAX_GOALS_COUNT} target impian tercapai.`, 'Batas Tabungan Impian', 'warning');
            return;
        }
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

    closeGoalModal();
    await saveData();
    refreshAllViews();
}

function quickDepositGoal(id) {
    const g = goals.find(x => x.id === id);
    if (!g) return;

    const modal = document.getElementById('depositGoalModal');
    const idInput = document.getElementById('depositGoalId');
    const titleEl = document.getElementById('depositGoalTitleText');
    const routeEl = document.getElementById('depositGoalRouteText');
    const amtInput = document.getElementById('depositGoalAmount');

    if (!modal || !idInput || !amtInput) return;

    const sourceAccId = g.sourceFromId || 'acc_main';
    const sourceLabel = getAccountNameById(sourceAccId);
    const storeLabel = formatNormalizedStoreLabel(g.storeIn);
    const defaultMonthly = sanitizeFiniteAmount(g.monthly);

    idInput.value = String(g.id);
    if (titleEl) titleEl.textContent = `${g.name} (${formatRupiah(g.current, false)} / ${formatRupiah(g.target, false)})`;
    if (routeEl) routeEl.textContent = `Sumber Dana: ${sourceLabel} → Disimpan di: ${storeLabel}`;

    amtInput.value = defaultMonthly > 0 ? Math.round(defaultMonthly).toLocaleString('id-ID') : '';
    modal.classList.add('active');
    setTimeout(() => {
        amtInput.focus();
        if (amtInput.select) amtInput.select();
    }, 30);
}

function closeDepositGoalModal() {
    const modal = document.getElementById('depositGoalModal');
    if (modal) modal.classList.remove('active');
}

async function handleDepositGoalSubmit(e) {
    e.preventDefault();
    const id = Number(document.getElementById('depositGoalId').value);
    const g = goals.find(x => x.id === id);
    if (!g) return;

    const cleanAmt = parseMoneyInput(document.getElementById('depositGoalAmount').value);
    if (cleanAmt <= 0) {
        await showThemeAlert('Nominal setoran wajib lebih dari Rp0.', 'Validasi Setoran', 'warning');
        return;
    }

    if (dailyLogs.length >= MAX_LOGS_COUNT) {
        await showThemeAlert(`Batas maksimum ${MAX_LOGS_COUNT} mutasi tercapai.`, 'Batas Riwayat Mutasi', 'warning');
        return;
    }

    const sourceAccId = g.sourceFromId || 'acc_main';
    const balances = calculateAccountBalances();
    const availableSource = Number(balances[sourceAccId]) || 0;
    const sourceLabel = getAccountNameById(sourceAccId);

    if (cleanAmt > availableSource) {
        await showThemeAlert(
            `Saldo ${sourceLabel} (${formatRupiah(availableSource, false)}) tidak mencukupi untuk setoran sebesar ${formatRupiah(cleanAmt, false)}.`,
            'Saldo Sumber Tidak Mencukupi',
            'error'
        );
        return;
    }

    const storeLabel = formatNormalizedStoreLabel(g.storeIn);
    g.current = sanitizeFiniteAmount((Number(g.current) || 0) + cleanAmt);

    dailyLogs.unshift({
        id: generateUniqueNumericId(),
        date: getLocalDateString(),
        type: 'TABUNGAN_GOAL',
        accountId: sourceAccId,
        category: `GOAL_${g.id}`,
        title: `Setoran Impian: ${g.name}`,
        amount: cleanAmt,
        notes: `Dari ${sourceLabel} → Disimpan di ${storeLabel}`
    });

    closeDepositGoalModal();
    await saveData();
    refreshAllViews();
}

async function deleteGoal(id) {
    const g = goals.find(x => x.id === id);
    if (!g) return;
    const agreed = await showVerificationConfirmModal({
        title: 'Hapus Target Tabungan Impian',
        message: `Hapus target impian "${g.name}"? Riwayat mutasi lama tetap tersimpan di jurnal.`,
        confirmLabel: 'Ya, Hapus Target'
    });
    if (!agreed) return;

    goals = goals.filter(x => x.id !== id);
    await saveData();
    refreshAllViews();
}

// =========================================================================
// 11. CALCULATIONS, ANALYTICS CHARTS & SPENDING ALERTS
// =========================================================================
function updateAllCalculations() {
    renderDailyLogs();
    const filteredLogs = getFilteredLogs();
    let totalIncome = 0;
    let totalExpense = 0;
    let totalGoalAlloc = 0;

    filteredLogs.forEach(log => {
        const amt = Number(log.amount) || 0;
        if (log.type === 'PEMASUKAN') totalIncome += amt;
        else if (log.type === 'PENGELUARAN') totalExpense += amt;
        else if (log.type === 'TABUNGAN_GOAL') totalGoalAlloc += amt;
    });

    const balances = calculateAccountBalances();
    const isMulti = userSettings.savingsMode === 'MULTI';
    const visibleAccounts = isMulti ? userSettings.accounts : [userSettings.accounts[0]];
    const totalFreeBalance = visibleAccounts.reduce((sum, acc) => sum + (balances[acc.id] || 0), 0);
    const totalGoalsSaved = goals.reduce((sum, g) => sum + (Number(g.current) || 0), 0);

    document.getElementById('dispIncome').textContent = formatRupiah(totalIncome, false);
    document.getElementById('dispExpense').textContent = formatRupiah(totalExpense, false);
    document.getElementById('dispNet').textContent = formatRupiah(totalFreeBalance, false);
    document.getElementById('dispTotalGoalAccumulation').textContent = formatRupiah(totalGoalsSaved, false);

    const stripPanel = document.getElementById('multiAccountStrip');
    const cardsRow = document.getElementById('accountsCardsRow');
    if (isMulti && visibleAccounts.length > 0) {
        stripPanel.style.display = 'block';
        cardsRow.textContent = '';
        visibleAccounts.forEach(acc => {
            const cardDiv = document.createElement('div');
            cardDiv.className = 'acc-mini-card';

            const typeDiv = document.createElement('div');
            typeDiv.className = 'acc-mini-type';
            typeDiv.textContent = acc.type;

            const nameDiv = document.createElement('div');
            nameDiv.className = 'acc-mini-name';
            nameDiv.textContent = acc.name;

            const balDiv = document.createElement('div');
            balDiv.className = 'acc-mini-bal';
            balDiv.textContent = formatRupiah(balances[acc.id] || 0, false);

            cardDiv.append(typeDiv, nameDiv, balDiv);
            cardsRow.appendChild(cardDiv);
        });
    } else {
        stripPanel.style.display = 'none';
    }

    const mode = document.getElementById('timeFilterMode').value;
    let periodLabel = 'Semua Riwayat';
    if (mode === 'MONTHLY') periodLabel = `Bulan ${document.getElementById('filterMonthVal').value}`;
    else if (mode === 'WEEKLY') periodLabel = `Minggu ${document.getElementById('filterWeekVal').value}`;
    else if (mode === 'RANGE') periodLabel = `${document.getElementById('filterStartDate').value} s/d ${document.getElementById('filterEndDate').value}`;

    document.getElementById('recapPeriodTitle').textContent = periodLabel;
    document.getElementById('pdfPrintFilter').textContent = periodLabel;
    document.getElementById('pdfPrintDate').textContent = getLocalDateString();
    document.getElementById('pdfPrintPeriodIncome').textContent = formatRupiah(totalIncome);
    document.getElementById('pdfPrintPeriodExpense').textContent = formatRupiah(totalExpense);
    document.getElementById('pdfPrintPeriodGoal').textContent = formatRupiah(totalGoalAlloc);

    renderRecapTable(filteredLogs, totalExpense);
    renderTimelineProjection(totalFreeBalance);
    checkSpendingAlerts();
    renderDesktopAnalyticsCharts(filteredLogs);
}

function checkSpendingAlerts() {
    const banner = document.getElementById('spendingAlertBanner');
    if (!banner) return;

    const todayStr = getLocalDateString();
    const monthStr = todayStr.substring(0, 7);

    let todaySpend = 0;
    let monthSpend = 0;
    dailyLogs.forEach(l => {
        if (l.type === 'PENGELUARAN') {
            if (l.date === todayStr) todaySpend += (Number(l.amount) || 0);
            if (l.date.startsWith(monthStr)) monthSpend += (Number(l.amount) || 0);
        }
    });

    const warnings = [];
    const dLimit = Number(userSettings.dailyLimit) || 0;
    const mLimit = Number(userSettings.monthlyLimit) || 0;

    if (dLimit > 0 && todaySpend >= dLimit * 0.85) {
        const pct = Math.round((todaySpend / dLimit) * 100);
        warnings.push(`Pengeluaran Hari Ini (${formatRupiah(todaySpend, false)}) telah mencapai ${pct}% dari batas harian (${formatRupiah(dLimit, false)}).`);
    }
    if (mLimit > 0 && monthSpend >= mLimit * 0.85) {
        const pct = Math.round((monthSpend / mLimit) * 100);
        warnings.push(`Pengeluaran Bulan Ini (${formatRupiah(monthSpend, false)}) telah mencapai ${pct}% dari batas bulanan (${formatRupiah(mLimit, false)}).`);
    }

    if (warnings.length > 0) {
        banner.style.display = 'flex';
        banner.textContent = '';

        const textWrap = document.createElement('div');
        const strongTag = document.createElement('strong');
        strongTag.textContent = 'Peringatan Batas Pengeluaran: ';
        textWrap.appendChild(strongTag);
        textWrap.appendChild(document.createTextNode(warnings.join(' | ')));

        const cfgBtn = document.createElement('button');
        cfgBtn.type = 'button';
        cfgBtn.className = 'btn-rose';
        cfgBtn.style.cssText = 'padding:4px 8px; min-height:26px; font-size:0.7rem; flex-shrink:0;';
        cfgBtn.textContent = 'Atur Batas';
        cfgBtn.addEventListener('click', () => openProfileModal('LIMITS'));

        banner.append(textWrap, cfgBtn);
    } else {
        banner.style.display = 'none';
    }
}

function renderDesktopAnalyticsCharts(filteredLogs) {
    const green = 'var(--accent-green)', rose = 'var(--accent-rose)', blue = 'var(--accent-blue)';
    const sumOf = (type, prefix) => dailyLogs
        .filter(l => l.type === type && l.date.startsWith(prefix))
        .reduce((s, l) => s + (Number(l.amount) || 0), 0);
    const now = new Date();

    const months = [];
    for (let i = 5; i >= 0; i--) {
        const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
        const key = getLocalDateString(d).slice(0, 7);
        const label = d.toLocaleDateString('id-ID', { month: 'short' });
        const income = sumOf('PEMASUKAN', key), expense = sumOf('PENGELUARAN', key);
        months.push({ label, bars: [
            { value: income, color: green, tip: `Pemasukan ${label}: ${formatRupiah(income, false)}` },
            { value: expense, color: rose, tip: `Pengeluaran ${label}: ${formatRupiah(expense, false)}` }
        ] });
    }
    monaColumnChart(document.getElementById('chartCashflow'), months);

    const limit = Number(userSettings.dailyLimit) || 0;
    const days = [];
    for (let i = 6; i >= 0; i--) {
        const iso = getLocalDateString(new Date(now.getFullYear(), now.getMonth(), now.getDate() - i));
        const value = sumOf('PENGELUARAN', iso);
        const label = `${iso.slice(8)}/${iso.slice(5, 7)}`;
        days.push({ label, bars: [{ value, color: limit > 0 && value > limit ? rose : blue,
            tip: `${label}: ${formatRupiah(value, false)}` }] });
    }
    monaColumnChart(document.getElementById('chartTrend'), days, limit);

    const totals = new Map();
    filteredLogs.filter(l => l.type === 'PENGELUARAN').forEach(l => {
        totals.set(l.category, (totals.get(l.category) || 0) + (Number(l.amount) || 0));
    });
    const totalSpent = Array.from(totals.values()).reduce((a, b) => a + b, 0);
    monaRowChart(document.getElementById('chartCategory'),
        Array.from(totals).sort((a, b) => b[1] - a[1]).map(([label, value]) => ({
            label, value, color: blue,
            tip: `${label}: ${formatRupiah(value, false)} (${(value / totalSpent * 100).toFixed(1)}%)`
        })), 'Belum ada pengeluaran pada periode ini.');

    const balances = calculateAccountBalances();
    const accounts = userSettings.savingsMode === 'MULTI' ? userSettings.accounts : [userSettings.accounts[0]];
    monaRowChart(document.getElementById('chartAccounts'), accounts.map(a => ({
        label: a.name, value: balances[a.id] || 0, color: 'var(--accent-purple)',
        tip: `${a.name} (${a.type}): ${formatRupiah(balances[a.id] || 0, false)}`
    })), 'Belum ada media tabungan.');

    monaRowChart(document.getElementById('chartGoals'), goals.map(g => ({
        label: g.name, value: Number(g.current) || 0, color: 'var(--accent-amber)',
        tip: `${g.name}: ${formatRupiah(g.current, false)} dari ${formatRupiah(g.target, false)}`
    })), 'Belum ada Tabungan Impian.');
}

function renderRecapTable(filteredLogs, totalExpense) {
    const tbody = document.getElementById('recapTableBody');
    const grouped = {};

    filteredLogs.filter(l => l.type === 'PENGELUARAN').forEach(l => {
        grouped[l.category] = (grouped[l.category] || 0) + (Number(l.amount) || 0);
    });

    const rows = Object.entries(grouped).sort((a, b) => b[1] - a[1]);
    tbody.textContent = '';

    if (rows.length === 0) {
        const tr = document.createElement('tr');
        const td = document.createElement('td');
        td.colSpan = 5;
        td.className = 'text-center';
        td.style.cssText = 'color:var(--text-muted); padding:20px;';
        td.textContent = 'Belum ada realisasi pengeluaran pada periode ini.';
        tr.appendChild(td);
        tbody.appendChild(tr);
        return;
    }

    rows.forEach(([cat, val]) => {
        const share = totalExpense > 0 ? ((val / totalExpense) * 100).toFixed(1) : '0.0';
        const dailyAvg = val / 30;
        const statusText = Number(share) > 40 ? 'Dominan' : 'Terkendali';
        const statusColor = Number(share) > 40 ? 'var(--accent-amber)' : 'var(--accent-green)';

        const tr = document.createElement('tr');

        const tdCat = document.createElement('td');
        tdCat.className = 'font-bold';
        tdCat.textContent = cat;

        const tdVal = document.createElement('td');
        tdVal.className = 'text-right font-bold';
        tdVal.textContent = formatRupiah(val, false);

        const tdAvg = document.createElement('td');
        tdAvg.className = 'text-right';
        tdAvg.textContent = formatRupiah(dailyAvg, false);

        const tdShare = document.createElement('td');
        tdShare.className = 'text-right';
        tdShare.textContent = `${share}%`;

        const tdStatus = document.createElement('td');
        tdStatus.className = 'text-center font-bold';
        tdStatus.style.color = statusColor;
        tdStatus.textContent = statusText;

        tr.append(tdCat, tdVal, tdAvg, tdShare, tdStatus);
        tbody.appendChild(tr);
    });
}

function renderTimelineProjection(currentFreeBalance) {
    const tbody = document.getElementById('timelineTableBody');
    const todayStr = getLocalDateString().substring(0, 7);

    let estMonthlyIn = 0;
    let estMonthlyOut = 0;
    dailyLogs.forEach(l => {
        if (l.date.startsWith(todayStr)) {
            if (l.type === 'PEMASUKAN') estMonthlyIn += (Number(l.amount) || 0);
            else if (l.type === 'PENGELUARAN') estMonthlyOut += (Number(l.amount) || 0);
        }
    });

    const monthlyGoalPlan = goals.reduce((s, g) => s + (Number(g.monthly) || 0), 0);
    const totalTargetNeeded = goals.reduce((s, g) => s + Math.max(0, (Number(g.target) || 0) - (Number(g.current) || 0)), 0);

    tbody.textContent = '';
    let runningBalance = currentFreeBalance;
    let runningGoalSaved = 0;

    for (let m = 1; m <= 12; m++) {
        runningBalance += (estMonthlyIn - estMonthlyOut);
        runningGoalSaved += monthlyGoalPlan;
        const statusGoal = totalTargetNeeded === 0
            ? 'Semua Target Terpenuhi'
            : (runningGoalSaved >= totalTargetNeeded ? 'Proyeksi Target Tercapai' : `Akumulasi Impian +${formatRupiah(runningGoalSaved, false)}`);

        const tr = document.createElement('tr');

        const tdMonth = document.createElement('td');
        tdMonth.className = 'text-center font-bold';
        tdMonth.textContent = `Bulan +${m}`;

        const tdIn = document.createElement('td');
        tdIn.className = 'text-right';
        tdIn.style.color = 'var(--accent-green)';
        tdIn.textContent = formatRupiah(estMonthlyIn, false);

        const tdOut = document.createElement('td');
        tdOut.className = 'text-right';
        tdOut.style.color = 'var(--accent-rose)';
        tdOut.textContent = formatRupiah(estMonthlyOut, false);

        const tdBal = document.createElement('td');
        tdBal.className = 'text-right font-bold';
        tdBal.textContent = formatRupiah(runningBalance, false);

        const tdStatus = document.createElement('td');
        tdStatus.style.fontSize = '0.76rem';
        tdStatus.textContent = statusGoal;

        tr.append(tdMonth, tdIn, tdOut, tdBal, tdStatus);
        tbody.appendChild(tr);
    }
}

// =========================================================================
// 12. EXPORT PDF & COLORED EXCEL (.XLSX)
// =========================================================================
function exportToPDF() {
    ensureDefaultAccount();
    const balances = calculateAccountBalances();
    const isMulti = userSettings.savingsMode === 'MULTI';
    const visibleAccounts = isMulti ? userSettings.accounts : [userSettings.accounts[0]];

    const balanceBody = document.getElementById('pdfPrintBalanceBody');
    const totalBalanceEl = document.getElementById('pdfPrintTotalBalance');
    balanceBody.textContent = '';

    let grandTotal = 0;
    visibleAccounts.forEach((acc, idx) => {
        const bal = balances[acc.id] || 0;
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
        balanceBody.appendChild(tr);
    });

    totalBalanceEl.textContent = formatRupiah(grandTotal);
    closeProfileModal();
    setTimeout(() => {
        window.print();
    }, 150);
}

async function exportToExcel() {
    if (typeof XLSX === 'undefined') {
        await showThemeAlert('Library Excel belum termuat. Periksa koneksi internet Anda.', 'Ekspor Excel', 'warning');
        return;
    }

    ensureDefaultAccount();
    const balances = calculateAccountBalances();
    const isMulti = userSettings.savingsMode === 'MULTI';
    const visibleAccounts = isMulti ? userSettings.accounts : [userSettings.accounts[0]];
    const filteredLogs = [...getFilteredHistoryLogs()].sort((a, b) =>
        a.date.localeCompare(b.date) || Number(a.id) - Number(b.id)
    );
    const balanceSnapshots = buildTransactionBalanceSnapshots();
    const wb = XLSX.utils.book_new();

    const styles = {
        title: {
            font: { bold: true, color: { rgb: 'FFFFFF' }, sz: 16 },
            fill: { fgColor: { rgb: '17365D' } },
            alignment: { horizontal: 'left', vertical: 'center' }
        },
        subtitle: {
            font: { italic: true, color: { rgb: '44546A' }, sz: 10 },
            fill: { fgColor: { rgb: 'D9EAF7' } },
            alignment: { vertical: 'center' }
        },
        header: {
            font: { bold: true, color: { rgb: 'FFFFFF' }, sz: 10 },
            fill: { fgColor: { rgb: '1F4E78' } },
            alignment: { horizontal: 'center', vertical: 'center', wrapText: true },
            border: {
                top: { style: 'thin', color: { rgb: 'FFFFFF' } },
                bottom: { style: 'thin', color: { rgb: 'FFFFFF' } }
            }
        },
    };
    const moneyFormat = '"Rp" #,##0;[Red]-"Rp" #,##0';
    const addTableSheet = (name, title, subtitle, headers, rows, widths, moneyColumns = []) => {
        const aoa = [
            [{ v: title, s: styles.title }],
            [{ v: subtitle, s: styles.subtitle }],
            headers.map(v => ({ v, s: styles.header })),
            ...rows
        ];
        const ws = XLSX.utils.aoa_to_sheet(aoa);
        ws['!merges'] = [
            { s: { r: 0, c: 0 }, e: { r: 0, c: headers.length - 1 } },
            { s: { r: 1, c: 0 }, e: { r: 1, c: headers.length - 1 } }
        ];
        ws['!cols'] = widths.map(wch => ({ wch }));
        ws['!rows'] = [{ hpt: 28 }, { hpt: 20 }, { hpt: 30 }];
        if (rows.length) {
            ws['!autofilter'] = { ref: XLSX.utils.encode_range({
                s: { r: 2, c: 0 },
                e: { r: rows.length + 2, c: headers.length - 1 }
            }) };
        }
        for (let r = 3; r < rows.length + 3; r++) {
            for (let c = 0; c < headers.length; c++) {
                const cell = ws[XLSX.utils.encode_cell({ r, c })];
                if (!cell) continue;
                const stripe = (r % 2 === 0)
                    ? { fill: { fgColor: { rgb: 'F2F6FA' } } }
                    : { fill: { fgColor: { rgb: 'FFFFFF' } } };
                cell.s = { ...stripe, alignment: { vertical: 'center' } };
                if (moneyColumns.includes(c) && typeof cell.v === 'number') {
                    cell.z = moneyFormat;
                    cell.s.alignment = { horizontal: 'right', vertical: 'center' };
                }
            }
        }
        XLSX.utils.book_append_sheet(wb, ws, name);
        return ws;
    };

    const balanceRows = visibleAccounts.map((acc, i) => [
        i + 1,
        sanitizeExcelCellText(acc.name),
        sanitizeExcelCellText(acc.type),
        Number(balances[acc.id] || 0)
    ]);
    addTableSheet(
        'Sisa Saldo Media',
        'MoNa Financial — Ringkasan Saldo',
        `Dibuat ${getLocalDateString()} | Menampilkan saldo terkini media tabungan`,
        ['No', 'Nama Media Tabungan', 'Jenis Media', 'Sisa Saldo (Rp)'],
        balanceRows,
        [8, 30, 24, 22],
        [3]
    );

    const typeLabels = {
        PEMASUKAN: 'Pemasukan',
        PENGELUARAN: 'Pengeluaran',
        TABUNGAN_GOAL: 'Setoran Impian',
        TRANSFER_OUT: 'Pemindahan Dana Keluar',
        TRANSFER_IN: 'Pemindahan Dana Masuk'
    };
    const mutRows = filteredLogs.map(log => {
        const snapshot = balanceSnapshots.get(String(log.id)) || { before: 0, after: 0 };
        return [
            sanitizeExcelCellText(log.date),
            typeLabels[log.type] || sanitizeExcelCellText(log.type),
            sanitizeExcelCellText(getAccountNameById(log.accountId, log)),
            sanitizeExcelCellText(log.category),
            sanitizeExcelCellText(log.title),
            Number(log.amount) || 0,
            Number(log.adminFee) || 0,
            snapshot.isGoalSource && log.type === 'PENGELUARAN' ? '' : (Number(snapshot.before) || 0),
            snapshot.isGoalSource && log.type === 'PENGELUARAN' ? '' : (Number(snapshot.after) || 0),
            sanitizeExcelCellText(log.notes || '')
        ];
    });
    addTableSheet(
        'Jurnal Mutasi',
        'MoNa Financial — Jurnal Mutasi',
        `Periode aktif | ${filteredLogs.length} catatan | Gunakan filter pada baris judul untuk mengelompokkan mutasi`,
        ['Tanggal', 'Jenis Mutasi', 'Media Tabungan', 'Kategori', 'Deskripsi', 'Nominal (Rp)', 'Biaya Admin (Rp)', 'Saldo Sebelum (Rp)', 'Saldo Sesudah (Rp)', 'Keterangan'],
        mutRows,
        [14, 26, 24, 22, 34, 19, 18, 21, 21, 38],
        [5, 6, 7, 8]
    );

    XLSX.writeFile(wb, `MoNa_Financial_Report_${getLocalDateString()}.xlsx`);
}

// =========================================================================
// 13. EVENT LISTENER BINDINGS
// =========================================================================
document.addEventListener('DOMContentLoaded', () => {
    setupMoneyInputFormatting();

    document.querySelectorAll('.btn-toggle-eye').forEach(btn => {
        btn.innerHTML = SVG_EYE_OPEN;
        btn.addEventListener('click', () => {
            const targetId = btn.getAttribute('data-eye-target');
            if (targetId) togglePasswordVisibility(targetId, btn);
        });
    });

    document.getElementById('headerAvatarBox').addEventListener('click', () => openProfileModal('PROFILE'));
    document.getElementById('userAuthStatus').addEventListener('click', () => openProfileModal('PROFILE'));
    document.getElementById('btnBannerOpenLogin').addEventListener('click', () => openAuthModal('LOGIN'));
    document.getElementById('btnCloseGuestNotice').addEventListener('click', dismissGuestNotice);

    window.addEventListener('hashchange', showPageFromHash);
    showPageFromHash();

    document.getElementById('timeFilterMode').addEventListener('change', toggleFilterModeControls);
    ['filterMonthVal', 'filterWeekVal', 'filterStartDate', 'filterEndDate'].forEach(id => {
        const control = document.getElementById(id);
        if (!control) return;
        control.addEventListener('input', updateAllCalculations);
        control.addEventListener('change', updateAllCalculations);
    });

    const switchBtn = document.getElementById('btnToggleUseGoalFunds');
    const switchLabel = document.getElementById('lblToggleUseGoalFunds');
    if (switchBtn) switchBtn.addEventListener('click', toggleExpenseGoalSource);
    if (switchLabel) switchLabel.addEventListener('click', toggleExpenseGoalSource);

    document.getElementById('dailyForm').addEventListener('submit', handleAddDailyLog);
    document.getElementById('dailyType').addEventListener('change', updateTransactionFormOptions);
    document.getElementById('dailyAmount').addEventListener('input', updateAdminFeePreview);
    document.getElementById('dailyAdminFee').addEventListener('input', updateAdminFeePreview);
    document.getElementById('dailyAccountSource').addEventListener('change', () => {
        if (document.getElementById('dailyType').value === 'TRANSFER') {
            populateTransferDestinationSelect(
                document.getElementById('dailyTransferDest'),
                document.getElementById('dailyAccountSource').value
            );
        }
    });
    document.getElementById('dailyFilterType').addEventListener('change', renderDailyLogs);
    document.getElementById('dailyFilterAccount')?.addEventListener('change', renderDailyLogs);
    ['enableAdminFee', 'enableCashback'].forEach(id => document.getElementById(id).addEventListener('change', () => {
        syncOptionalFields();
        updateAdminFeePreview();
    }));
    document.getElementById('cashbackMode').addEventListener('change', () => {
        document.getElementById('cashbackValue').value = '';
        syncOptionalFields();
        updateAdminFeePreview();
    });
    document.getElementById('cashbackValue').addEventListener('input', (e) => {
        const input = e.target;
        if (document.getElementById('cashbackMode').value === 'FIXED') formatInputValue(input);
        else input.value = input.value.replace(/[^0-9.,]/g, '');
        updateAdminFeePreview();
    });

    document.getElementById('btnTabAddGoal').addEventListener('click', () => openGoalModal());
    document.getElementById('modalGoalStoreIn').addEventListener('change', handleGoalStoreSelectChange);
    document.getElementById('btnCloseGoalModal').addEventListener('click', closeGoalModal);
    document.getElementById('btnCancelGoalModal').addEventListener('click', closeGoalModal);
    document.getElementById('btnSaveGoalModal').addEventListener('click', saveGoalModal);

    document.getElementById('btnCloseDepositGoalModal').addEventListener('click', closeDepositGoalModal);
    document.getElementById('btnCancelDepositGoalModal').addEventListener('click', closeDepositGoalModal);
    document.getElementById('formDepositGoalModal').addEventListener('submit', handleDepositGoalSubmit);

    document.getElementById('editLogType').addEventListener('change', () => {
        const t = document.getElementById('editLogType').value;
        populateAccountSourceSelect(document.getElementById('editLogAccountSource'), t, '', null);
        populateCategorySelect(document.getElementById('editLogCategory'), t);
    });
    document.getElementById('btnCloseEditLogModal').addEventListener('click', closeEditLogModal);
    document.getElementById('btnCancelEditLogModal').addEventListener('click', closeEditLogModal);
    document.getElementById('btnSaveEditLogModal').addEventListener('click', saveEditedLog);

    document.getElementById('btnCloseProfileModal').addEventListener('click', closeProfileModal);
    document.querySelectorAll('[data-prof-sec]').forEach(tab => {
        tab.addEventListener('click', () => switchProfileSection(tab.getAttribute('data-prof-sec')));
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
    document.getElementById('btnCloseEditAccountModal').addEventListener('click', closeEditAccountModal);
    document.getElementById('btnCancelEditAccountModal').addEventListener('click', closeEditAccountModal);
    document.getElementById('formEditAccountModal').addEventListener('submit', saveEditAccountModal);

    document.getElementById('btnThemeLight').addEventListener('click', () => setTheme('light'));
    document.getElementById('btnThemeRetro').addEventListener('click', () => setTheme('retro'));

    document.getElementById('btnExportPDF').addEventListener('click', exportToPDF);
    document.getElementById('btnExportExcel').addEventListener('click', exportToExcel);
    document.getElementById('btnSaveSpendingLimits').addEventListener('click', handleSaveSpendingLimits);
    document.getElementById('btnResetAppData').addEventListener('click', handleResetAppData);

    document.getElementById('btnCloseAuthModal').addEventListener('click', closeAuthModal);
    document.querySelectorAll('[data-auth-mode]').forEach(tab => {
        tab.addEventListener('click', () => switchAuthMode(tab.getAttribute('data-auth-mode')));
    });
    document.getElementById('formLoginMode').addEventListener('submit', (e) => {
        e.preventDefault();
        handleAuthLogin();
    });
    document.getElementById('formRegisterMode').addEventListener('submit', (e) => {
        e.preventDefault();
        handleAuthRegister();
    });

    initApp();
});
