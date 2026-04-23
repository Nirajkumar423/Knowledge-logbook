const TOKEN_KEY = 'readlog_token';
const DEFAULT_OTP_EXPIRES_SEC = 600;
const DEFAULT_RESEND_COOLDOWN_SEC = 60;

let signupOtpExpiryInterval = null;
let signupOtpResendInterval = null;

function clearSignupOtpTimers() {
    if (signupOtpExpiryInterval) {
        clearInterval(signupOtpExpiryInterval);
        signupOtpExpiryInterval = null;
    }
    if (signupOtpResendInterval) {
        clearInterval(signupOtpResendInterval);
        signupOtpResendInterval = null;
    }
}

function formatTimerParts(totalSeconds) {
    const s = Math.max(0, totalSeconds);
    const m = Math.floor(s / 60);
    const r = s % 60;
    return `${m}:${String(r).padStart(2, '0')}`;
}

function startOtpResendCountdown(resendAfterSeconds) {
    const resendBtn = document.getElementById('signup-resend-otp');
    if (!resendBtn) return;
    if (signupOtpResendInterval) {
        clearInterval(signupOtpResendInterval);
        signupOtpResendInterval = null;
    }
    let resendWait = resendAfterSeconds;
    const tickResend = () => {
        if (resendWait <= 0) {
            if (signupOtpResendInterval) {
                clearInterval(signupOtpResendInterval);
                signupOtpResendInterval = null;
            }
            resendBtn.disabled = false;
            resendBtn.textContent = 'Resend code';
            return;
        }
        resendBtn.disabled = true;
        resendBtn.textContent = `Resend code in ${formatTimerParts(resendWait)}`;
        resendWait -= 1;
    };
    tickResend();
    signupOtpResendInterval = setInterval(tickResend, 1000);
}

function startOtpExpiryCountdown(expiresInSeconds) {
    const expiryEl = document.getElementById('auth-otp-expiry');
    if (!expiryEl) return;
    if (signupOtpExpiryInterval) {
        clearInterval(signupOtpExpiryInterval);
        signupOtpExpiryInterval = null;
    }
    let remain = expiresInSeconds;
    const tickExpiry = () => {
        if (remain < 0) {
            if (signupOtpExpiryInterval) {
                clearInterval(signupOtpExpiryInterval);
                signupOtpExpiryInterval = null;
            }
            expiryEl.textContent = 'This code has expired. Resend a new code to continue.';
            return;
        }
        expiryEl.textContent = `Code valid for: ${formatTimerParts(remain)}`;
        remain -= 1;
    };
    tickExpiry();
    signupOtpExpiryInterval = setInterval(tickExpiry, 1000);
}

function startSignupOtpCountdowns(expiresInSeconds, resendAfterSeconds) {
    clearSignupOtpTimers();
    startOtpExpiryCountdown(expiresInSeconds);
    startOtpResendCountdown(resendAfterSeconds);
}

const UI_PAGES_BASE = '/page';

async function fetchPageHtml(name) {
    const res = await fetch(`${UI_PAGES_BASE}/${name}.html`);
    if (!res.ok) {
        throw new Error(`Failed to load UI page: ${name} (${res.status})`);
    }
    return res.text();
}

async function injectUiPages() {
    const [auth, sidebar, header, dashboard, entries, addEntry, toast] = await Promise.all([
        fetchPageHtml('auth-overlay'),
        fetchPageHtml('sidebar'),
        fetchPageHtml('header'),
        fetchPageHtml('dashboard'),
        fetchPageHtml('entries'),
        fetchPageHtml('add-entry'),
        fetchPageHtml('toast'),
    ]);

    const authMount = document.getElementById('page-auth');
    if (authMount) {
        authMount.innerHTML = auth;
    }

    const appRoot = document.getElementById('app-root');
    if (appRoot) {
        appRoot.innerHTML = '';
        appRoot.insertAdjacentHTML('beforeend', sidebar);
        appRoot.insertAdjacentHTML(
            'beforeend',
            `<main class="main-content">${header}${dashboard}${entries}${addEntry}</main>`
        );
    }

    const toastMount = document.getElementById('page-toast');
    if (toastMount) {
        toastMount.innerHTML = toast;
    }
}

document.addEventListener('DOMContentLoaded', async () => {
    try {
        await injectUiPages();
    } catch (err) {
        console.error(err);
        document.body.innerHTML =
            '<p style="padding:2rem;font-family:system-ui;color:#e2e8f0;background:#0f172a;min-height:100vh;margin:0">Could not load the app UI. Check that the server is running and <code style="color:#93c5fd">/page/*.html</code> is reachable.</p>';
        return;
    }
    wireAuthUi();
    tryRestoreSession();
});

function getToken() {
    return sessionStorage.getItem(TOKEN_KEY);
}

function setToken(token) {
    if (token) {
        sessionStorage.setItem(TOKEN_KEY, token);
    } else {
        sessionStorage.removeItem(TOKEN_KEY);
    }
}

function authHeaders() {
    const t = getToken();
    const h = { 'Content-Type': 'application/json' };
    if (t) {
        h.Authorization = `Bearer ${t}`;
    }
    return h;
}

async function authFetch(url, options = {}) {
    const opts = { ...options, headers: { ...authHeaders(), ...(options.headers || {}) } };
    return fetch(url, opts);
}

function setAuthMessage(text, ok = false) {
    const el = document.getElementById('auth-message');
    if (!el) return;
    el.textContent = text || '';
    el.classList.toggle('auth-ok', Boolean(ok && text));
}

function showAppShell(user) {
    document.getElementById('auth-overlay').classList.add('auth-hidden');
    document.getElementById('app-root').classList.remove('auth-hidden');
    const label = document.getElementById('user-label');
    if (label && user) {
        label.textContent = user.name ? `${user.name} (${user.email})` : user.email;
    }
}

function showAuthOverlay() {
    document.getElementById('app-root').classList.add('auth-hidden');
    document.getElementById('auth-overlay').classList.remove('auth-hidden');
}

function wireAuthUi() {
    document.getElementById('auth-tab-login').addEventListener('click', () => switchAuthTab('login'));
    document.getElementById('auth-tab-signup').addEventListener('click', () => switchAuthTab('signup'));

    document.getElementById('form-login').addEventListener('submit', handleLogin);
    document.getElementById('form-send-otp').addEventListener('submit', handleSendOtp);
    document.getElementById('form-complete-signup').addEventListener('submit', handleCompleteSignup);
    document.getElementById('signup-resend-otp').addEventListener('click', handleResendOtp);
    document.getElementById('signup-back').addEventListener('click', () => {
        clearSignupOtpTimers();
        document.getElementById('signup-step2').classList.add('hidden');
        document.getElementById('signup-step1').classList.remove('hidden');
        setAuthMessage('');
    });

    document.getElementById('btn-logout').addEventListener('click', () => {
        setToken(null);
        window.location.reload();
    });
}

function switchAuthTab(tab) {
    const loginTab = document.getElementById('auth-tab-login');
    const signupTab = document.getElementById('auth-tab-signup');
    const loginPanel = document.getElementById('auth-login-panel');
    const signupPanel = document.getElementById('auth-signup-panel');

    if (tab === 'login') {
        loginTab.classList.add('active');
        signupTab.classList.remove('active');
        loginPanel.classList.remove('hidden');
        signupPanel.classList.add('hidden');
    } else {
        signupTab.classList.add('active');
        loginTab.classList.remove('active');
        signupPanel.classList.remove('hidden');
        loginPanel.classList.add('hidden');
        clearSignupOtpTimers();
        document.getElementById('signup-step2').classList.add('hidden');
        document.getElementById('signup-step1').classList.remove('hidden');
    }
    setAuthMessage('');
}

async function tryRestoreSession() {
    const token = getToken();
    if (!token) {
        showAuthOverlay();
        return;
    }

    try {
        const res = await fetch('/api/auth/me', { headers: authHeaders() });
        if (!res.ok) {
            setToken(null);
            showAuthOverlay();
            return;
        }
        const data = await res.json();
        showAppShell(data.user);
        initMainApp();
    } catch {
        setToken(null);
        showAuthOverlay();
    }
}

async function handleLogin(e) {
    e.preventDefault();
    setAuthMessage('');
    const email = document.getElementById('login-email').value.trim();
    const password = document.getElementById('login-password').value;

    try {
        const res = await fetch('/api/auth/login', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email, password }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
            setAuthMessage(data.error || 'Login failed.');
            return;
        }
        setToken(data.token);
        showAppShell(data.user);
        initMainApp();
    } catch {
        setAuthMessage('Could not reach the server.');
    }
}

async function handleSendOtp(e) {
    e.preventDefault();
    setAuthMessage('');
    const email = document.getElementById('signup-email').value.trim();

    try {
        const res = await fetch('/api/auth/signup/send-otp', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
            setAuthMessage(data.error || 'Could not send code.');
            return;
        }
        document.getElementById('signup-email-display').textContent = email;
        document.getElementById('signup-step1').classList.add('hidden');
        document.getElementById('signup-step2').classList.remove('hidden');
        setAuthMessage(data.message || 'Code sent.', true);
        const ex = data.expiresInSeconds ?? DEFAULT_OTP_EXPIRES_SEC;
        const rs = data.resendAfterSeconds ?? DEFAULT_RESEND_COOLDOWN_SEC;
        startSignupOtpCountdowns(ex, rs);
    } catch {
        setAuthMessage('Could not reach the server.');
    }
}

async function handleResendOtp() {
    const resendBtn = document.getElementById('signup-resend-otp');
    if (!resendBtn || resendBtn.disabled) return;
    setAuthMessage('');
    const email = document.getElementById('signup-email').value.trim();
    if (!email) {
        setAuthMessage('Email is required.');
        return;
    }
    resendBtn.disabled = true;
    resendBtn.textContent = 'Sending…';
    try {
        const res = await fetch('/api/auth/signup/send-otp', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
            setAuthMessage(data.error || 'Could not resend code.');
            if (res.status === 429) {
                const rs = data.resendAfterSeconds ?? DEFAULT_RESEND_COOLDOWN_SEC;
                startOtpResendCountdown(rs);
            } else {
                resendBtn.disabled = false;
                resendBtn.textContent = 'Resend code';
            }
            return;
        }
        setAuthMessage(data.message || 'A new code was sent.', true);
        const otpField = document.getElementById('signup-otp');
        if (otpField) otpField.value = '';
        const ex = data.expiresInSeconds ?? DEFAULT_OTP_EXPIRES_SEC;
        const rs = data.resendAfterSeconds ?? DEFAULT_RESEND_COOLDOWN_SEC;
        startSignupOtpCountdowns(ex, rs);
    } catch {
        setAuthMessage('Could not reach the server.');
        resendBtn.disabled = false;
        resendBtn.textContent = 'Resend code';
    }
}

async function handleCompleteSignup(e) {
    e.preventDefault();
    setAuthMessage('');
    const email = document.getElementById('signup-email').value.trim();
    const otp = document.getElementById('signup-otp').value.trim();
    const password = document.getElementById('signup-password').value;
    const name = document.getElementById('signup-name').value.trim();

    try {
        const res = await fetch('/api/auth/signup/complete', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email, otp, password, name }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
            setAuthMessage(data.error || 'Sign up failed.');
            return;
        }
        clearSignupOtpTimers();
        setToken(data.token);
        showAppShell(data.user);
        initMainApp();
    } catch {
        setAuthMessage('Could not reach the server.');
    }
}

let mainAppReady = false;
let editingEntryId = null;
let entriesCache = [];

function setAddEntryMode(isEdit) {
    const heading = document.getElementById('add-entry-heading');
    const submitBtn = document.getElementById('add-entry-submit');
    if (heading) {
        heading.textContent = isEdit ? 'Edit Entry' : 'Add New Entry';
    }
    if (submitBtn) {
        submitBtn.textContent = isEdit ? 'Update Entry' : 'Save Entry';
    }
}

function populateAddEntryForm(entry) {
    document.getElementById('title').value = entry.title || '';
    document.getElementById('author').value = entry.author || '';
    document.getElementById('type').value = entry.type || 'book';
    document.getElementById('category').value = entry.category || '';
    document.getElementById('rating').value = entry.rating != null ? String(entry.rating) : '';
    let dr = entry.date_read || '';
    if (typeof dr === 'string' && dr.length > 10) {
        dr = dr.slice(0, 10);
    }
    document.getElementById('date_read').value = dr;
    document.getElementById('tags').value = entry.tags || '';
    document.getElementById('summary').value = entry.summary || '';
}

function openEditEntry(id) {
    const entry = entriesCache.find((e) => String(e.id) === String(id));
    if (!entry) {
        showToast('Could not open that entry. Try refreshing.');
        return;
    }
    switchView('add-entry', { editEntry: entry });
}

function initMainApp() {
    if (mainAppReady) return;
    mainAppReady = true;

    const navItems = document.querySelectorAll('.nav-item');
    navItems.forEach((item) => {
        item.addEventListener('click', (e) => {
            e.preventDefault();
            const targetId = item.getAttribute('data-target');
            switchView(targetId);
        });
    });

    const addForm = document.getElementById('add-entry-form');
    if (addForm) {
        addForm.addEventListener('submit', handleAddEntry);
    }

    const filterSelect = document.getElementById('filter-type');
    if (filterSelect) {
        filterSelect.addEventListener('change', (e) => {
            loadEntries(e.target.value);
        });
    }

    const entriesGrid = document.getElementById('entries-grid');
    if (entriesGrid) {
        entriesGrid.addEventListener('click', (e) => {
            const btn = e.target.closest('[data-edit-entry]');
            if (!btn) return;
            e.preventDefault();
            openEditEntry(btn.getAttribute('data-edit-entry'));
        });
    }

    const clearAddForm = document.getElementById('add-entry-clear');
    if (clearAddForm) {
        clearAddForm.addEventListener('click', () => {
            document.getElementById('add-entry-form').reset();
            editingEntryId = null;
            setAddEntryMode(false);
        });
    }

    loadDashboardData();
    loadEntries();
}

function switchView(viewId, options = {}) {
    document.querySelectorAll('.nav-item').forEach((item) => {
        item.classList.remove('active');
        if (item.getAttribute('data-target') === viewId) {
            item.classList.add('active');
        }
    });

    document.querySelectorAll('.view-section').forEach((section) => {
        section.classList.remove('active');
    });

    const targetSection = document.getElementById(viewId);
    if (targetSection) {
        targetSection.classList.add('active');
        if (viewId === 'dashboard') loadDashboardData();
        if (viewId === 'entries') loadEntries();
        if (viewId === 'add-entry') {
            if (options.editEntry) {
                editingEntryId = options.editEntry.id;
                populateAddEntryForm(options.editEntry);
                setAddEntryMode(true);
            } else {
                editingEntryId = null;
                const form = document.getElementById('add-entry-form');
                if (form) form.reset();
                setAddEntryMode(false);
            }
        }
    }
}

async function loadDashboardData() {
    try {
        const response = await authFetch('/api/stats');
        if (response.status === 401) {
            setToken(null);
            window.location.reload();
            return;
        }
        const stats = await response.json();

        document.getElementById('stat-total').textContent = stats.totalEntries || 0;
        document.getElementById('stat-rating').textContent = stats.averageRating || '0.0';

        const catList = document.getElementById('top-categories-list');
        catList.innerHTML = '';
        if (stats.topCategories && stats.topCategories.length > 0) {
            stats.topCategories.forEach((cat) => {
                catList.innerHTML += `
                    <li>
                        <span>${escapeHtml(cat.category)}</span>
                        <span class="badge">${cat.count}</span>
                    </li>
                `;
            });
        } else {
            catList.innerHTML = '<li style="color: var(--text-muted)">No categories yet.</li>';
        }

        const entriesRes = await authFetch('/api/entries');
        if (entriesRes.status === 401) {
            setToken(null);
            window.location.reload();
            return;
        }
        const entries = await entriesRes.json();
        const recentList = document.getElementById('recent-entries-preview');
        recentList.innerHTML = '';

        const recent = entries.slice(0, 3);
        if (recent.length > 0) {
            recent.forEach((entry) => {
                recentList.innerHTML += `
                    <div style="padding-bottom: 1rem; border-bottom: 1px solid var(--border-color);">
                        <div style="font-size: 0.8rem; color: var(--primary); margin-bottom: 0.2rem;">${formatType(entry.type)}</div>
                        <div style="font-weight: 500;">${escapeHtml(entry.title)}</div>
                        <div style="font-size: 0.85rem; color: var(--text-muted); margin-top: 0.2rem;">${entry.date_read ? 'Read on ' + entry.date_read : 'Added recently'}</div>
                    </div>
                `;
            });
        } else {
            recentList.innerHTML = '<p style="color: var(--text-muted)">No entries yet. Start by adding one!</p>';
        }
    } catch (err) {
        console.error('Error loading stats:', err);
    }
}

async function loadEntries(filter = 'all') {
    try {
        const response = await authFetch('/api/entries');
        if (response.status === 401) {
            setToken(null);
            window.location.reload();
            return;
        }
        let entries = await response.json();
        entriesCache = entries;

        if (filter !== 'all') {
            entries = entries.filter((e) => e.type === filter);
        }

        const grid = document.getElementById('entries-grid');
        grid.innerHTML = '';

        if (entries.length === 0) {
            grid.innerHTML =
                '<div style="grid-column: 1/-1; text-align: center; padding: 3rem; color: var(--text-muted);">No entries found.</div>';
            return;
        }

        entries.forEach((entry) => {
            const stars = getStarsHTML(entry.rating);
            const tagsList = entry.tags
                ? entry.tags
                      .split(',')
                      .map((t) => `<span class="tag">${escapeHtml(t)}</span>`)
                      .join('')
                : '';

            grid.innerHTML += `
                <div class="entry-card glass">
                    <div class="entry-header">
                        <div>
                            <span class="entry-type">${formatType(entry.type)}</span>
                            <h3 class="entry-title">${escapeHtml(entry.title)}</h3>
                            ${entry.author ? `<div class="entry-author">by ${escapeHtml(entry.author)}</div>` : ''}
                        </div>
                        <button type="button" class="btn btn-secondary btn-sm entry-edit-btn" data-edit-entry="${entry.id}" title="Edit details">
                            <i class="fas fa-pen" aria-hidden="true"></i> Edit
                        </button>
                    </div>
                    <div class="entry-summary">
                        ${escapeHtml(entry.summary || 'No summary provided.')}
                    </div>
                    ${tagsList ? `<div class="tags">${tagsList}</div>` : ''}
                    <div class="entry-meta">
                        <div class="stars">${stars}</div>
                        ${entry.category ? `<span style="font-size: 0.8rem; color: var(--text-muted);"><i class="fas fa-folder"></i> ${escapeHtml(entry.category)}</span>` : ''}
                    </div>
                </div>
            `;
        });
    } catch (err) {
        console.error('Error loading entries:', err);
    }
}

async function handleAddEntry(e) {
    e.preventDefault();

    const title = document.getElementById('title').value;
    const author = document.getElementById('author').value;
    const type = document.getElementById('type').value;
    const category = document.getElementById('category').value;
    const rating = document.getElementById('rating').value;
    const date_read = document.getElementById('date_read').value;
    const tagsInput = document.getElementById('tags').value;
    const summary = document.getElementById('summary').value;

    const tags = tagsInput.split(',').map((t) => t.trim()).filter((t) => t.length > 0);

    const payload = {
        title,
        author,
        type,
        category,
        rating: rating ? parseInt(rating, 10) : null,
        date_read,
        tags,
        summary,
    };

    const isEdit = Boolean(editingEntryId);
    const url = isEdit ? `/api/entries/${encodeURIComponent(editingEntryId)}` : '/api/entries';
    const method = isEdit ? 'PUT' : 'POST';

    try {
        const response = await authFetch(url, {
            method,
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
        });

        if (response.status === 401) {
            setToken(null);
            window.location.reload();
            return;
        }

        if (response.ok) {
            showToast(isEdit ? 'Entry updated successfully!' : 'Entry saved successfully!');
            document.getElementById('add-entry-form').reset();
            editingEntryId = null;
            setAddEntryMode(false);
            setTimeout(() => {
                switchView('entries');
            }, 1000);
        } else {
            const err = await response.json();
            alert('Failed to save entry: ' + err.error);
        }
    } catch (err) {
        console.error('Error saving entry:', err);
        alert('Failed to connect to server');
    }
}

function formatType(type) {
    switch (type) {
        case 'research_paper':
            return 'Research Paper';
        case 'book':
            return 'Book';
        case 'article':
            return 'Article';
        default:
            return type;
    }
}

function getStarsHTML(rating) {
    if (!rating) return '<span style="color: var(--text-muted); font-size: 0.8rem;">No rating</span>';
    let stars = '';
    for (let i = 1; i <= 5; i++) {
        if (i <= rating) {
            stars += '<i class="fas fa-star"></i>';
        } else {
            stars += '<i class="far fa-star"></i>';
        }
    }
    return stars;
}

function showToast(message) {
    const toast = document.getElementById('toast');
    toast.textContent = message;
    toast.classList.add('show');
    setTimeout(() => {
        toast.classList.remove('show');
    }, 3000);
}

function escapeHtml(unsafe) {
    if (!unsafe) return '';
    return unsafe
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
}
