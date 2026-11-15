<script setup>
import { computed, reactive, ref } from "vue";

import { api } from "../api";
import { locale, localeOptions, setLocale, t } from "../i18n";

const props = defineProps({
  session: { type: Object, required: true },
});
const emit = defineEmits(["done"]);

const mode = ref("password");
const busy = ref(false);
const error = ref("");
const form = reactive({ email: "", password: "", token: "" });

const disabled = computed(
  () => mode.value === "password" ? !form.email || !form.password : !form.token,
);

const submit = async () => {
  if (disabled.value || busy.value) {
    return;
  }
  busy.value = true;
  error.value = "";
  try {
    if (mode.value === "password") {
      await api.login(form.email.trim(), form.password);
    } else {
      await api.loginWithToken(form.token.trim());
    }
    ElMessage.success(t("login.success"));
    form.password = "";
    form.token = "";
    emit("done");
  } catch (problem) {
    error.value = problem.message || t("login.failed");
  } finally {
    busy.value = false;
  }
};
</script>

<template>
  <div class="login-wrap">
    <div class="login-card">
      <div class="login-top">
        <el-select
          :model-value="locale"
          size="small"
          class="locale-select"
          :aria-label="t('app.language')"
          @change="setLocale"
        >
          <el-option v-for="item in localeOptions" :key="item.value" :label="item.label" :value="item.value" />
        </el-select>
      </div>

      <h1>{{ t("login.title") }}</h1>
      <p v-if="!session.enabled">{{ t("login.disabled", { token: "SYNC_ADMIN_TOKEN" }) }}</p>
      <p v-else>{{ t("login.hint") }}</p>

      <el-radio-group v-model="mode" style="margin-bottom: 16px">
        <el-radio-button value="password">{{ t("login.mode.account") }}</el-radio-button>
        <el-radio-button value="token">{{ t("login.mode.token") }}</el-radio-button>
      </el-radio-group>

      <el-form label-position="top" @submit.prevent="submit">
        <template v-if="mode === 'password'">
          <el-form-item :label="t('login.email')">
            <el-input v-model="form.email" autocomplete="username" placeholder="admin@example.com" />
          </el-form-item>
          <el-form-item :label="t('login.password')">
            <el-input
              v-model="form.password"
              type="password"
              show-password
              autocomplete="current-password"
              @keyup.enter="submit"
            />
          </el-form-item>
        </template>
        <template v-else>
          <el-form-item :label="t('login.token')">
            <el-input
              v-model="form.token"
              type="password"
              show-password
              placeholder="SYNC_ADMIN_TOKEN"
              @keyup.enter="submit"
            />
          </el-form-item>
        </template>

        <el-alert v-if="error" :title="error" type="error" :closable="false" show-icon style="margin-bottom: 12px" />

        <el-button type="primary" style="width: 100%" :loading="busy" :disabled="disabled" @click="submit">
          {{ t("login.submit") }}
        </el-button>
      </el-form>
    </div>
  </div>
</template>
