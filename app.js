(() => {
  const BASE_STORAGE_KEY = "weekly-money-state-v1";
  const DB_NAME = "kelan-finance-db";
  const DB_VERSION = 1;
  const DB_STORE = "profiles";
  const MS_DAY = 24 * 60 * 60 * 1000;
  const auth = window.KelanAuth || null;
  let authSession = auth ? auth.getSession() : null;
  let financeDb = null;

  const CURRENCIES = [
    { code: "GBP", label: "GBP - British Pound", symbol: "\u00a3" },
    { code: "USD", label: "USD - US Dollar", symbol: "$" },
    { code: "EUR", label: "EUR - Euro", symbol: "\u20ac" },
    { code: "CAD", label: "CAD - Canadian Dollar", symbol: "$" },
    { code: "AUD", label: "AUD - Australian Dollar", symbol: "$" },
    { code: "NZD", label: "NZD - New Zealand Dollar", symbol: "$" },
    { code: "JPY", label: "JPY - Japanese Yen", symbol: "\u00a5" },
    { code: "INR", label: "INR - Indian Rupee", symbol: "\u20b9" }
  ];

  const PAYDAYS = [
    { value: 1, label: "Monday" },
    { value: 2, label: "Tuesday" },
    { value: 3, label: "Wednesday" },
    { value: 4, label: "Thursday" },
    { value: 5, label: "Friday" },
    { value: 6, label: "Saturday" },
    { value: 0, label: "Sunday" }
  ];

  const INCOME_TYPES = [
    ["weekly-salary", "Weekly salary"],
    ["bonus", "Bonus"],
    ["side-income", "Side income"],
    ["refund", "Refund"],
    ["gift", "Gift"],
    ["other", "Other"]
  ];

  const PAYMENT_METHODS = [
    ["cash", "Cash"],
    ["card", "Card"],
    ["transfer", "Transfer"],
    ["other", "Other"]
  ];

  const DEFAULT_CATEGORIES = [
    "Rent",
    "Food",
    "Transport",
    "Bills",
    "Shopping",
    "Savings",
    "Entertainment",
    "Health",
    "Family",
    "Other"
  ].map((name) => ({
    id: slugify(name),
    name,
    active: true,
    weeklyBudget: 0,
    monthlyBudget: 0
  }));

  const state = loadState();
  const ui = {
    onboardingStep: authSession && !state.user.setupComplete ? "currency" : "welcome",
    signedOut: false,
    showCustomCategory: false,
    tab: "home",
    homePeriod: "week",
    transactionTab: "all",
    transactionSearch: "",
    transactionFilters: {
      type: "all",
      category: "all",
      paymentMethod: "all",
      range: "all",
      customStart: dateToInput(getMonthRange(new Date()).start),
      customEnd: dateToInput(new Date()),
      minAmount: "",
      maxAmount: ""
    },
    budgetView: "weekly",
    reportRange: "month",
    reportView: "summary",
    reportMonth: dateToMonthInput(new Date()),
    reportCustomStart: dateToInput(getMonthRange(new Date()).start),
    reportCustomEnd: dateToInput(new Date()),
    modal: null,
    toast: ""
  };

  const app = document.querySelector("#app");

  app.addEventListener("click", handleClick);
  app.addEventListener("submit", handleSubmit);
  app.addEventListener("change", handleChange);
  app.addEventListener("input", handleInput);

  render();
  initDatabase();

  function defaultState() {
    return {
      user: {
        name: authSession ? authSession.name || "" : "",
        email: authSession ? authSession.email || "" : "",
        authProvider: authSession ? authSession.provider || "" : "",
        picture: authSession ? authSession.picture || "" : "",
        currency: "GBP",
        payFrequency: "weekly",
        payday: 5,
        weeklyIncome: 0,
        variableIncome: false,
        planningMode: "weekly-monthly",
        setupComplete: false
      },
      categories: clone(DEFAULT_CATEGORIES),
      transactions: [],
      settings: {
        notifications: {
          paydayReminder: true,
          weeklyWarning: true,
          monthlySummary: true,
          budgetExceeded: true
        },
        security: {
          pin: false,
          biometric: false
        }
      }
    };
  }

  function loadState() {
    const fallback = defaultState();
    try {
      const saved = JSON.parse(localStorage.getItem(getStateStorageKey()) || "null");
      return normalizeSavedState(saved, fallback);
    } catch (error) {
      console.warn("Could not load saved finance data", error);
      return fallback;
    }
  }

  function normalizeSavedState(saved, fallback = defaultState()) {
    if (!saved || typeof saved !== "object") return fallback;
    return {
      ...fallback,
      ...saved,
      user: { ...fallback.user, ...(saved.user || {}) },
      settings: {
        notifications: {
          ...fallback.settings.notifications,
          ...((saved.settings && saved.settings.notifications) || {})
        },
        security: {
          ...fallback.settings.security,
          ...((saved.settings && saved.settings.security) || {})
        }
      },
      categories: Array.isArray(saved.categories) && saved.categories.length
        ? saved.categories.map(normalizeCategory)
        : fallback.categories,
      transactions: Array.isArray(saved.transactions) ? saved.transactions : []
    };
  }

  function normalizeCategory(category) {
    return {
      id: category.id || createId("cat"),
      name: category.name || "Category",
      active: category.active !== false,
      weeklyBudget: Number(category.weeklyBudget) || 0,
      monthlyBudget: Number(category.monthlyBudget) || 0
    };
  }

  function saveState() {
    localStorage.setItem(getStateStorageKey(), JSON.stringify(state));
    saveStateToDb();
  }

  async function initDatabase() {
    try {
      financeDb = await openFinanceDb();
      const saved = await readStateFromDb();
      if (saved) {
        replaceState(normalizeSavedState(saved));
        render();
      } else {
        await saveStateToDb();
      }
    } catch (error) {
      console.warn("IndexedDB unavailable, using localStorage fallback", error);
    }
  }

  function openFinanceDb() {
    return new Promise((resolve, reject) => {
      if (!window.indexedDB) {
        reject(new Error("IndexedDB is not available in this browser."));
        return;
      }

      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const database = request.result;
        if (!database.objectStoreNames.contains(DB_STORE)) {
          database.createObjectStore(DB_STORE, { keyPath: "key" });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }

  function readStateFromDb() {
    return new Promise((resolve, reject) => {
      if (!financeDb) {
        resolve(null);
        return;
      }

      const transaction = financeDb.transaction(DB_STORE, "readonly");
      const store = transaction.objectStore(DB_STORE);
      const request = store.get(getStateStorageKey());
      request.onsuccess = () => resolve(request.result ? request.result.state : null);
      request.onerror = () => reject(request.error);
    });
  }

  function saveStateToDb() {
    return new Promise((resolve) => {
      if (!financeDb) {
        resolve();
        return;
      }

      const transaction = financeDb.transaction(DB_STORE, "readwrite");
      const store = transaction.objectStore(DB_STORE);
      const record = {
        key: getStateStorageKey(),
        state: clone(state),
        updatedAt: new Date().toISOString()
      };
      store.put(record);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => resolve();
    });
  }

  function deleteStateFromDb() {
    return new Promise((resolve) => {
      if (!financeDb) {
        resolve();
        return;
      }

      const transaction = financeDb.transaction(DB_STORE, "readwrite");
      transaction.objectStore(DB_STORE).delete(getStateStorageKey());
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => resolve();
    });
  }

  function replaceState(nextState) {
    Object.keys(state).forEach((key) => delete state[key]);
    Object.assign(state, nextState);
  }

  function getStateStorageKey() {
    if (auth && auth.getAccountStorageKey) return auth.getAccountStorageKey(BASE_STORAGE_KEY);
    return `${BASE_STORAGE_KEY}:guest`;
  }

  function clone(value) {
    return JSON.parse(JSON.stringify(value));
  }

  function render() {
    if (!state.user.setupComplete || ui.signedOut) {
      app.innerHTML = renderOnboarding();
      return;
    }

    app.innerHTML = `
      ${renderAppHeader()}
      <div class="app-shell">
        <main class="app-main">
          ${renderActiveTab()}
        </main>
      </div>
      ${renderBottomNav()}
      <button class="fab" type="button" data-action="open-add-choice" aria-label="Add transaction">+</button>
      ${renderModal()}
      ${renderToast()}
    `;
  }

  function renderAppHeader() {
    const name = state.user.name || "Kelan";
    const avatar = state.user.picture
      ? `<span class="profile-avatar image-avatar"><img src="${escapeHtml(state.user.picture)}" alt=""></span>`
      : `<span class="profile-avatar">${escapeHtml(name.slice(0, 1).toUpperCase())}</span>`;
    return `
      <header class="app-header">
        <div class="profile-lockup">
          ${avatar}
          <span class="profile-name">${escapeHtml(name)}</span>
        </div>
        <button class="header-search" type="button" data-action="view-transactions" aria-label="Search transactions">
          <span class="material-symbols-outlined">search</span>
        </button>
      </header>
    `;
  }

  function renderOnboarding() {
    return `
      <div class="onboarding-shell ${ui.onboardingStep === "welcome" ? "welcome-shell" : ""}">
        <section class="onboarding-card ${ui.onboardingStep === "welcome" ? "welcome-card" : ""}">
          <div class="onboarding-content">
            ${renderOnboardingStep()}
          </div>
        </section>
      </div>
      ${renderToast()}
    `;
  }

  function renderOnboardingStep() {
    switch (ui.onboardingStep) {
      case "account":
        return renderAccountStep();
      case "login":
        return renderLoginStep();
      case "currency":
        return renderCurrencyStep();
      case "income":
        return renderIncomeSetupStep();
      case "planning":
        return renderPlanningStep();
      case "categories":
        return renderCategorySetupStep();
      case "budget":
        return renderBudgetSetupStep();
      default:
        return renderWelcomeStep();
    }
  }

  function renderWelcomeStep() {
    return `
      <div class="welcome-topline">
        <span class="brand-mark material-symbols-outlined">account_balance_wallet</span>
        <span class="profile-name">Kelan</span>
      </div>
      <span class="hero-pill"><span></span> Smart Wealth Management</span>
      <div>
        <h1>Financial clarity, <span>simplified.</span></h1>
      </div>
      <p class="muted welcome-copy">Track weekly income, control spending, understand your month. Kelan turns your complex numbers into a clear roadmap for success.</p>
      <div class="welcome-actions">
        <button class="button primary full" type="button" data-action="start-onboarding">Get Started <span class="material-symbols-outlined">arrow_forward</span></button>
        <button class="button secondary full" type="button" data-action="go-login">Sign In</button>
      </div>
      <div class="trust-row">
        <span class="tiny-users">
          <span class="mini-face">A</span>
          <span class="mini-face">J</span>
          <span class="mini-face">+2k</span>
        </span>
        <span>Joined by <strong>2,400+</strong> users this month</span>
      </div>
    `;
  }

  function renderAccountStep() {
    return `
      <div class="auth-brand">
        <span class="brand-mark material-symbols-outlined">account_balance_wallet</span>
        <h1>Kelan</h1>
        <p>Create your secure financial gateway</p>
      </div>
      <form class="form-grid auth-panel" data-form="create-account">
        <label class="field auth-field">Email address
          <span class="input-shell"><span class="material-symbols-outlined">mail</span><input name="email" type="email" autocomplete="email" required placeholder="name@example.com" value="${escapeHtml(state.user.email)}"></span>
        </label>
        <label class="field auth-field">Password
          <span class="input-shell password-shell">
            <span class="material-symbols-outlined">lock</span>
            <input name="password" type="password" minlength="6" autocomplete="new-password" required placeholder="********">
            <button class="password-toggle" type="button" data-action="toggle-password" aria-label="Show password">
              <span class="material-symbols-outlined">visibility</span>
            </button>
          </span>
        </label>
        <label class="choice compact-choice">
          <input type="checkbox" required>
          <span>I agree to the <strong>Terms of Service</strong> and <strong>Privacy Policy</strong></span>
        </label>
        <button class="button primary full" type="submit">Create Account <span class="material-symbols-outlined">arrow_forward</span></button>
        <button class="button ghost" type="button" data-action="go-login">Already have an account? Sign In</button>
      </form>
      <div class="security-row">
        <span><span class="material-symbols-outlined">shield</span>Encrypted</span>
        <span><span class="material-symbols-outlined">speed</span>Realtime</span>
        <span><span class="material-symbols-outlined">cloud_done</span>Synced</span>
      </div>
    `;
  }

  function renderLoginStep() {
    return `
      <div class="auth-brand">
        <span class="brand-mark material-symbols-outlined">account_balance_wallet</span>
        <h1>Kelan</h1>
        <p>Welcome back to your financial gateway</p>
      </div>
      <form class="form-grid auth-panel" data-form="login">
        <label class="field auth-field">Email address
          <span class="input-shell"><span class="material-symbols-outlined">mail</span><input name="email" type="email" autocomplete="email" required placeholder="name@example.com" value="${escapeHtml(state.user.email)}"></span>
        </label>
        <label class="field auth-field">Password
          <span class="input-shell password-shell">
            <span class="material-symbols-outlined">lock</span>
            <input name="password" type="password" autocomplete="current-password" required placeholder="********">
            <button class="password-toggle" type="button" data-action="toggle-password" aria-label="Show password">
              <span class="material-symbols-outlined">visibility</span>
            </button>
          </span>
        </label>
        <div class="login-options">
          <label class="choice compact-choice">
            <input type="checkbox" name="remember">
            <span>Keep me signed in</span>
          </label>
          <button class="text-link reset-link" type="button" data-action="forgot-password">Forgot password?</button>
        </div>
        <button class="button primary full" type="submit">Sign In <span class="material-symbols-outlined">arrow_forward</span></button>
        <button class="button ghost" type="button" data-action="go-account">Create a new account</button>
      </form>
    `;
  }

  function renderCurrencyStep() {
    const currencyRows = [
      { code: "USD", name: "US Dollar", region: "$ - United States" },
      { code: "EUR", name: "Euro", region: "EUR - European Union" },
      { code: "GBP", name: "British Pound", region: "GBP - United Kingdom" },
      { code: "JPY", name: "Japanese Yen", region: "JPY - Japan" }
    ];
    return `
      <div class="step-top">
        <span class="profile-name">Kelan</span>
        <span class="step-count">1/3</span>
      </div>
      <div class="setup-title">
        <h1>Choose your currency</h1>
        <p>Select the primary currency for your budget tracking and reports.</p>
      </div>
      <form class="form-grid" data-form="currency">
        <div class="search-shell"><span class="material-symbols-outlined">search</span><span>Search currency...</span></div>
        <div class="currency-list">
          ${currencyRows.map((currency) => `
            <label class="currency-card">
              <input type="radio" name="currency" value="${currency.code}" ${checked(state.user.currency === currency.code)} required>
              <span class="currency-code">${currency.code}</span>
              <span class="currency-copy"><strong>${currency.name}</strong><small>${currency.region}</small></span>
              <span class="material-symbols-outlined currency-check">check_circle</span>
            </label>
          `).join("")}
        </div>
        <div class="button-row setup-actions">
          <button class="button ghost" type="button" data-action="back-onboarding">Back</button>
          <button class="button primary full" type="submit">Continue <span class="material-symbols-outlined">arrow_forward</span></button>
        </div>
        <p class="setup-foot">You can change this anytime in Settings</p>
      </form>
    `;
  }

  function renderIncomeSetupStep() {
    return `
      <div>
        <p class="eyebrow">Income</p>
        <h1>How do you get paid?</h1>
      </div>
      <form class="form-grid" data-form="income-setup">
        <div class="choice-list">
          ${[
            ["weekly", "Weekly"],
            ["bi-weekly", "Bi-weekly"],
            ["monthly", "Monthly"],
            ["custom", "Custom"]
          ].map(([value, label]) => `
            <label class="choice">
              <input type="radio" name="payFrequency" value="${value}" ${checked(state.user.payFrequency === value)} required>
              <span>${label}</span>
            </label>
          `).join("")}
        </div>
        <div class="form-grid two">
          <label class="field">Average weekly income
            <input name="weeklyIncome" type="number" min="0" step="0.01" inputmode="decimal" value="${state.user.weeklyIncome || ""}">
          </label>
          <label class="field">Payday
            <select name="payday">
              ${PAYDAYS.map((day) => `
                <option value="${day.value}" ${selected(Number(state.user.payday) === day.value)}>${day.label}</option>
              `).join("")}
            </select>
          </label>
        </div>
        <label class="choice">
          <input type="checkbox" name="variableIncome" ${checked(state.user.variableIncome)}>
          <span>My income changes week to week</span>
        </label>
        <div class="button-row">
          <button class="button ghost" type="button" data-action="back-onboarding">Back</button>
          <button class="button primary" type="submit">Continue</button>
        </div>
      </form>
    `;
  }

  function renderPlanningStep() {
    const options = [
      ["weekly", "Weekly only"],
      ["monthly", "Monthly only"],
      ["weekly-monthly", "Weekly + Monthly"]
    ];
    return `
      <div>
        <p class="eyebrow">Planning</p>
        <h1>How do you want to plan?</h1>
      </div>
      <form class="form-grid" data-form="planning">
        <div class="choice-list">
          ${options.map(([value, label]) => `
            <label class="choice">
              <input type="radio" name="planningMode" value="${value}" ${checked(state.user.planningMode === value)} required>
              <span>${label}${value === "weekly-monthly" ? " - Recommended" : ""}</span>
            </label>
          `).join("")}
        </div>
        <div class="button-row">
          <button class="button ghost" type="button" data-action="back-onboarding">Back</button>
          <button class="button primary" type="submit">Continue</button>
        </div>
      </form>
    `;
  }

  function renderCategorySetupStep() {
    return `
      <div class="step-top">
        <span class="eyebrow">Step 4 of 4</span>
        <span class="muted small">Finishing touches</span>
      </div>
      <span class="setup-progress"><span style="width:100%"></span></span>
      <form class="form-grid setup-panel" data-form="category-setup">
        <div class="setup-title left">
          <h1>Set your <span>categories</span></h1>
          <p>We've pre-selected some common categories for you. Keep the ones you need or add your own to stay organized.</p>
        </div>
        <div class="category-list">
          ${state.categories.map((category) => `
            <label class="category-choice">
              <input type="checkbox" name="categories" value="${category.id}" ${checked(category.active)}>
              <span class="material-symbols-outlined">${categoryIcon(category.name)}</span>
              <span>${escapeHtml(category.name)}</span>
            </label>
          `).join("")}
        </div>
        ${ui.showCustomCategory ? `
          <div class="form-grid two">
            <label class="field">Custom category
              <input id="onboardingCategoryName" type="text" maxlength="32" placeholder="Childcare">
            </label>
            <button class="button secondary" type="button" data-action="add-onboarding-category">Save Category</button>
          </div>
        ` : `
          <button class="button secondary full" type="button" data-action="show-custom-category"><span class="material-symbols-outlined">add</span>Add Custom Category</button>
        `}
        <div class="button-row">
          <button class="button ghost" type="button" data-action="back-onboarding">Back</button>
          <button class="button primary full" type="submit">Continue <span class="material-symbols-outlined">arrow_forward</span></button>
        </div>
        <button class="button ghost" type="button" data-action="skip-budget">Skip for now</button>
      </form>
    `;
  }

  function renderBudgetSetupStep() {
    const activeCategories = getActiveCategories();
    return `
      <div>
        <p class="eyebrow">Budgets</p>
        <h1>Set your budget style</h1>
      </div>
      <form class="form-grid" data-form="budget-setup">
        <div class="choice-list">
          <label class="choice">
            <input type="radio" name="budgetStyle" value="monthly" required>
            <span>Set monthly category budgets</span>
          </label>
          <label class="choice">
            <input type="radio" name="budgetStyle" value="weekly" required>
            <span>Set weekly spending targets</span>
          </label>
          <label class="choice">
            <input type="radio" name="budgetStyle" value="both" checked required>
            <span>Set both - Recommended</span>
          </label>
        </div>
        <div class="panel">
          <div class="panel-header">
            <div>
              <h2>Category targets</h2>
              <p class="muted small">Weekly budgets can roll into monthly reports automatically.</p>
            </div>
          </div>
          <div class="form-grid">
            ${activeCategories.map((category) => `
              <div class="form-grid two">
                <label class="field">${escapeHtml(category.name)} weekly
                  <input name="weekly-${category.id}" type="number" min="0" step="0.01" inputmode="decimal" placeholder="0.00" value="${category.weeklyBudget || ""}">
                </label>
                <label class="field">${escapeHtml(category.name)} monthly
                  <input name="monthly-${category.id}" type="number" min="0" step="0.01" inputmode="decimal" placeholder="0.00" value="${category.monthlyBudget || ""}">
                </label>
              </div>
            `).join("")}
          </div>
        </div>
        <div class="button-row">
          <button class="button ghost" type="button" data-action="back-onboarding">Back</button>
          <button class="button secondary" type="button" data-action="skip-budget">Skip</button>
          <button class="button primary" type="submit">Continue</button>
        </div>
      </form>
    `;
  }

  function renderActiveTab() {
    switch (ui.tab) {
      case "transactions":
        return renderTransactions();
      case "budget":
        return renderBudget();
      case "reports":
        return renderReports();
      case "settings":
        return renderSettings();
      default:
        return renderHome();
    }
  }

  function renderHome() {
    const weekRange = getWeekRange(new Date());
    const monthRange = getMonthRange(new Date());
    const activeRange = ui.homePeriod === "week" ? weekRange : monthRange;
    const weekTotals = computeTotals(weekRange);
    const monthTotals = computeTotals(monthRange);
    const lifetimeTotals = computeTotals(getAllTimeRange());
    const recent = getTransactionsInRange(activeRange).slice(0, 5);
    const activeTotals = ui.homePeriod === "week" ? weekTotals : monthTotals;
    const budgetItems = getActiveCategories()
      .map((category) => {
        const budget = getCategoryBudget(category, ui.homePeriod === "week" ? "weekly" : "monthly");
        const spent = categorySpent(category.id, activeRange);
        return { category, budget, spent, percent: budget ? (spent / budget) * 100 : 0 };
      })
      .filter((item) => item.budget > 0)
      .slice(0, 3);

    return `
      <header class="dashboard-head">
        <div>
          <h1>Dashboard</h1>
          <p>Welcome back, your portfolio is looking sharp.</p>
        </div>
        <div class="segmented" aria-label="Dashboard period">
          <button class="pill ${ui.homePeriod === "week" ? "active" : ""}" type="button" data-action="set-home-period" data-period="week">This Week</button>
          <button class="pill ${ui.homePeriod === "month" ? "active" : ""}" type="button" data-action="set-home-period" data-period="month">This Month</button>
        </div>
      </header>

      <section class="dashboard-metrics">
        ${dashboardMetric("Weekly Income", weekTotals.income, "trending_up", "+12% from last week", "good")}
        ${dashboardMetric("Expenses", activeTotals.expenses, "receipt_long", "5% higher than avg", "bad")}
        ${dashboardMetric("Remaining", activeTotals.balance, "savings", "Available right now", "good")}
        ${dashboardMetric("Next Payday", paydayCountdown(), "calendar_month", `Scheduled ${paydayDateLabel()}`, "info")}
      </section>

      <section class="home-section">
        <div class="panel compact-panel">
          <div class="section-row">
            <h2>All-Time Memory</h2>
            <button class="text-link small-link" type="button" data-action="go-reports-archive">Open Archive</button>
          </div>
          <div class="grid three" style="margin-top:12px">
            ${miniStat("Earned", lifetimeTotals.income)}
            ${miniStat("Spent", lifetimeTotals.expenses)}
            ${miniStat("Saved", lifetimeTotals.savings)}
          </div>
          <p class="muted small" style="margin-top:12px">Every income, expense, and savings transfer stays attached to its date so older months remain available.</p>
        </div>
      </section>

      <section class="home-section">
        <div class="section-row">
          <h2>Recent Activity</h2>
          <button class="text-link small-link" type="button" data-action="view-transactions">View All</button>
        </div>
        <div class="list">
          ${recent.length ? renderTransactionList(recent) : renderEmptyState("No transactions yet", "Add your first income or expense to wake this dashboard up.", `
            <button class="button primary" type="button" data-action="open-income-form">Add Your First Income</button>
            <button class="button secondary" type="button" data-action="open-expense-form">Add Your First Expense</button>
          `)}
        </div>
      </section>

      <section class="home-section">
        <h2>Quick Actions</h2>
        <div class="quick-action-grid">
          <button class="quick-action primary-action" type="button" data-action="open-income-form"><span class="material-symbols-outlined">add_circle</span>Add Income</button>
          <button class="quick-action" type="button" data-action="open-expense-form"><span class="material-symbols-outlined">remove_circle</span>Add Expense</button>
        </div>
      </section>

      <section class="home-section">
        <div class="panel compact-panel">
          <div class="section-row">
            <h2>Budget Progress</h2>
            <span class="material-symbols-outlined muted">more_horiz</span>
          </div>
          <div class="grid">
            ${budgetItems.length ? budgetItems.map((item) => renderBudgetProgress(item.category.name, item.spent, item.budget, item.percent)).join("") : `<p class="muted small">Add budgets to see category progress here.</p>`}
          </div>
        </div>
      </section>

      <section class="saving-card">
        <div>
          <p class="eyebrow">Savings Goal</p>
          <h2>Europe Summer Trip 2026</h2>
          <p>${formatMoney(monthTotals.savings)} saved this month</p>
        </div>
      </section>
    `;
  }

  function renderTransactions() {
    return `
      <section class="history-controls">
        <div class="search-panel">
          <span class="material-symbols-outlined">search</span>
          <input aria-label="Search transactions" name="transactionSearch" type="search" placeholder="Search transactions..." value="${escapeHtml(ui.transactionSearch)}">
        </div>
        <button class="filter-square" type="button" data-action="open-filter" aria-label="Filter transactions"><span class="material-symbols-outlined">tune</span></button>
      </section>

      <section class="history-tabs" role="tablist">
          ${["all", "income", "expenses"].map((tab) => `
            <button class="pill ${ui.transactionTab === tab ? "active" : ""}" type="button" data-action="set-transaction-tab" data-tab="${tab}">
              ${titleCase(tab)}
            </button>
          `).join("")}
      </section>

      <section id="transactionResults" style="margin-top:16px">
        ${renderTransactionResults()}
      </section>
    `;
  }

  function renderTransactionResults() {
    const transactions = getFilteredTransactions();
    if (!transactions.length) {
      return renderEmptyState("No matching transactions", "Try a different search, clear filters, or add a new record.", `
        <button class="button primary" type="button" data-action="open-add-choice">Add Transaction</button>
      `);
    }

    const groups = groupTransactionsByDay(transactions);
    return `
      <div class="history-list">
        ${groups.map((group) => `
          <section>
            <h2 class="date-heading">${escapeHtml(group.label)}</h2>
            <div class="list">${renderTransactionList(group.items)}</div>
          </section>
        `).join("")}
      </div>
    `;
  }

  function renderBudget() {
    const range = ui.budgetView === "weekly" ? getWeekRange(new Date()) : getMonthRange(new Date());
    const activeCategories = getActiveCategories();
    const hasAnyBudget = activeCategories.some((category) => getCategoryBudget(category, ui.budgetView) > 0);
    const totalBudget = activeCategories.reduce((total, category) => total + getCategoryBudget(category, ui.budgetView), 0);
    const totalSpent = sum(getTransactionsInRange(range).filter((transaction) => transaction.type === "expense"), "amount");
    const remainingPercent = totalBudget ? Math.max(0, ((totalBudget - totalSpent) / totalBudget) * 100) : 0;

    return `
      <header class="budget-hero">
        <div class="segmented">
          <button class="pill ${ui.budgetView === "weekly" ? "active" : ""}" type="button" data-action="set-budget-view" data-view="weekly">Week</button>
          <button class="pill ${ui.budgetView === "monthly" ? "active" : ""}" type="button" data-action="set-budget-view" data-view="monthly">Month</button>
        </div>
        <p class="budget-label">Total ${ui.budgetView} budget</p>
        <h1>${formatMoney(totalBudget)}</h1>
        <span class="remaining-pill">${remainingPercent.toFixed(0)}% remaining</span>
      </header>

      <section>
        ${hasAnyBudget ? `
          <div class="budget-card-list">
            ${activeCategories.map((category) => renderBudgetCategory(category, ui.budgetView, range)).join("")}
          </div>
        ` : renderEmptyState("You haven't set any budgets yet", "Set weekly targets, monthly limits, or both.", `
          <button class="button primary" type="button" data-action="open-edit-budgets">Set Budget</button>
        `)}
      </section>

      <div class="edit-budget-dock">
        <button class="button primary" type="button" data-action="open-edit-budgets"><span class="material-symbols-outlined">edit</span>Edit Budgets</button>
        <button class="button secondary" type="button" data-action="open-add-category"><span class="material-symbols-outlined">add</span>Add Category</button>
      </div>
    `;
  }

  function renderReports() {
    const range = getReportRange();
    const totals = computeTotals(range);
    const archiveMonths = getArchiveMonths();
    const lifetimeTotals = computeTotals(getAllTimeRange());

    return `
      <header class="topbar">
        <div>
          <p class="eyebrow">Reports</p>
          <h1>Weekly habits, monthly truth</h1>
        </div>
        <button class="button secondary" type="button" data-action="download-report">Download Report</button>
      </header>

      <section class="panel">
        <div class="form-grid two">
          <label class="field">Time range
            <select name="reportRange">
              <option value="week" ${selected(ui.reportRange === "week")}>This Week</option>
              <option value="last-week" ${selected(ui.reportRange === "last-week")}>Last Week</option>
              <option value="month" ${selected(ui.reportRange === "month")}>This Month</option>
              <option value="last-month" ${selected(ui.reportRange === "last-month")}>Last Month</option>
              <option value="archive-month" ${selected(ui.reportRange === "archive-month")}>Choose Month</option>
              <option value="all-time" ${selected(ui.reportRange === "all-time")}>All Time</option>
              <option value="custom" ${selected(ui.reportRange === "custom")}>Custom Range</option>
            </select>
          </label>
          <div class="field">
            <span class="field-label">View</span>
            <div class="tab-row">
              ${["summary", "categories", "trends"].map((view) => `
                <button class="pill ${ui.reportView === view ? "active" : ""}" type="button" data-action="set-report-view" data-view="${view}">
                  ${titleCase(view)}
                </button>
              `).join("")}
            </div>
          </div>
        </div>
        ${ui.reportRange === "archive-month" ? `
          <div class="form-grid two" style="margin-top:14px">
            <label class="field">Month archive
              <select name="reportMonth">
                ${archiveMonths.map((month) => `
                  <option value="${month.key}" ${selected(ui.reportMonth === month.key)}>${escapeHtml(month.label)}</option>
                `).join("")}
              </select>
            </label>
            <p class="status-note">Pick any month with saved transactions. April will still be here in December.</p>
          </div>
        ` : ""}
        ${ui.reportRange === "custom" ? `
          <div class="form-grid two" style="margin-top:14px">
            <label class="field">Start date
              <input name="reportCustomStart" type="date" value="${ui.reportCustomStart}">
            </label>
            <label class="field">End date
              <input name="reportCustomEnd" type="date" value="${ui.reportCustomEnd}">
            </label>
          </div>
        ` : ""}
      </section>

      <section class="grid four" style="margin-top:16px">
        ${metricCard("Total Income", totals.income, "Money received")}
        ${metricCard("Total Expenses", totals.expenses, "Ordinary spending")}
        ${metricCard("Net Balance", totals.balance, "Income minus spending and savings", true)}
        ${metricCard("Savings Amount", totals.savings, "Transfers kept separate")}
      </section>

      <section class="panel" style="margin-top:16px">
        <div class="panel-header">
          <div>
            <h2>Saved App Memory</h2>
            <p class="muted small">${state.transactions.length} records stored locally for this account.</p>
          </div>
        </div>
        <div class="grid three">
          ${metricCard("Lifetime Earned", lifetimeTotals.income, "All income ever logged")}
          ${metricCard("Lifetime Spent", lifetimeTotals.expenses, "All ordinary expenses ever logged")}
          ${metricCard("Lifetime Saved", lifetimeTotals.savings, "All savings transfers ever logged")}
        </div>
      </section>

      <section class="panel" style="margin-top:16px">
        ${renderReportView(range, totals)}
      </section>

      <section class="button-row" style="margin-top:16px">
        <button class="button secondary" type="button" data-action="compare-periods">Compare Periods</button>
        <button class="button secondary" type="button" data-action="view-breakdown">View Detailed Breakdown</button>
      </section>
    `;
  }

  function renderReportView(range, totals) {
    if (!totals.transactions.length) {
      return renderEmptyState("Reports will appear once you start tracking", "Add a transaction and this section turns into a useful monthly view.", `
        <button class="button primary" type="button" data-action="open-add-choice">Add Transaction</button>
      `);
    }

    if (ui.reportView === "categories") {
      return `
        <div class="panel-header">
          <div>
            <h2>Spending by category</h2>
            <p class="muted small">${formatDate(range.start)} to ${formatDate(range.end)}</p>
          </div>
        </div>
        ${renderCategoryChart(totals.categoryTotals, totals.expenses)}
      `;
    }

    if (ui.reportView === "trends") {
      return `
        <div class="panel-header">
          <div>
            <h2>Trends</h2>
            <p class="muted small">Weekly cash flow and six-month balance movement.</p>
          </div>
        </div>
        <div class="grid two">
          ${renderWeeklyComparison()}
          ${renderMonthlyTrend()}
        </div>
      `;
    }

    return `
      <div class="panel-header">
        <div>
          <h2>Summary</h2>
          <p class="muted small">${formatDate(range.start)} to ${formatDate(range.end)}</p>
        </div>
      </div>
      <div class="grid three">
        ${metricCard("Top Category", totals.topCategory || "No spend yet", "Highest spending area")}
        ${metricCard("Average Weekly Spend", averageWeeklySpend(range), "Ordinary spending only")}
        ${metricCard("Transaction Count", String(totals.transactions.length), "Income, expenses, and savings")}
      </div>
    `;
  }

  function renderSettings() {
    const name = state.user.name || "Kelan";
    return `
      <header class="page-hero">
        <h1>Notifications</h1>
        <p>Manage how ${escapeHtml(name)} keeps you informed about your financial health.</p>
      </header>

      <form class="notification-grid" data-form="settings-notifications">
        ${renderNotificationCard("paydayReminder", "Payday Reminders", "Get notified the moment your salary hits your account.", "payments")}
        ${renderNotificationCard("weeklyWarning", "Weekly Warnings", "Alerts when your weekly spending exceeds your average.", "warning")}
        ${renderNotificationCard("monthlySummary", "Monthly Summary", "A deep dive into your monthly habits.", "calendar_month", "wide")}
        ${renderNotificationCard("budgetExceeded", "Budget Alerts", "Instant notifications when you reach 80% of any budget.", "notifications_active")}
        <article class="insight-card">
          <span class="premium-label">Premium Feature</span>
          <h3>Smart Insights</h3>
          <p>AI-powered notifications based on your unique behavior.</p>
          <button class="text-link" type="button">Upgrade to Pro <span class="material-symbols-outlined">arrow_forward</span></button>
          <span class="material-symbols-outlined sparkle-one">auto_awesome</span>
          <span class="material-symbols-outlined sparkle-two">auto_awesome</span>
        </article>
        <article class="quiet-card">
          <span class="material-symbols-outlined quiet-icon">bedtime</span>
          <div>
            <h3>Quiet Hours</h3>
            <p>Mute notifications from 10:00 PM to 7:00 AM</p>
          </div>
          <button class="button secondary compact" type="submit">Save</button>
        </article>
      </form>

      <section class="settings-section">
        <div class="section-heading">
          <p class="eyebrow">Settings</p>
          <h2>Account and preferences</h2>
        </div>
      </section>

      <section class="grid two">
        <div class="panel">
          <div class="panel-header"><h2>Profile</h2></div>
          <form class="form-grid" data-form="settings-profile">
            <label class="field">Name
              <input name="name" type="text" maxlength="50" value="${escapeHtml(state.user.name)}">
            </label>
            <label class="field">Email
              <input name="email" type="email" value="${escapeHtml(state.user.email)}">
            </label>
            <label class="field">New password
              <input name="password" type="password" placeholder="Leave blank to keep current">
            </label>
            <button class="button primary" type="submit">Save Profile</button>
          </form>
        </div>

        <div class="panel">
          <div class="panel-header"><h2>Currency</h2></div>
          <form class="form-grid" data-form="settings-currency">
            <label class="field">Display currency
              <select name="currency">
                ${CURRENCIES.map((currency) => `
                  <option value="${currency.code}" ${selected(state.user.currency === currency.code)}>${currency.label}</option>
                `).join("")}
              </select>
            </label>
            <p class="status-note">Changing currency updates symbols and formatting. Historical values are not converted.</p>
            <button class="button primary" type="submit">Save Currency</button>
          </form>
        </div>

        <div class="panel">
          <div class="panel-header"><h2>Income settings</h2></div>
          <form class="form-grid" data-form="settings-income">
            <label class="field">Pay frequency
              <select name="payFrequency">
                <option value="weekly" ${selected(state.user.payFrequency === "weekly")}>Weekly</option>
                <option value="bi-weekly" ${selected(state.user.payFrequency === "bi-weekly")}>Bi-weekly</option>
                <option value="monthly" ${selected(state.user.payFrequency === "monthly")}>Monthly</option>
                <option value="custom" ${selected(state.user.payFrequency === "custom")}>Custom</option>
              </select>
            </label>
            <label class="field">Payday
              <select name="payday">
                ${PAYDAYS.map((day) => `
                  <option value="${day.value}" ${selected(Number(state.user.payday) === day.value)}>${day.label}</option>
                `).join("")}
              </select>
            </label>
            <label class="field">Default weekly salary
              <input name="weeklyIncome" type="number" min="0" step="0.01" value="${state.user.weeklyIncome || ""}">
            </label>
            <button class="button primary" type="submit">Save Income Settings</button>
          </form>
        </div>

        <div class="panel">
          <div class="panel-header"><h2>Data export</h2></div>
          <div class="grid">
            <button class="button secondary" type="button" data-action="export-transactions">Export Transactions</button>
            <button class="button secondary" type="button" data-action="export-budgets">Export Budget Summary</button>
            <button class="button secondary" type="button" data-action="export-monthly-report">Export Monthly Report</button>
          </div>
        </div>
      </section>

      <section class="grid two" style="margin-top:16px">
        <div class="panel">
          <div class="panel-header">
            <div>
              <h2>Category management</h2>
              <p class="muted small">Rename, delete, or reorder categories.</p>
            </div>
            <button class="button secondary" type="button" data-action="open-add-category">Add Category</button>
          </div>
          <div class="list">
            ${state.categories.map((category, index) => `
              <div class="list-row">
                <span class="avatar">${escapeHtml(category.name.slice(0, 1).toUpperCase())}</span>
                <div>
                  <p class="list-title">${escapeHtml(category.name)}</p>
                  <p class="list-meta">${category.active ? "Active" : "Hidden"} - ${formatMoney(category.weeklyBudget)} weekly - ${formatMoney(category.monthlyBudget)} monthly</p>
                </div>
                <div class="button-row">
                  <button class="icon-button" type="button" data-action="move-category" data-id="${category.id}" data-dir="-1" ${index === 0 ? "disabled" : ""}>Up</button>
                  <button class="icon-button" type="button" data-action="move-category" data-id="${category.id}" data-dir="1" ${index === state.categories.length - 1 ? "disabled" : ""}>Down</button>
                  <button class="button secondary" type="button" data-action="rename-category" data-id="${category.id}">Rename</button>
                  <button class="button ghost" type="button" data-action="delete-category" data-id="${category.id}">Delete</button>
                </div>
              </div>
            `).join("")}
          </div>
        </div>

        <div class="grid">
          <div class="panel">
            <div class="panel-header"><h2>Security</h2></div>
            <form class="form-grid" data-form="settings-security">
              <label class="choice"><input type="checkbox" name="pin" ${checked(state.settings.security.pin)}><span>Enable PIN</span></label>
              <label class="choice"><input type="checkbox" name="biometric" ${checked(state.settings.security.biometric)}><span>Enable biometric login</span></label>
              <button class="button primary" type="submit">Save Security</button>
            </form>
          </div>
        <div class="panel danger-zone">
          <div class="panel-header"><h2>Reset</h2></div>
          <p class="muted small">Clear local transactions, budgets, setup, and settings from this browser.</p>
            <div class="button-row" style="margin-top:14px">
              <button class="button ghost" type="button" data-action="logout">Log out</button>
              <button class="button danger" type="button" data-action="reset-app">Reset App Data</button>
            </div>
          </div>
        </div>
      </section>
    `;
  }

  function renderNotificationCard(key, title, description, icon, extraClass = "") {
    return `
      <label class="notification-card ${extraClass}">
        <span class="notification-card-top">
          <span class="notification-icon material-symbols-outlined">${icon}</span>
          <span class="switch">
            <input type="checkbox" name="${key}" ${checked(state.settings.notifications[key])}>
            <span class="switch-track"><span class="switch-dot"></span></span>
          </span>
        </span>
        <span>
          <span class="notification-title">${escapeHtml(title)}</span>
          <span class="notification-copy">${escapeHtml(description)}</span>
        </span>
      </label>
    `;
  }

  function renderBottomNav() {
    const tabs = [
      ["home", "Home", "home"],
      ["transactions", "History", "history"],
      ["budget", "Budget", "account_balance_wallet"],
      ["reports", "Reports", "bar_chart"],
      ["settings", "Settings", "settings"]
    ];

    return `
      <nav class="bottom-nav" aria-label="Main navigation">
        ${tabs.map(([tab, label, icon]) => `
          <button class="nav-item ${ui.tab === tab ? "active" : ""}" type="button" data-action="set-tab" data-tab="${tab}">
            <span class="material-symbols-outlined">${icon}</span>
            <span>${label}</span>
          </button>
        `).join("")}
      </nav>
    `;
  }

  function renderModal() {
    if (!ui.modal) return "";

    switch (ui.modal.type) {
      case "add-choice":
        return modalFrame("Add", `
          <div class="grid">
            <button class="button primary full" type="button" data-action="open-expense-form">Add Expense</button>
            <button class="button secondary full" type="button" data-action="open-income-form">Add Income</button>
            <button class="button secondary full" type="button" data-action="open-transfer-form">Transfer to Savings</button>
          </div>
        `);
      case "income-form":
        return modalFrame("Add Income", renderIncomeForm());
      case "expense-form":
        return modalFrame("Add Expense", renderExpenseForm());
      case "transfer-form":
        return modalFrame("Transfer to Savings", renderTransferForm());
      case "filter":
        return modalFrame("Filter transactions", renderFilterForm());
      case "transaction-detail":
        return modalFrame("Transaction detail", renderTransactionDetail(ui.modal.id));
      case "edit-transaction":
        return modalFrame("Edit transaction", renderEditTransactionForm(ui.modal.id));
      case "confirm-delete":
        return modalFrame("Delete transaction", renderDeleteConfirm(ui.modal.id));
      case "edit-budgets":
        return modalFrame("Edit budgets", renderEditBudgetsForm(), true);
      case "add-category":
        return modalFrame("Add category", renderAddCategoryForm());
      case "rename-category":
        return modalFrame("Rename category", renderRenameCategoryForm(ui.modal.id));
      case "delete-category":
        return modalFrame("Delete category", renderDeleteCategoryConfirm(ui.modal.id));
      case "compare":
        return modalFrame("Compare periods", renderComparePeriods(), true);
      case "breakdown":
        return modalFrame("Detailed breakdown", renderDetailedBreakdown(), true);
      case "reset":
        return modalFrame("Reset app data", `
          <p class="muted">This clears the local finance profile and all transactions on this browser.</p>
          <div class="button-row" style="margin-top:16px">
            <button class="button ghost" type="button" data-action="close-modal">Cancel</button>
            <button class="button danger" type="button" data-action="confirm-reset">Reset App Data</button>
          </div>
        `);
      default:
        return "";
    }
  }

  function modalFrame(title, body, wide = false) {
    return `
      <div class="modal-backdrop" role="dialog" aria-modal="true" aria-label="${escapeHtml(title)}">
        <section class="modal-card ${wide ? "wide" : ""}">
          <div class="modal-head">
            <h2>${escapeHtml(title)}</h2>
            <button class="icon-button" type="button" data-action="close-modal" aria-label="Close">Close</button>
          </div>
          ${body}
        </section>
      </div>
    `;
  }

  function renderIncomeForm(transaction = null) {
    return `
      <form class="form-grid" data-form="${transaction ? "edit-transaction" : "add-income"}">
        ${transaction ? `<input type="hidden" name="id" value="${transaction.id}">` : ""}
        <label class="field">Amount
          <input name="amount" type="number" min="0.01" step="0.01" inputmode="decimal" required value="${transaction ? transaction.amount : ""}">
        </label>
        <label class="field">Date received
          <input name="date" type="date" required value="${transaction ? transaction.date : dateToInput(new Date())}">
        </label>
        <label class="field">Income type
          <select name="incomeType" required>
            ${INCOME_TYPES.map(([value, label]) => `
              <option value="${value}" ${selected((transaction && transaction.incomeType) === value)}>${label}</option>
            `).join("")}
          </select>
        </label>
        <label class="field">Note
          <textarea name="note" placeholder="Optional">${transaction ? escapeHtml(transaction.note || "") : ""}</textarea>
        </label>
        <label class="choice">
          <input type="checkbox" name="repeat" ${checked(transaction && transaction.repeat)}>
          <span>Repeat every week</span>
        </label>
        <div class="button-row">
          <button class="button ghost" type="button" data-action="close-modal">Cancel</button>
          <button class="button primary" type="submit">${transaction ? "Save Changes" : "Save Income"}</button>
        </div>
      </form>
    `;
  }

  function renderExpenseForm(transaction = null) {
    const activeCategories = getActiveCategories();
    return `
      <form class="form-grid" data-form="${transaction ? "edit-transaction" : "add-expense"}">
        ${transaction ? `<input type="hidden" name="id" value="${transaction.id}">` : ""}
        <label class="field">Amount
          <input name="amount" type="number" min="0.01" step="0.01" inputmode="decimal" required value="${transaction ? transaction.amount : ""}">
        </label>
        <label class="field">Category
          <select name="categoryId" required>
            <option value="">Choose category</option>
            ${activeCategories.map((category) => `
              <option value="${category.id}" ${selected((transaction && transaction.categoryId) === category.id)}>${escapeHtml(category.name)}</option>
            `).join("")}
          </select>
        </label>
        <label class="field">Merchant or source
          <input name="merchant" type="text" maxlength="80" value="${transaction ? escapeHtml(transaction.merchant || "") : ""}" placeholder="Tesco">
        </label>
        <label class="field">Date
          <input name="date" type="date" required value="${transaction ? transaction.date : dateToInput(new Date())}">
        </label>
        <label class="field">Payment method
          <select name="paymentMethod" required>
            ${PAYMENT_METHODS.map(([value, label]) => `
              <option value="${value}" ${selected((transaction && transaction.paymentMethod) === value)}>${label}</option>
            `).join("")}
          </select>
        </label>
        <label class="field">Note
          <textarea name="note" placeholder="Optional">${transaction ? escapeHtml(transaction.note || "") : ""}</textarea>
        </label>
        <label class="choice"><input type="checkbox" name="essential" ${checked(transaction && transaction.essential)}><span>Mark as essential</span></label>
        <label class="choice"><input type="checkbox" name="recurring" ${checked(transaction && transaction.recurring)}><span>This is a recurring expense</span></label>
        <div class="button-row">
          <button class="button ghost" type="button" data-action="close-modal">Cancel</button>
          ${transaction ? "" : `<button class="button secondary" type="submit" name="intent" value="another">Save and Add Another</button>`}
          <button class="button primary" type="submit">${transaction ? "Save Changes" : "Save Expense"}</button>
        </div>
      </form>
    `;
  }

  function renderTransferForm(transaction = null) {
    const date = parseDate(transaction ? transaction.date : dateToInput(new Date()));
    const available = availableIncomeForSavings(date, transaction ? transaction.id : "");
    return `
      <form class="form-grid" data-form="${transaction ? "edit-transaction" : "add-transfer"}">
        ${transaction ? `<input type="hidden" name="id" value="${transaction.id}">` : ""}
        <p class="status-note">Available from this pay week: ${formatMoney(available)}</p>
        <label class="field">Amount
          <input name="amount" type="number" min="0.01" max="${available > 0 ? available.toFixed(2) : ""}" step="0.01" inputmode="decimal" required value="${transaction ? transaction.amount : ""}">
        </label>
        <label class="field">Date
          <input name="date" type="date" required value="${transaction ? transaction.date : dateToInput(new Date())}">
        </label>
        <label class="field">Note
          <textarea name="note" placeholder="Optional">${transaction ? escapeHtml(transaction.note || "") : ""}</textarea>
        </label>
        <div class="button-row">
          <button class="button ghost" type="button" data-action="close-modal">Cancel</button>
          <button class="button primary" type="submit">${transaction ? "Save Changes" : "Save Transfer"}</button>
        </div>
      </form>
    `;
  }

  function renderFilterForm() {
    const filters = ui.transactionFilters;
    return `
      <form class="form-grid" data-form="transaction-filter">
        <div class="form-grid two">
          <label class="field">Type
            <select name="type">
              <option value="all" ${selected(filters.type === "all")}>All</option>
              <option value="income" ${selected(filters.type === "income")}>Income</option>
              <option value="expense" ${selected(filters.type === "expense")}>Expense</option>
              <option value="transfer" ${selected(filters.type === "transfer")}>Savings transfer</option>
            </select>
          </label>
          <label class="field">Category
            <select name="category">
              <option value="all" ${selected(filters.category === "all")}>All categories</option>
              ${state.categories.map((category) => `
                <option value="${category.id}" ${selected(filters.category === category.id)}>${escapeHtml(category.name)}</option>
              `).join("")}
            </select>
          </label>
          <label class="field">Payment method
            <select name="paymentMethod">
              <option value="all" ${selected(filters.paymentMethod === "all")}>All methods</option>
              ${PAYMENT_METHODS.map(([value, label]) => `
                <option value="${value}" ${selected(filters.paymentMethod === value)}>${label}</option>
              `).join("")}
            </select>
          </label>
          <label class="field">Date range
            <select name="range">
              <option value="all" ${selected(filters.range === "all")}>All time</option>
              <option value="current-week" ${selected(filters.range === "current-week")}>This week</option>
              <option value="current-month" ${selected(filters.range === "current-month")}>This month</option>
              <option value="last-month" ${selected(filters.range === "last-month")}>Last month</option>
              <option value="custom" ${selected(filters.range === "custom")}>Custom</option>
            </select>
          </label>
          <label class="field">Custom start
            <input name="customStart" type="date" value="${filters.customStart}">
          </label>
          <label class="field">Custom end
            <input name="customEnd" type="date" value="${filters.customEnd}">
          </label>
          <label class="field">Minimum amount
            <input name="minAmount" type="number" min="0" step="0.01" value="${escapeHtml(filters.minAmount)}">
          </label>
          <label class="field">Maximum amount
            <input name="maxAmount" type="number" min="0" step="0.01" value="${escapeHtml(filters.maxAmount)}">
          </label>
        </div>
        <div class="button-row">
          <button class="button ghost" type="button" data-action="clear-filters">Clear Filters</button>
          <button class="button primary" type="submit">Apply Filters</button>
        </div>
      </form>
    `;
  }

  function renderTransactionDetail(id) {
    const transaction = state.transactions.find((item) => item.id === id);
    if (!transaction) return `<p class="muted">Transaction not found.</p>`;

    const rows = [
      ["Amount", formatMoney(transaction.amount)],
      ["Type", transactionTypeLabel(transaction)],
      ["Category", transaction.categoryId ? getCategoryName(transaction.categoryId) : "Not applicable"],
      ["Date", formatDate(parseDate(transaction.date))],
      ["Merchant", transaction.merchant || "Not set"],
      ["Payment method", transaction.paymentMethod ? titleCase(transaction.paymentMethod) : "Not set"],
      ["Note", transaction.note || "No note"],
      ["Created", formatDateTime(transaction.createdAt)]
    ];

    return `
      <div class="list">
        ${rows.map(([label, value]) => `
          <div class="list-row">
            <span class="avatar">${escapeHtml(label.slice(0, 1))}</span>
            <div>
              <p class="list-meta">${escapeHtml(label)}</p>
              <p class="list-title">${escapeHtml(value)}</p>
            </div>
            <span></span>
          </div>
        `).join("")}
      </div>
      <div class="button-row" style="margin-top:16px">
        <button class="button ghost" type="button" data-action="close-modal">Back</button>
        <button class="button secondary" type="button" data-action="edit-transaction" data-id="${transaction.id}">Edit</button>
        <button class="button danger" type="button" data-action="delete-transaction" data-id="${transaction.id}">Delete</button>
      </div>
    `;
  }

  function renderEditTransactionForm(id) {
    const transaction = state.transactions.find((item) => item.id === id);
    if (!transaction) return `<p class="muted">Transaction not found.</p>`;
    if (transaction.type === "income") return renderIncomeForm(transaction);
    if (transaction.type === "transfer") return renderTransferForm(transaction);
    return renderExpenseForm(transaction);
  }

  function renderDeleteConfirm(id) {
    const transaction = state.transactions.find((item) => item.id === id);
    if (!transaction) return `<p class="muted">Transaction not found.</p>`;
    return `
      <p class="muted">Are you sure you want to delete ${escapeHtml(transactionTitle(transaction))} for ${formatMoney(transaction.amount)}?</p>
      <div class="button-row" style="margin-top:16px">
        <button class="button ghost" type="button" data-action="close-modal">Cancel</button>
        <button class="button danger" type="button" data-action="confirm-delete-transaction" data-id="${transaction.id}">Delete</button>
      </div>
    `;
  }

  function renderEditBudgetsForm() {
    return `
      <form class="form-grid" data-form="edit-budgets">
        ${state.categories.map((category) => `
          <div class="panel">
            <div class="panel-header">
              <div>
                <h3>${escapeHtml(category.name)}</h3>
                <p class="muted small">${category.active ? "Active" : "Hidden"}</p>
              </div>
              <label class="choice">
                <input type="checkbox" name="active-${category.id}" ${checked(category.active)}>
                <span>Use category</span>
              </label>
            </div>
            <div class="form-grid two">
              <label class="field">Weekly budget
                <input name="weekly-${category.id}" type="number" min="0" step="0.01" value="${category.weeklyBudget || ""}">
              </label>
              <label class="field">Monthly budget
                <input name="monthly-${category.id}" type="number" min="0" step="0.01" value="${category.monthlyBudget || ""}">
              </label>
            </div>
          </div>
        `).join("")}
        <div class="button-row">
          <button class="button ghost" type="button" data-action="close-modal">Cancel</button>
          <button class="button primary" type="submit">Save Budgets</button>
        </div>
      </form>
    `;
  }

  function renderAddCategoryForm() {
    return `
      <form class="form-grid" data-form="add-category">
        <label class="field">Category name
          <input name="name" type="text" maxlength="32" required placeholder="Childcare">
        </label>
        <div class="form-grid two">
          <label class="field">Weekly budget
            <input name="weeklyBudget" type="number" min="0" step="0.01" placeholder="0.00">
          </label>
          <label class="field">Monthly budget
            <input name="monthlyBudget" type="number" min="0" step="0.01" placeholder="0.00">
          </label>
        </div>
        <div class="button-row">
          <button class="button ghost" type="button" data-action="close-modal">Cancel</button>
          <button class="button primary" type="submit">Save Category</button>
        </div>
      </form>
    `;
  }

  function renderRenameCategoryForm(id) {
    const category = state.categories.find((item) => item.id === id);
    if (!category) return `<p class="muted">Category not found.</p>`;
    return `
      <form class="form-grid" data-form="rename-category">
        <input type="hidden" name="id" value="${category.id}">
        <label class="field">Category name
          <input name="name" type="text" maxlength="32" required value="${escapeHtml(category.name)}">
        </label>
        <div class="button-row">
          <button class="button ghost" type="button" data-action="close-modal">Cancel</button>
          <button class="button primary" type="submit">Save Name</button>
        </div>
      </form>
    `;
  }

  function renderDeleteCategoryConfirm(id) {
    const category = state.categories.find((item) => item.id === id);
    if (!category) return `<p class="muted">Category not found.</p>`;
    const used = state.transactions.some((transaction) => transaction.categoryId === id);
    return `
      <p class="muted">${used
        ? "This category has transactions. Deleting it will hide it from new expense forms and keep history intact."
        : "This category has no transactions and can be removed."}</p>
      <div class="button-row" style="margin-top:16px">
        <button class="button ghost" type="button" data-action="close-modal">Cancel</button>
        <button class="button danger" type="button" data-action="confirm-delete-category" data-id="${category.id}">Delete Category</button>
      </div>
    `;
  }

  function renderComparePeriods() {
    const current = getReportRange();
    const previous = getPreviousRange(current);
    const currentTotals = computeTotals(current);
    const previousTotals = computeTotals(previous);
    return `
      <div class="grid two">
        <div class="panel">
          <h3>Current period</h3>
          <p class="muted small">${formatDate(current.start)} to ${formatDate(current.end)}</p>
          <div class="grid" style="margin-top:12px">
            ${metricCard("Income", currentTotals.income, "Current")}
            ${metricCard("Expenses", currentTotals.expenses, "Current")}
            ${metricCard("Balance", currentTotals.balance, "Current", true)}
          </div>
        </div>
        <div class="panel">
          <h3>Previous period</h3>
          <p class="muted small">${formatDate(previous.start)} to ${formatDate(previous.end)}</p>
          <div class="grid" style="margin-top:12px">
            ${metricCard("Income", previousTotals.income, diffLabel(currentTotals.income, previousTotals.income))}
            ${metricCard("Expenses", previousTotals.expenses, diffLabel(currentTotals.expenses, previousTotals.expenses))}
            ${metricCard("Balance", previousTotals.balance, diffLabel(currentTotals.balance, previousTotals.balance), true)}
          </div>
        </div>
      </div>
    `;
  }

  function renderDetailedBreakdown() {
    const range = getReportRange();
    const totals = computeTotals(range);
    const entries = Object.entries(totals.categoryTotals)
      .map(([categoryId, amount]) => ({ categoryId, amount }))
      .sort((a, b) => b.amount - a.amount);

    if (!entries.length) {
      return renderEmptyState("No category spending yet", "Income and savings are tracked separately from ordinary spending.", "");
    }

    return `
      <div class="list">
        ${entries.map(({ categoryId, amount }) => {
          const categoryTransactions = totals.transactions
            .filter((transaction) => transaction.type === "expense" && transaction.categoryId === categoryId)
            .slice(0, 5);
          return `
            <div class="panel">
              <div class="panel-header">
                <div>
                  <h3>${escapeHtml(getCategoryName(categoryId))}</h3>
                  <p class="muted small">${formatMoney(amount)} total</p>
                </div>
              </div>
              ${renderTransactionList(categoryTransactions)}
            </div>
          `;
        }).join("")}
      </div>
    `;
  }

  function renderToast() {
    return ui.toast ? `<div class="toast" role="status">${escapeHtml(ui.toast)}</div>` : "";
  }

  function handleClick(event) {
    const target = event.target.closest("[data-action]");
    if (!target) return;

    const action = target.dataset.action;
    const id = target.dataset.id;
    event.preventDefault();

    switch (action) {
      case "start-onboarding":
        window.location.href = "login.html#signup";
        break;
      case "go-login":
        window.location.href = "login.html";
        break;
      case "go-account":
        ui.onboardingStep = "account";
        render();
        break;
      case "forgot-password":
        showToast("Password reset links can be connected once email auth is live.");
        break;
      case "toggle-password":
        togglePasswordVisibility(target);
        break;
      case "back-onboarding":
        moveOnboardingBack();
        break;
      case "show-custom-category":
        ui.showCustomCategory = true;
        render();
        break;
      case "add-onboarding-category":
        addOnboardingCategory();
        break;
      case "skip-budget":
        completeSetup();
        break;
      case "set-tab":
        ui.tab = target.dataset.tab;
        ui.modal = null;
        render();
        break;
      case "set-home-period":
        ui.homePeriod = target.dataset.period;
        render();
        break;
      case "open-add-choice":
        ui.modal = { type: "add-choice" };
        render();
        break;
      case "open-income-form":
        ui.modal = { type: "income-form" };
        render();
        break;
      case "open-expense-form":
        ui.modal = { type: "expense-form" };
        render();
        break;
      case "open-transfer-form":
        ui.modal = { type: "transfer-form" };
        render();
        break;
      case "close-modal":
        ui.modal = null;
        render();
        break;
      case "view-transactions":
        ui.tab = "transactions";
        ui.transactionTab = "all";
        render();
        break;
      case "set-transaction-tab":
        ui.transactionTab = target.dataset.tab;
        render();
        break;
      case "open-filter":
        ui.modal = { type: "filter" };
        render();
        break;
      case "clear-filters":
        ui.transactionFilters = {
          type: "all",
          category: "all",
          paymentMethod: "all",
          range: "all",
          customStart: dateToInput(getMonthRange(new Date()).start),
          customEnd: dateToInput(new Date()),
          minAmount: "",
          maxAmount: ""
        };
        ui.transactionSearch = "";
        ui.modal = null;
        render();
        break;
      case "transaction-detail":
        ui.modal = { type: "transaction-detail", id };
        render();
        break;
      case "edit-transaction":
        ui.modal = { type: "edit-transaction", id };
        render();
        break;
      case "delete-transaction":
        ui.modal = { type: "confirm-delete", id };
        render();
        break;
      case "confirm-delete-transaction":
        deleteTransaction(id);
        break;
      case "set-budget-view":
        ui.budgetView = target.dataset.view;
        render();
        break;
      case "open-edit-budgets":
        ui.modal = { type: "edit-budgets" };
        render();
        break;
      case "open-add-category":
        ui.modal = { type: "add-category" };
        render();
        break;
      case "set-report-view":
        ui.reportView = target.dataset.view;
        render();
        break;
      case "go-reports-archive":
        ui.tab = "reports";
        ui.reportRange = "archive-month";
        ui.reportMonth = dateToMonthInput(new Date());
        render();
        break;
      case "download-report":
        exportMonthlyReport();
        break;
      case "compare-periods":
        ui.modal = { type: "compare" };
        render();
        break;
      case "view-breakdown":
        ui.modal = { type: "breakdown" };
        render();
        break;
      case "rename-category":
        ui.modal = { type: "rename-category", id };
        render();
        break;
      case "delete-category":
        ui.modal = { type: "delete-category", id };
        render();
        break;
      case "confirm-delete-category":
        deleteCategory(id);
        break;
      case "move-category":
        moveCategory(id, Number(target.dataset.dir));
        break;
      case "export-transactions":
        exportTransactions();
        break;
      case "export-budgets":
        exportBudgets();
        break;
      case "export-monthly-report":
        exportMonthlyReport();
        break;
      case "logout":
        if (auth && auth.clearSession) auth.clearSession();
        window.location.href = "login.html";
        break;
      case "reset-app":
        ui.modal = { type: "reset" };
        render();
        break;
      case "confirm-reset":
        resetAppData();
        break;
      default:
        break;
    }
  }

  async function handleSubmit(event) {
    const form = event.target.closest("form");
    if (!form || !form.dataset.form) return;
    event.preventDefault();
    const formData = new FormData(form);

    switch (form.dataset.form) {
      case "create-account":
        await createAccount(formData);
        break;
      case "login":
        await login(formData);
        break;
      case "currency":
        state.user.currency = formData.get("currency");
        saveState();
        ui.onboardingStep = "income";
        render();
        break;
      case "income-setup":
        state.user.payFrequency = formData.get("payFrequency");
        state.user.weeklyIncome = parseAmount(formData.get("weeklyIncome"));
        state.user.payday = Number(formData.get("payday"));
        state.user.variableIncome = formData.get("variableIncome") === "on";
        saveState();
        ui.onboardingStep = "planning";
        render();
        break;
      case "planning":
        state.user.planningMode = formData.get("planningMode");
        saveState();
        ui.onboardingStep = "categories";
        render();
        break;
      case "category-setup":
        saveCategorySetup(formData);
        break;
      case "budget-setup":
        saveBudgetSetup(formData);
        completeSetup();
        break;
      case "add-income":
        addIncome(formData);
        break;
      case "add-expense":
        addExpense(formData, event.submitter && event.submitter.value === "another");
        break;
      case "add-transfer":
        addTransfer(formData);
        break;
      case "edit-transaction":
        updateTransaction(formData);
        break;
      case "transaction-filter":
        applyTransactionFilters(formData);
        break;
      case "edit-budgets":
        saveAllBudgets(formData);
        break;
      case "add-category":
        addCategoryFromForm(formData);
        break;
      case "rename-category":
        renameCategory(formData);
        break;
      case "settings-profile":
        state.user.name = String(formData.get("name") || "").trim();
        state.user.email = String(formData.get("email") || "").trim();
        saveState();
        showToast("Profile saved.");
        break;
      case "settings-currency":
        state.user.currency = formData.get("currency");
        saveState();
        showToast("Currency saved.");
        break;
      case "settings-income":
        state.user.payFrequency = formData.get("payFrequency");
        state.user.payday = Number(formData.get("payday"));
        state.user.weeklyIncome = parseAmount(formData.get("weeklyIncome"));
        saveState();
        showToast("Income settings saved.");
        break;
      case "settings-notifications":
        Object.keys(state.settings.notifications).forEach((key) => {
          state.settings.notifications[key] = formData.get(key) === "on";
        });
        saveState();
        showToast("Notifications saved.");
        break;
      case "settings-security":
        state.settings.security.pin = formData.get("pin") === "on";
        state.settings.security.biometric = formData.get("biometric") === "on";
        saveState();
        showToast("Security settings saved.");
        break;
      default:
        break;
    }
  }

  function handleChange(event) {
    const target = event.target;
    if (target.name === "reportRange") {
      ui.reportRange = target.value;
      if (ui.reportRange === "archive-month" && !ui.reportMonth) {
        ui.reportMonth = dateToMonthInput(new Date());
      }
      render();
    }
    if (target.name === "reportMonth") {
      ui.reportMonth = target.value;
      render();
    }
    if (target.name === "reportCustomStart") {
      ui.reportCustomStart = target.value;
      render();
    }
    if (target.name === "reportCustomEnd") {
      ui.reportCustomEnd = target.value;
      render();
    }
  }

  function handleInput(event) {
    const target = event.target;
    if (target.name === "transactionSearch") {
      ui.transactionSearch = target.value;
      const results = document.querySelector("#transactionResults");
      if (results) results.innerHTML = renderTransactionResults();
    }
  }

  function togglePasswordVisibility(button) {
    const shell = button.closest(".input-shell");
    const input = shell ? shell.querySelector("input") : null;
    const icon = button.querySelector(".material-symbols-outlined");
    if (!input) return;

    const isVisible = input.type === "text";
    input.type = isVisible ? "password" : "text";
    button.setAttribute("aria-label", isVisible ? "Show password" : "Hide password");
    if (icon) icon.textContent = isVisible ? "visibility" : "visibility_off";
    input.focus();
  }

  async function createAccount(formData) {
    const email = String(formData.get("email") || "").trim();
    const password = String(formData.get("password") || "");
    if (!email || !email.includes("@") || password.length < 6) {
      showToast("Enter a valid email and a password with at least 6 characters.");
      return;
    }

    try {
      const session = auth && auth.registerLocalAccount
        ? await auth.registerLocalAccount(email, password)
        : { id: `account:${email.toLowerCase()}`, email, name: email.split("@")[0], provider: "email" };
      activateSession(session);
    } catch (error) {
      showToast(error.message || "Could not create that account.");
      return;
    }

    state.user.email = state.user.email || email;
    state.user.name = state.user.name || email.split("@")[0];
    state.user.authProvider = "email";
    ui.signedOut = false;
    ui.onboardingStep = "currency";
    saveState();
    render();
  }

  async function login(formData) {
    const email = String(formData.get("email") || "").trim();
    const password = String(formData.get("password") || "");
    if (!email || !email.includes("@")) {
      showToast("Enter a valid email address.");
      return;
    }

    if (password.length < 6) {
      showToast("Password must be at least 6 characters.");
      return;
    }

    try {
      const session = auth && auth.verifyLocalAccount
        ? await auth.verifyLocalAccount(email, password)
        : { id: `account:${email.toLowerCase()}`, email, name: email.split("@")[0], provider: "email" };
      activateSession(session);
    } catch (error) {
      showToast(error.message || "Could not sign in.");
      return;
    }

    state.user.email = state.user.email || email;
    state.user.name = state.user.name || email.split("@")[0];
    state.user.authProvider = "email";

    if (state.user.setupComplete) {
      ui.signedOut = false;
      ui.tab = "home";
      saveState();
      showToast("Welcome back.");
      return;
    }

    ui.signedOut = false;
    ui.onboardingStep = "currency";
    saveState();
    render();
  }

  function activateSession(session) {
    authSession = auth && auth.setSession ? auth.setSession(session) : session;
    const nextState = loadState();
    replaceState(nextState);
    if (financeDb) {
      readStateFromDb().then((saved) => {
        if (saved) {
          replaceState(normalizeSavedState(saved));
          render();
        }
      });
    }
  }

  function moveOnboardingBack() {
    const order = ["welcome", "account", "currency", "income", "planning", "categories", "budget"];
    if (ui.onboardingStep === "login") {
      ui.onboardingStep = "welcome";
    } else {
      const index = order.indexOf(ui.onboardingStep);
      ui.onboardingStep = order[Math.max(0, index - 1)];
    }
    render();
  }

  function addOnboardingCategory() {
    const input = document.querySelector("#onboardingCategoryName");
    const name = input ? input.value.trim() : "";
    if (!name) {
      showToast("Add a category name.");
      return;
    }
    addCategory(name, 0, 0);
    ui.showCustomCategory = false;
    saveState();
    showToast("Category added.");
  }

  function saveCategorySetup(formData) {
    const selectedIds = new Set(formData.getAll("categories"));
    if (!selectedIds.size) {
      showToast("Choose at least one category.");
      return;
    }
    state.categories.forEach((category) => {
      category.active = selectedIds.has(category.id);
    });
    saveState();
    ui.onboardingStep = "budget";
    render();
  }

  function saveBudgetSetup(formData) {
    state.categories.forEach((category) => {
      const weekly = parseAmount(formData.get(`weekly-${category.id}`));
      const monthly = parseAmount(formData.get(`monthly-${category.id}`));
      category.weeklyBudget = weekly;
      category.monthlyBudget = monthly || (weekly ? weekly * 4 : 0);
    });
    saveState();
  }

  function completeSetup() {
    state.user.setupComplete = true;
    ui.signedOut = false;
    ui.tab = "home";
    ui.modal = null;
    saveState();
    showToast("Setup complete.");
  }

  function addIncome(formData) {
    const amount = parseAmount(formData.get("amount"));
    if (amount <= 0) {
      showToast("Income amount must be greater than zero.");
      return;
    }
    state.transactions.unshift({
      id: createId("tx"),
      type: "income",
      amount,
      date: String(formData.get("date")),
      incomeType: String(formData.get("incomeType")),
      note: String(formData.get("note") || "").trim(),
      repeat: formData.get("repeat") === "on",
      createdAt: new Date().toISOString()
    });
    saveState();
    ui.modal = null;
    ui.tab = "home";
    showToast("Income added successfully.");
  }

  function addExpense(formData, addAnother = false) {
    const amount = parseAmount(formData.get("amount"));
    const categoryId = String(formData.get("categoryId") || "");
    if (amount <= 0) {
      showToast("Expense amount must be greater than zero.");
      return;
    }
    if (!categoryId) {
      showToast("Choose a category.");
      return;
    }

    const transactionDate = parseDate(String(formData.get("date")));
    const before = categoryBudgetPercent(categoryId, "monthly", getMonthRange(transactionDate));
    state.transactions.unshift({
      id: createId("tx"),
      type: "expense",
      amount,
      categoryId,
      merchant: String(formData.get("merchant") || "").trim(),
      date: String(formData.get("date")),
      paymentMethod: String(formData.get("paymentMethod")),
      note: String(formData.get("note") || "").trim(),
      essential: formData.get("essential") === "on",
      recurring: formData.get("recurring") === "on",
      createdAt: new Date().toISOString()
    });

    saveState();

    const after = categoryBudgetPercent(categoryId, "monthly", getMonthRange(transactionDate));
    const thresholdMessage = budgetThresholdMessage(categoryId, before, after);

    if (addAnother) {
      ui.modal = { type: "expense-form" };
      showToast(thresholdMessage || "Expense saved. Add another one.");
    } else {
      ui.modal = null;
      ui.tab = "home";
      showToast(thresholdMessage || "Expense saved.");
    }
  }

  function addTransfer(formData) {
    const amount = parseAmount(formData.get("amount"));
    const date = parseDate(String(formData.get("date")));
    const available = availableIncomeForSavings(date);
    if (amount <= 0) {
      showToast("Transfer amount must be greater than zero.");
      return;
    }
    if (amount > available) {
      showToast(`You only have ${formatMoney(available)} available from income for this pay week.`);
      return;
    }
    state.transactions.unshift({
      id: createId("tx"),
      type: "transfer",
      amount,
      date: dateToInput(date),
      note: String(formData.get("note") || "").trim(),
      destination: "Savings",
      source: "income",
      createdAt: new Date().toISOString()
    });
    saveState();
    ui.modal = null;
    ui.tab = "home";
    showToast("Savings transfer saved.");
  }

  function updateTransaction(formData) {
    const id = String(formData.get("id"));
    const index = state.transactions.findIndex((item) => item.id === id);
    if (index < 0) {
      showToast("Transaction not found.");
      return;
    }

    const existing = state.transactions[index];
    const amount = parseAmount(formData.get("amount"));
    if (amount <= 0) {
      showToast("Amount must be greater than zero.");
      return;
    }

    if (existing.type === "income") {
      state.transactions[index] = {
        ...existing,
        amount,
        date: String(formData.get("date")),
        incomeType: String(formData.get("incomeType")),
        note: String(formData.get("note") || "").trim(),
        repeat: formData.get("repeat") === "on"
      };
    } else if (existing.type === "transfer") {
      const date = parseDate(String(formData.get("date")));
      const available = availableIncomeForSavings(date, id);
      if (amount > available) {
        showToast(`You only have ${formatMoney(available)} available from income for this pay week.`);
        return;
      }
      state.transactions[index] = {
        ...existing,
        amount,
        date: dateToInput(date),
        note: String(formData.get("note") || "").trim(),
        source: "income",
        destination: "Savings"
      };
    } else {
      const categoryId = String(formData.get("categoryId") || "");
      if (!categoryId) {
        showToast("Choose a category.");
        return;
      }
      state.transactions[index] = {
        ...existing,
        amount,
        categoryId,
        merchant: String(formData.get("merchant") || "").trim(),
        date: String(formData.get("date")),
        paymentMethod: String(formData.get("paymentMethod")),
        note: String(formData.get("note") || "").trim(),
        essential: formData.get("essential") === "on",
        recurring: formData.get("recurring") === "on"
      };
    }

    saveState();
    ui.modal = null;
    showToast("Transaction updated.");
  }

  function deleteTransaction(id) {
    state.transactions = state.transactions.filter((transaction) => transaction.id !== id);
    saveState();
    ui.modal = null;
    showToast("Transaction deleted.");
  }

  function applyTransactionFilters(formData) {
    ui.transactionFilters = {
      type: String(formData.get("type")),
      category: String(formData.get("category")),
      paymentMethod: String(formData.get("paymentMethod")),
      range: String(formData.get("range")),
      customStart: String(formData.get("customStart")),
      customEnd: String(formData.get("customEnd")),
      minAmount: String(formData.get("minAmount") || ""),
      maxAmount: String(formData.get("maxAmount") || "")
    };
    ui.modal = null;
    render();
  }

  function saveAllBudgets(formData) {
    state.categories.forEach((category) => {
      category.active = formData.get(`active-${category.id}`) === "on";
      category.weeklyBudget = parseAmount(formData.get(`weekly-${category.id}`));
      category.monthlyBudget = parseAmount(formData.get(`monthly-${category.id}`));
      if (!category.monthlyBudget && category.weeklyBudget) category.monthlyBudget = category.weeklyBudget * 4;
    });
    saveState();
    ui.modal = null;
    showToast("Budgets saved.");
  }

  function addCategoryFromForm(formData) {
    const name = String(formData.get("name") || "").trim();
    if (!name) {
      showToast("Add a category name.");
      return;
    }
    addCategory(name, parseAmount(formData.get("weeklyBudget")), parseAmount(formData.get("monthlyBudget")));
    saveState();
    ui.modal = null;
    showToast("Category added.");
  }

  function renameCategory(formData) {
    const id = String(formData.get("id"));
    const category = state.categories.find((item) => item.id === id);
    const name = String(formData.get("name") || "").trim();
    if (!category || !name) {
      showToast("Category name is required.");
      return;
    }
    category.name = name;
    saveState();
    ui.modal = null;
    showToast("Category renamed.");
  }

  function deleteCategory(id) {
    const used = state.transactions.some((transaction) => transaction.categoryId === id);
    if (used) {
      const category = state.categories.find((item) => item.id === id);
      if (category) category.active = false;
    } else {
      state.categories = state.categories.filter((category) => category.id !== id);
    }
    saveState();
    ui.modal = null;
    showToast("Category updated.");
  }

  function moveCategory(id, direction) {
    const index = state.categories.findIndex((category) => category.id === id);
    const nextIndex = index + direction;
    if (index < 0 || nextIndex < 0 || nextIndex >= state.categories.length) return;
    const [category] = state.categories.splice(index, 1);
    state.categories.splice(nextIndex, 0, category);
    saveState();
    render();
  }

  function addCategory(name, weeklyBudget, monthlyBudget) {
    const base = slugify(name);
    let id = base;
    let counter = 2;
    while (state.categories.some((category) => category.id === id)) {
      id = `${base}-${counter}`;
      counter += 1;
    }
    state.categories.push({
      id,
      name,
      active: true,
      weeklyBudget,
      monthlyBudget: monthlyBudget || (weeklyBudget ? weeklyBudget * 4 : 0)
    });
  }

  function resetAppData() {
    localStorage.removeItem(getStateStorageKey());
    deleteStateFromDb();
    replaceState(defaultState());
    ui.signedOut = false;
    ui.onboardingStep = "welcome";
    ui.tab = "home";
    ui.modal = null;
    showToast("App data reset.");
  }

  function exportTransactions() {
    const rows = [
      ["id", "type", "amount", "date", "category", "income_type", "merchant", "payment_method", "note", "created_at"],
      ...state.transactions.map((transaction) => [
        transaction.id,
        transaction.type,
        transaction.amount,
        transaction.date,
        transaction.categoryId ? getCategoryName(transaction.categoryId) : "",
        transaction.incomeType || "",
        transaction.merchant || "",
        transaction.paymentMethod || "",
        transaction.note || "",
        transaction.createdAt || ""
      ])
    ];
    downloadCsv("transactions.csv", rows);
  }

  function exportBudgets() {
    const rows = [
      ["category", "active", "weekly_budget", "monthly_budget"],
      ...state.categories.map((category) => [
        category.name,
        category.active ? "yes" : "no",
        category.weeklyBudget,
        category.monthlyBudget
      ])
    ];
    downloadCsv("budgets.csv", rows);
  }

  function exportMonthlyReport() {
    const range = getReportRange();
    const totals = computeTotals(range);
    const rows = [
      ["report_start", dateToInput(range.start)],
      ["report_end", dateToInput(range.end)],
      ["total_income", totals.income],
      ["total_expenses", totals.expenses],
      ["savings_transfers", totals.savings],
      ["net_balance", totals.balance],
      [],
      ["category", "spent"],
      ...Object.entries(totals.categoryTotals).map(([categoryId, amount]) => [getCategoryName(categoryId), amount])
    ];
    downloadCsv("monthly-report.csv", rows);
  }

  function downloadCsv(filename, rows) {
    const csv = rows
      .map((row) => row.map((cell) => csvCell(cell)).join(","))
      .join("\r\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    showToast("CSV exported.");
  }

  function csvCell(value) {
    const text = value == null ? "" : String(value);
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  }

  function renderTransactionList(transactions) {
    return transactions.map((transaction) => `
      <button class="list-row clickable" type="button" data-action="transaction-detail" data-id="${transaction.id}">
        <span class="avatar material-symbols-outlined">${transactionIcon(transaction)}</span>
        <span>
          <span class="list-title">${escapeHtml(transactionTitle(transaction))}</span>
          <span class="list-meta">${escapeHtml(transactionSubtitle(transaction))}</span>
        </span>
        <span class="amount ${transaction.type}">${transaction.type === "income" ? "+" : "-"}${formatMoney(transaction.amount)}</span>
      </button>
    `).join("");
  }

  function renderBudgetStatus(kind, range, title) {
    const categories = getActiveCategories()
      .map((category) => {
        const budget = getCategoryBudget(category, kind);
        const spent = categorySpent(category.id, range);
        return { category, budget, spent, percent: budget ? (spent / budget) * 100 : 0 };
      })
      .filter((item) => item.budget > 0)
      .sort((a, b) => b.percent - a.percent)
      .slice(0, 4);

    if (!categories.length) {
      return `
        <div class="panel">
          <div class="panel-header"><h2>${escapeHtml(title)}</h2></div>
          ${renderEmptyState("No budget set", "Add limits from the Budget tab.", `
            <button class="button secondary" type="button" data-action="open-edit-budgets">Set Budget</button>
          `)}
        </div>
      `;
    }

    return `
      <div class="panel">
        <div class="panel-header"><h2>${escapeHtml(title)}</h2></div>
        <div class="grid">
          ${categories.map((item) => renderBudgetProgress(item.category.name, item.spent, item.budget, item.percent)).join("")}
        </div>
      </div>
    `;
  }

  function renderBudgetCategory(category, kind, range) {
    const budget = getCategoryBudget(category, kind);
    const spent = categorySpent(category.id, range);
    const remaining = budget - spent;
    const percent = budget ? (spent / budget) * 100 : 0;
    return `
      <article class="budget-card">
        <span class="budget-icon material-symbols-outlined">${categoryIcon(category.name)}</span>
        <div class="budget-card-main">
          <div class="section-row">
            <div>
              <h3>${escapeHtml(category.name)}</h3>
              <p>${categoryDescription(category.name)}</p>
            </div>
            <div class="budget-amount">
              <strong>${remaining >= 0 ? formatMoney(remaining) : formatMoney(Math.abs(remaining))} ${remaining >= 0 ? "left" : "over"}</strong>
              <small>of ${formatMoney(budget)}</small>
            </div>
          </div>
          <div class="progress ${percent >= 100 ? "danger" : ""}" style="--value:${Math.min(100, percent).toFixed(0)}%"><span></span></div>
        </div>
      </article>
    `;
  }

  function renderBudgetProgress(label, spent, budget, percent) {
    const statusClass = percent >= 100 ? "danger" : percent >= 80 ? "warning" : "";
    return `
      <div class="progress-wrap">
        <div class="progress-head">
          <span>${escapeHtml(label)}</span>
          <span>${formatMoney(spent)} / ${formatMoney(budget)}</span>
        </div>
        <div class="progress ${statusClass}" style="--value:${Math.min(100, percent).toFixed(0)}%">
          <span></span>
        </div>
      </div>
    `;
  }

  function renderEmptyState(title, message, actions) {
    return `
      <div class="empty-state">
        <h3>${escapeHtml(title)}</h3>
        <p>${escapeHtml(message)}</p>
        ${actions ? `<div class="button-row">${actions}</div>` : ""}
      </div>
    `;
  }

  function renderCategoryChart(categoryTotals, expenseTotal) {
    const entries = Object.entries(categoryTotals)
      .map(([categoryId, amount]) => ({ categoryId, amount }))
      .sort((a, b) => b.amount - a.amount);

    if (!entries.length) {
      return renderEmptyState("No category spending", "Expenses will appear here as soon as you add them.", "");
    }

    return `
      <div class="report-chart">
        ${entries.map(({ categoryId, amount }) => {
          const percent = expenseTotal ? (amount / expenseTotal) * 100 : 0;
          return `
            <div class="bar-row">
              <strong>${escapeHtml(getCategoryName(categoryId))}</strong>
              <div class="chart-bar" style="--value:${Math.max(2, percent).toFixed(0)}%"><span></span></div>
              <span class="amount">${formatMoney(amount)} - ${percent.toFixed(0)}%</span>
            </div>
          `;
        }).join("")}
      </div>
    `;
  }

  function renderWeeklyComparison() {
    const weeks = getRecentWeeks(6);
    const data = weeks.map((range) => ({ range, totals: computeTotals(range) }));
    const max = Math.max(1, ...data.flatMap((item) => [item.totals.income, item.totals.expenses]));
    return `
      <div>
        <h3>Weekly income vs expenses</h3>
        <div class="report-chart" style="margin-top:12px">
          ${data.map((item) => `
            <div>
              <div class="progress-head">
                <span>${formatDate(item.range.start)}</span>
                <span>${formatMoney(item.totals.income)} in - ${formatMoney(item.totals.expenses)} out</span>
              </div>
              <div class="chart-bar" style="--value:${((item.totals.income / max) * 100).toFixed(0)}%"><span></span></div>
              <div class="chart-bar" style="--value:${((item.totals.expenses / max) * 100).toFixed(0)}%; margin-top:6px"><span style="background:var(--danger)"></span></div>
            </div>
          `).join("")}
        </div>
      </div>
    `;
  }

  function renderMonthlyTrend() {
    const months = getRecentMonths(6);
    const data = months.map((range) => ({ range, balance: computeTotals(range).balance }));
    const values = data.map((item) => item.balance);
    const max = Math.max(...values, 1);
    const min = Math.min(...values, 0);
    const spread = Math.max(1, max - min);
    const pointList = data.map((item, index) => {
      const x = 36 + index * (328 / Math.max(1, data.length - 1));
      const y = 174 - ((item.balance - min) / spread) * 132;
      return [x, y];
    });
    const points = pointList.map(([x, y]) => `${x},${y}`).join(" ");

    return `
      <div>
        <h3>Monthly balance trend</h3>
        <svg class="trend-svg" viewBox="0 0 400 220" role="img" aria-label="Six month balance trend">
          <line x1="36" y1="176" x2="364" y2="176" stroke="#dce6de" stroke-width="2"></line>
          <polyline points="${points}" fill="none" stroke="#147a5a" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"></polyline>
          ${pointList.map(([x, y]) => `<circle cx="${x}" cy="${y}" r="5" fill="#d4a017"></circle>`).join("")}
        </svg>
      </div>
    `;
  }

  function renderSettingToggle(key, label) {
    return `
      <label class="choice">
        <input type="checkbox" name="${key}" ${checked(state.settings.notifications[key])}>
        <span>${escapeHtml(label)}</span>
      </label>
    `;
  }

  function dashboardMetric(label, value, icon, detail, tone) {
    return `
      <article class="dash-card ${tone || ""}">
        <div>
          <p class="metric-label">${escapeHtml(label)}</p>
          <p class="dash-value">${typeof value === "number" ? formatMoney(value) : escapeHtml(String(value))}</p>
        </div>
        <span class="material-symbols-outlined dash-icon">${icon}</span>
        <p>${escapeHtml(detail)}</p>
      </article>
    `;
  }

  function miniStat(label, value) {
    return `
      <div class="status-note">
        <p class="metric-label">${escapeHtml(label)}</p>
        <p class="list-title">${formatMoney(value)}</p>
      </div>
    `;
  }

  function groupTransactionsByDay(transactions) {
    const map = new Map();
    transactions.forEach((transaction) => {
      const key = transaction.date;
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(transaction);
    });
    return Array.from(map.entries()).map(([date, items]) => ({
      label: dateGroupLabel(parseDate(date)),
      items
    }));
  }

  function dateGroupLabel(date) {
    const today = startOfDay(new Date());
    const yesterday = addDays(today, -1);
    if (+startOfDay(date) === +today) return "Today";
    if (+startOfDay(date) === +yesterday) return "Yesterday";
    return new Intl.DateTimeFormat("en-GB", {
      weekday: "long",
      day: "numeric",
      month: "short"
    }).format(date);
  }

  function categoryIcon(name) {
    const value = String(name || "").toLowerCase();
    if (value.includes("food") || value.includes("dining")) return "restaurant";
    if (value.includes("transport")) return "directions_car";
    if (value.includes("rent") || value.includes("housing")) return "home";
    if (value.includes("bill")) return "receipt_long";
    if (value.includes("shopping")) return "shopping_bag";
    if (value.includes("saving")) return "savings";
    if (value.includes("entertainment")) return "theater_comedy";
    if (value.includes("health")) return "favorite";
    if (value.includes("family")) return "diversity_1";
    return "wallet";
  }

  function categoryDescription(name) {
    const value = String(name || "").toLowerCase();
    if (value.includes("food") || value.includes("dining")) return "Groceries and dining";
    if (value.includes("transport")) return "Fuel and public transit";
    if (value.includes("rent") || value.includes("housing")) return "Home and housing";
    if (value.includes("bill")) return "Utilities and subscriptions";
    if (value.includes("shopping")) return "Clothes and essentials";
    if (value.includes("saving")) return "Transfers and goals";
    if (value.includes("entertainment")) return "Movies and events";
    if (value.includes("health")) return "Care and wellbeing";
    if (value.includes("family")) return "Family support";
    return "General spending";
  }

  function metricCard(label, value, foot, primary = false) {
    const renderedValue = typeof value === "number" ? formatMoney(value) : escapeHtml(String(value));
    return `
      <article class="metric-card ${primary ? "primary" : ""}">
        <p class="metric-label">${escapeHtml(label)}</p>
        <p class="metric-value">${renderedValue}</p>
        <p class="metric-foot">${escapeHtml(String(foot || ""))}</p>
      </article>
    `;
  }

  function getFilteredTransactions() {
    const filters = ui.transactionFilters;
    let transactions = [...state.transactions];

    if (ui.transactionTab === "income") {
      transactions = transactions.filter((transaction) => transaction.type === "income");
    }
    if (ui.transactionTab === "expenses") {
      transactions = transactions.filter((transaction) => transaction.type === "expense");
    }

    if (filters.type !== "all") {
      transactions = transactions.filter((transaction) => transaction.type === filters.type);
    }
    if (filters.category !== "all") {
      transactions = transactions.filter((transaction) => transaction.categoryId === filters.category);
    }
    if (filters.paymentMethod !== "all") {
      transactions = transactions.filter((transaction) => transaction.paymentMethod === filters.paymentMethod);
    }

    const range = getTransactionFilterRange(filters);
    if (range) {
      transactions = transactions.filter((transaction) => isDateInRange(parseDate(transaction.date), range));
    }

    const minAmount = parseAmount(filters.minAmount);
    const maxAmount = parseAmount(filters.maxAmount);
    if (minAmount > 0) transactions = transactions.filter((transaction) => transaction.amount >= minAmount);
    if (maxAmount > 0) transactions = transactions.filter((transaction) => transaction.amount <= maxAmount);

    const query = ui.transactionSearch.trim().toLowerCase();
    if (query) {
      transactions = transactions.filter((transaction) => [
        transactionTitle(transaction),
        transactionSubtitle(transaction),
        transaction.note,
        transaction.merchant,
        transaction.paymentMethod,
        transaction.incomeType
      ].join(" ").toLowerCase().includes(query));
    }

    return transactions.sort(sortTransactionsDesc);
  }

  function getTransactionFilterRange(filters) {
    switch (filters.range) {
      case "current-week":
        return getWeekRange(new Date());
      case "current-month":
        return getMonthRange(new Date());
      case "last-month":
        return getLastMonthRange(new Date());
      case "custom":
        return {
          start: parseDate(filters.customStart),
          end: parseDate(filters.customEnd)
        };
      default:
        return null;
    }
  }

  function computeTotals(range) {
    const transactions = getTransactionsInRange(range);
    const income = sum(transactions.filter((transaction) => transaction.type === "income"), "amount");
    const expenses = sum(transactions.filter((transaction) => transaction.type === "expense"), "amount");
    const savings = sum(transactions.filter((transaction) => transaction.type === "transfer"), "amount");
    const categoryTotals = {};

    transactions
      .filter((transaction) => transaction.type === "expense")
      .forEach((transaction) => {
        categoryTotals[transaction.categoryId] = (categoryTotals[transaction.categoryId] || 0) + transaction.amount;
      });

    const topCategoryEntry = Object.entries(categoryTotals).sort((a, b) => b[1] - a[1])[0];

    return {
      transactions,
      income,
      expenses,
      savings,
      balance: income - expenses - savings,
      categoryTotals,
      topCategory: topCategoryEntry ? getCategoryName(topCategoryEntry[0]) : ""
    };
  }

  function getTransactionsInRange(range) {
    return state.transactions
      .filter((transaction) => isDateInRange(parseDate(transaction.date), range))
      .sort(sortTransactionsDesc);
  }

  function categorySpent(categoryId, range) {
    return sum(getTransactionsInRange(range).filter((transaction) => transaction.type === "expense" && transaction.categoryId === categoryId), "amount");
  }

  function availableIncomeForSavings(date, excludeId = "") {
    const range = getWeekRange(date);
    const totals = computeTotalsExcluding(range, excludeId);
    return Math.max(0, totals.income - totals.expenses - totals.savings);
  }

  function computeTotalsExcluding(range, excludeId) {
    const transactions = getTransactionsInRange(range).filter((transaction) => transaction.id !== excludeId);
    const income = sum(transactions.filter((transaction) => transaction.type === "income"), "amount");
    const expenses = sum(transactions.filter((transaction) => transaction.type === "expense"), "amount");
    const savings = sum(transactions.filter((transaction) => transaction.type === "transfer"), "amount");
    return {
      income,
      expenses,
      savings,
      balance: income - expenses - savings
    };
  }

  function categoryBudgetPercent(categoryId, kind, range) {
    const category = state.categories.find((item) => item.id === categoryId);
    if (!category) return 0;
    const budget = getCategoryBudget(category, kind);
    if (!budget) return 0;
    return (categorySpent(categoryId, range) / budget) * 100;
  }

  function budgetThresholdMessage(categoryId, before, after) {
    const crossed = [100, 90, 80].find((threshold) => before < threshold && after >= threshold);
    if (!crossed) return "";
    return `You've used ${Math.round(after)}% of your ${getCategoryName(categoryId)} budget this month.`;
  }

  function getCategoryBudget(category, kind) {
    if (kind === "weekly") {
      return Number(category.weeklyBudget) || (Number(category.monthlyBudget) ? Number(category.monthlyBudget) / 4 : 0);
    }
    return Number(category.monthlyBudget) || (Number(category.weeklyBudget) ? Number(category.weeklyBudget) * 4 : 0);
  }

  function getActiveCategories() {
    return state.categories.filter((category) => category.active !== false);
  }

  function getCategoryName(id) {
    const category = state.categories.find((item) => item.id === id);
    return category ? category.name : "Other";
  }

  function transactionTitle(transaction) {
    if (transaction.type === "income") return labelFor(INCOME_TYPES, transaction.incomeType) || "Income";
    if (transaction.type === "transfer") return "Savings transfer";
    return transaction.merchant || getCategoryName(transaction.categoryId);
  }

  function transactionSubtitle(transaction) {
    if (transaction.type === "income" || transaction.type === "transfer") {
      return `${formatDate(parseDate(transaction.date))}${transaction.note ? ` - ${transaction.note}` : ""}`;
    }
    return `${getCategoryName(transaction.categoryId)} - ${formatDate(parseDate(transaction.date))} - ${titleCase(transaction.paymentMethod || "method")}`;
  }

  function transactionIcon(transaction) {
    if (transaction.type === "income") return "payments";
    if (transaction.type === "transfer") return "savings";
    return categoryIcon(getCategoryName(transaction.categoryId));
  }

  function transactionTypeLabel(transaction) {
    if (transaction.type === "income") return "Income";
    if (transaction.type === "transfer") return "Savings transfer";
    return "Expense";
  }

  function getReportRange() {
    switch (ui.reportRange) {
      case "week":
        return getWeekRange(new Date());
      case "last-week":
        return getLastWeekRange(new Date());
      case "last-month":
        return getLastMonthRange(new Date());
      case "archive-month":
        return getMonthRange(monthInputToDate(ui.reportMonth));
      case "all-time":
        return getAllTimeRange();
      case "custom":
        return {
          start: parseDate(ui.reportCustomStart),
          end: parseDate(ui.reportCustomEnd)
        };
      case "month":
      default:
        return getMonthRange(new Date());
    }
  }

  function getAllTimeRange() {
    const dates = state.transactions.map((transaction) => parseDate(transaction.date));
    if (!dates.length) {
      return getMonthRange(new Date());
    }

    return {
      start: new Date(Math.min(...dates.map((date) => date.getTime()))),
      end: new Date(Math.max(...dates.map((date) => date.getTime())))
    };
  }

  function getArchiveMonths() {
    const months = new Map();
    months.set(dateToMonthInput(new Date()), getMonthRange(new Date()).start);

    state.transactions.forEach((transaction) => {
      const date = parseDate(transaction.date);
      months.set(dateToMonthInput(date), getMonthRange(date).start);
    });

    return Array.from(months.entries())
      .sort((a, b) => b[0].localeCompare(a[0]))
      .map(([key, date]) => ({
        key,
        label: monthArchiveLabel(date)
      }));
  }

  function getPreviousRange(range) {
    const days = Math.max(1, Math.round((range.end - range.start) / MS_DAY) + 1);
    const previousEnd = addDays(range.start, -1);
    return {
      start: addDays(previousEnd, -(days - 1)),
      end: previousEnd
    };
  }

  function averageWeeklySpend(range) {
    const totals = computeTotals(range);
    const days = Math.max(1, Math.round((range.end - range.start) / MS_DAY) + 1);
    const weeks = Math.max(1, days / 7);
    return totals.expenses / weeks;
  }

  function getRecentWeeks(count) {
    const current = getWeekRange(new Date());
    return Array.from({ length: count }, (_, index) => ({
      start: addDays(current.start, -7 * (count - 1 - index)),
      end: addDays(current.end, -7 * (count - 1 - index))
    }));
  }

  function getRecentMonths(count) {
    const now = new Date();
    return Array.from({ length: count }, (_, index) => {
      const date = new Date(now.getFullYear(), now.getMonth() - (count - 1 - index), 1);
      return getMonthRange(date);
    });
  }

  function getWeekRange(date) {
    const base = startOfDay(date);
    const payday = Number(state.user.payday);
    const diff = (base.getDay() - payday + 7) % 7;
    const start = addDays(base, -diff);
    return {
      start,
      end: addDays(start, 6)
    };
  }

  function getLastWeekRange(date) {
    const current = getWeekRange(date);
    return {
      start: addDays(current.start, -7),
      end: addDays(current.end, -7)
    };
  }

  function getMonthRange(date) {
    const base = startOfDay(date);
    return {
      start: new Date(base.getFullYear(), base.getMonth(), 1),
      end: new Date(base.getFullYear(), base.getMonth() + 1, 0)
    };
  }

  function getLastMonthRange(date) {
    const base = startOfDay(date);
    return getMonthRange(new Date(base.getFullYear(), base.getMonth() - 1, 1));
  }

  function paydayCountdown() {
    const today = startOfDay(new Date());
    let next = getWeekRange(today).start;
    if (next < today) next = addDays(next, 7);
    const days = Math.round((next - today) / MS_DAY);
    if (days === 0) return "Today";
    if (days === 1) return "Tomorrow";
    return `${days} days`;
  }

  function paydayDateLabel() {
    const today = startOfDay(new Date());
    let next = getWeekRange(today).start;
    if (next < today) next = addDays(next, 7);
    return formatDate(next);
  }

  function isDateInRange(date, range) {
    const current = startOfDay(date);
    return current >= startOfDay(range.start) && current <= startOfDay(range.end);
  }

  function sortTransactionsDesc(a, b) {
    const dateDiff = parseDate(b.date) - parseDate(a.date);
    if (dateDiff) return dateDiff;
    return String(b.createdAt || "").localeCompare(String(a.createdAt || ""));
  }

  function sum(items, key) {
    return items.reduce((total, item) => total + (Number(item[key]) || 0), 0);
  }

  function parseAmount(value) {
    const number = Number(String(value || "").replace(/[^0-9.-]/g, ""));
    return Number.isFinite(number) ? Math.max(0, number) : 0;
  }

  function parseDate(value) {
    if (value instanceof Date) return startOfDay(value);
    const parts = String(value || dateToInput(new Date())).split("-").map(Number);
    if (parts.length !== 3 || parts.some((part) => !Number.isFinite(part))) return startOfDay(new Date());
    return new Date(parts[0], parts[1] - 1, parts[2]);
  }

  function startOfDay(date) {
    return new Date(date.getFullYear(), date.getMonth(), date.getDate());
  }

  function addDays(date, days) {
    const next = new Date(date);
    next.setDate(next.getDate() + days);
    return next;
  }

  function dateToInput(date) {
    const current = startOfDay(date);
    const year = current.getFullYear();
    const month = String(current.getMonth() + 1).padStart(2, "0");
    const day = String(current.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
  }

  function dateToMonthInput(date) {
    const current = startOfDay(date);
    const year = current.getFullYear();
    const month = String(current.getMonth() + 1).padStart(2, "0");
    return `${year}-${month}`;
  }

  function monthInputToDate(value) {
    const parts = String(value || dateToMonthInput(new Date())).split("-").map(Number);
    if (parts.length !== 2 || parts.some((part) => !Number.isFinite(part))) {
      return new Date(new Date().getFullYear(), new Date().getMonth(), 1);
    }
    return new Date(parts[0], parts[1] - 1, 1);
  }

  function formatDate(date) {
    return new Intl.DateTimeFormat("en-GB", {
      day: "numeric",
      month: "short",
      year: "numeric"
    }).format(date);
  }

  function monthArchiveLabel(date) {
    return new Intl.DateTimeFormat("en-GB", {
      month: "long",
      year: "numeric"
    }).format(date);
  }

  function formatDateTime(value) {
    if (!value) return "Not recorded";
    return new Intl.DateTimeFormat("en-GB", {
      day: "numeric",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit"
    }).format(new Date(value));
  }

  function formatMoney(value) {
    const amount = Number(value) || 0;
    try {
      return new Intl.NumberFormat("en-GB", {
        style: "currency",
        currency: state.user.currency || "GBP",
        minimumFractionDigits: amount % 1 === 0 ? 0 : 2,
        maximumFractionDigits: 2
      }).format(amount);
    } catch (error) {
      const currency = CURRENCIES.find((item) => item.code === state.user.currency) || CURRENCIES[0];
      return `${currency.symbol}${amount.toFixed(2)}`;
    }
  }

  function titleCase(value) {
    return String(value || "")
      .replace(/-/g, " ")
      .replace(/\b\w/g, (letter) => letter.toUpperCase());
  }

  function labelFor(options, value) {
    const option = options.find(([key]) => key === value);
    return option ? option[1] : "";
  }

  function slugify(value) {
    return String(value || "item")
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/(^-|-$)/g, "") || "item";
  }

  function createId(prefix) {
    if (window.crypto && window.crypto.randomUUID) return `${prefix}-${window.crypto.randomUUID()}`;
    return `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  }

  function diffLabel(current, previous) {
    const diff = current - previous;
    if (diff === 0) return "No change";
    return `Current is ${diff > 0 ? "+" : ""}${formatMoney(diff)}`;
  }

  function selected(value) {
    return value ? "selected" : "";
  }

  function checked(value) {
    return value ? "checked" : "";
  }

  function escapeHtml(value) {
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#039;");
  }

  function showToast(message) {
    ui.toast = message;
    render();
    window.clearTimeout(showToast.timer);
    showToast.timer = window.setTimeout(() => {
      ui.toast = "";
      render();
    }, 2800);
  }
})();
