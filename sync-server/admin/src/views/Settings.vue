<script setup>
import { onMounted, ref } from "vue";

import { api } from "../api";
import { t } from "../i18n";

const data = ref(null);
const loading = ref(false);
const saving = ref(false);
const registration = ref(false);

const load = async () => {
  loading.value = true;
  try {
    data.value = await api.overview();
    registration.value = !!data.value.registration;
  } catch (error) {
    ElMessage.error(error.message || t("common.loadFailed"));
  } finally {
    loading.value = false;
  }
};

const toggleRegistration = async (value) => {
  saving.value = true;
  try {
    const result = await api.setRegistration(value);
    registration.value = result.registration;
    ElMessage.success(
      result.registration ? t("settings.registration.opened") : t("settings.registration.closed"),
    );
  } catch (error) {
    registration.value = !value;
    ElMessage.error(error.message || t("settings.saveFailed"));
  } finally {
    saving.value = false;
  }
};

const downloadBackup = () => {
  // a plain navigation keeps the session cookie (and the browser's own
  // download handling) in charge; no blob juggling needed
  window.location.href = api.backupUrl;
};

onMounted(load);
</script>

<template>
  <div v-loading="loading">
    <div class="card">
      <p class="card-title">{{ t("settings.registration") }}</p>
      <div class="switch-row">
        <span class="label">{{ t("settings.allowRegistration") }}</span>
        <el-switch v-model="registration" :loading="saving" @change="toggleRegistration" />
        <el-tag :type="registration ? 'success' : 'info'" size="small" effect="plain">
          {{ registration ? t("settings.registration.open") : t("settings.registration.adminOnly") }}
        </el-tag>
      </div>
      <p class="muted" style="margin-top: 8px">{{ t("settings.registration.hint") }}</p>
    </div>

    <div class="card">
      <p class="card-title">{{ t("settings.backup") }}</p>
      <el-button type="primary" @click="downloadBackup">{{ t("settings.downloadBackup") }}</el-button>
      <p class="muted" style="margin-top: 8px">
        {{ t("settings.backup.hint.pre") }} <span class="mono">VACUUM INTO</span>
        {{ t("settings.backup.hint.mid") }} <span class="mono">files/</span>{{ t("settings.backup.hint.post") }}
      </p>
    </div>

    <div class="card">
      <p class="card-title">{{ t("settings.status") }}</p>
      <el-descriptions v-if="data" :column="2" size="small" border>
        <el-descriptions-item :label="t('settings.atRest')">
          <el-tag :type="data.atRest ? 'success' : 'info'" size="small">
            {{ data.atRest ? t("settings.atRest.on") : t("settings.atRest.off") }}
          </el-tag>
        </el-descriptions-item>
        <el-descriptions-item :label="t('settings.maxRevs')">{{ data.maxRevs }}</el-descriptions-item>
        <el-descriptions-item :label="t('settings.dataDir')" :span="2">
          <span class="mono">{{ data.dataDir }}</span>
        </el-descriptions-item>
        <el-descriptions-item :label="t('settings.appUrl')" :span="2">
          <span class="mono">{{ data.appUrl || t("common.appUrlMissing") }}</span>
        </el-descriptions-item>
      </el-descriptions>
    </div>

    <div class="card">
      <p class="card-title">{{ t("settings.adminAccount") }}</p>
      <p class="muted">
        {{ t("settings.admin.hint.pre") }} <span class="mono">SYNC_ADMIN_EMAIL</span>
        {{ t("settings.admin.hint.1") }}
        <span class="mono">SYNC_ADMIN_PASSWORD</span>
        {{ t("settings.admin.hint.2") }}
        <span class="mono">SYNC_ADMIN_TOKEN</span>
        {{ t("settings.admin.hint.token") }}
      </p>
    </div>
  </div>
</template>
