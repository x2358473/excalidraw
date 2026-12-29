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
const session = ref({ enabled: false, authenticated: false, actor: null, via: null });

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
    session.value = { enabled: false, authenticated: false, error: error.message };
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
      <el-aside width="210px" class="console-aside">
        <div class="console-brand">
          <span>{{ t("app.title") }}</span>
          <small>{{ t("app.subtitle") }}</small>
        </div>
        <el-menu class="console-menu" :default-active="tab" @select="select">
          <el-menu-item index="overview">{{ t("app.nav.overview") }}</el-menu-item>
          <el-menu-item index="users">{{ t("app.nav.users") }}</el-menu-item>
          <el-menu-item index="invites">{{ t("app.nav.invites") }}</el-menu-item>
          <el-menu-item index="docs">{{ t("app.nav.docs") }}</el-menu-item>
          <el-menu-item index="audit">{{ t("app.nav.audit") }}</el-menu-item>
          <el-menu-item index="settings">{{ t("app.nav.settings") }}</el-menu-item>
        </el-menu>
        <div class="console-aside-footer">
          {{ session.actor }}<br />
          <span class="muted">{{ session.via === "token" ? t("app.via.token") : t("app.via.password") }}</span>
        </div>
      </el-aside>

      <el-container>
        <el-header class="console-header">
          <h1>{{ title }}</h1>
          <div class="header-actions">
            <el-select
              :model-value="locale"
              size="small"
              class="locale-select"
              :aria-label="t('app.language')"
              @change="setLocale"
            >
              <el-option v-for="item in localeOptions" :key="item.value" :label="item.label" :value="item.value" />
            </el-select>
            <el-button text @click="select('settings')">{{ t("app.nav.settings") }}</el-button>
            <el-button text type="danger" @click="logout">{{ t("app.logout") }}</el-button>
          </div>
        </el-header>
        <el-main class="console-main">
          <component :is="view" />
        </el-main>
      </el-container>
    </el-container>
  </el-config-provider>
</template>
