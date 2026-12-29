<script setup>
import { computed, defineAsyncComponent, onBeforeUnmount, onMounted, ref, shallowRef } from "vue";
import zhCn from "element-plus/es/locale/lang/zh-cn";
import en from "element-plus/es/locale/lang/en";

import { api } from "./api";
import { locale, localeOptions, setLocale, t } from "./i18n";
import Login from "./views/Login.vue";

// Only the login screen is needed up front. Each tab is fetched on first visit,
// which keeps ECharts (~160 kB gzip) out of the initial load for anyone who
// lands on Users/Audit/Settings first.
const Overview = defineAsyncComponent(() => import("./views/Overview.vue"));
const Users = defineAsyncComponent(() => import("./views/Users.vue"));
const Invites = defineAsyncComponent(() => import("./views/Invites.vue"));
const Docs = defineAsyncComponent(() => import("./views/Docs.vue"));
const Audit = defineAsyncComponent(() => import("./views/Audit.vue"));
const Settings = defineAsyncComponent(() => import("./views/Settings.vue"));

const loading = ref(true);
const drawerOpen = ref(false);
const session = ref({ enabled: false, authenticated: false, actor: null, via: null, appUrl: "" });

const views = {
  overview: Overview,
  users: Users,
  invites: Invites,
  docs: Docs,
  audit: Audit,
  settings: Settings,
};

const readHashTab = () => {
  const key = window.location.hash.replace(/^#\/?/, "");
  return Object.prototype.hasOwnProperty.call(views, key) ? key : "overview";
};

const initialTab = readHashTab();
const tab = ref(initialTab);
const view = shallowRef(views[initialTab]);

const title = computed(() => t(`app.nav.${tab.value}`) || t("app.subtitle"));
const elLocale = computed(() => (locale.value === "en" ? en : zhCn));

const boot = async () => {
  loading.value = true;
  try {
    session.value = await api.session();
  } catch (error) {
    // a 404 here means the console is switched off server-side
    session.value = { enabled: false, authenticated: false, appUrl: "", error: error.message };
  } finally {
    loading.value = false;
  }
};

const select = (key) => {
  if (!Object.prototype.hasOwnProperty.call(views, key)) {
    return;
  }
  tab.value = key;
  view.value = views[key];
  drawerOpen.value = false;
  if (window.location.hash !== `#${key}`) {
    window.location.hash = key;
  }
};

const onHashChange = () => {
  const next = readHashTab();
  tab.value = next;
  view.value = views[next];
};

const logout = async () => {
  await api.logout().catch(() => {});
  ElMessage.success(t("app.loggedOut"));
  await boot();
};

onMounted(() => {
  window.addEventListener("hashchange", onHashChange);
  boot();
});

onBeforeUnmount(() => {
  window.removeEventListener("hashchange", onHashChange);
});
</script>

<template>
  <el-config-provider :locale="elLocale">
    <div v-if="loading" class="login-wrap">
      <div class="login-card">
        <el-skeleton :rows="3" animated />
      </div>
    </div>

    <Login v-else-if="!session.authenticated" :session="session" @done="boot" />

    <el-container v-else class="console-layout">
      <div class="aside-backdrop" :class="{ 'is-open': drawerOpen }" @click="drawerOpen = false" />
      <el-aside width="210px" class="console-aside" :class="{ 'is-open': drawerOpen }">
        <div class="console-brand">
          <span class="brand-mark" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="15" height="15" fill="none">
              <path d="M4 17l5-10 4 6 3-4 4 8H4z" stroke="currentColor" stroke-width="2" stroke-linejoin="round" />
            </svg>
          </span>
          <div>
            <span>{{ t("app.title") }}</span>
            <small>{{ t("app.subtitle") }}</small>
          </div>
        </div>
        <el-menu class="console-menu" :default-active="tab" @select="select">
          <el-menu-item index="overview">
            <svg class="nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/></svg>
            <span>{{ t("app.nav.overview") }}</span>
          </el-menu-item>
          <el-menu-item index="users">
            <svg class="nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="9" cy="8" r="3.5"/><path d="M3 19c0-3 2.7-5 6-5s6 2 6 5"/><circle cx="17" cy="9" r="2.5"/><path d="M16 14.5c2.2.3 4 1.8 4 4.5"/></svg>
            <span>{{ t("app.nav.users") }}</span>
          </el-menu-item>
          <el-menu-item index="invites">
            <svg class="nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 8l9 6 9-6"/></svg>
            <span>{{ t("app.nav.invites") }}</span>
          </el-menu-item>
          <el-menu-item index="docs">
            <svg class="nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 9h10M7 13h6"/></svg>
            <span>{{ t("app.nav.docs") }}</span>
          </el-menu-item>
          <el-menu-item index="audit">
            <svg class="nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M9 5h11M9 12h11M9 19h11M4 5h.01M4 12h.01M4 19h.01"/></svg>
            <span>{{ t("app.nav.audit") }}</span>
          </el-menu-item>
          <el-menu-item index="settings">
            <svg class="nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.6 1.6 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.6 1.6 0 0 0-1.8-.3 1.6 1.6 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.6 1.6 0 0 0-1-1.5 1.6 1.6 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.6 1.6 0 0 0 .3-1.8 1.6 1.6 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.6 1.6 0 0 0 1.5-1 1.6 1.6 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.6 1.6 0 0 0 1.8.3H9a1.6 1.6 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.6 1.6 0 0 0 1 1.5 1.6 1.6 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.6 1.6 0 0 0-.3 1.8V9c0 .7.4 1.3 1 1.5h.1a2 2 0 1 1 0 4h-.1a1.6 1.6 0 0 0-1.5 1z"/></svg>
            <span>{{ t("app.nav.settings") }}</span>
          </el-menu-item>
        </el-menu>
        <div class="console-aside-footer">
          {{ session.actor }}<br />
          <span class="muted">{{ session.via === "token" ? t("app.via.token") : t("app.via.password") }}</span>
        </div>
      </el-aside>

      <el-container>
        <el-header class="console-header">
          <div class="console-header-left">
            <button type="button" class="menu-toggle" aria-label="Menu" @click="drawerOpen = !drawerOpen">☰</button>
            <h1>{{ title }}</h1>
          </div>
          <div class="header-actions">
            <a
              v-if="session.appUrl"
              class="header-link"
              :href="session.appUrl"
              target="_blank"
              rel="noopener"
            >
              {{ t("app.openApp") }}
            </a>
            <el-select
              :model-value="locale"
              size="small"
              class="locale-select"
              :aria-label="t('app.language')"
              @change="setLocale"
            >
              <el-option v-for="item in localeOptions" :key="item.value" :label="item.label" :value="item.value" />
            </el-select>
            <el-button text type="danger" @click="logout">{{ t("app.logout") }}</el-button>
          </div>
        </el-header>
        <el-main class="console-main">
          <component :is="view" :session="session" />
        </el-main>
      </el-container>
    </el-container>
  </el-config-provider>
</template>
