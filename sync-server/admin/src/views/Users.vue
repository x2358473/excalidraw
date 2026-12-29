<script setup>
import { onMounted, reactive, ref } from "vue";

import { api } from "../api";
import { formatTime, t } from "../i18n";

const rows = ref([]);
const total = ref(0);
const loading = ref(false);
const query = reactive({ q: "", page: 1, size: 20 });

const passwordDialog = reactive({ open: false, email: "", password: "" });

const load = async () => {
  loading.value = true;
  try {
    const data = await api.users(query);
    rows.value = data.items;
    total.value = data.total;
  } catch (error) {
    ElMessage.error(error.message || t("common.loadFailed"));
  } finally {
    loading.value = false;
  }
};

const search = () => {
  query.page = 1;
  load();
};

const resetPassword = async (row) => {
  try {
    await ElMessageBox.confirm(
      t("users.reset.confirm", { email: row.email }),
      t("users.reset.title"),
      {
        type: "warning",
        confirmButtonText: t("users.reset.ok"),
        cancelButtonText: t("common.cancel"),
      },
    );
  } catch {
    return;
  }
  try {
    const data = await api.resetPassword(row.id);
    passwordDialog.email = row.email;
    passwordDialog.password = data.password;
    passwordDialog.open = true;
  } catch (error) {
    ElMessage.error(error.message || t("users.reset.failed"));
  }
};

const killSessions = async (row) => {
  try {
    await ElMessageBox.confirm(
      t("users.kick.confirm", { email: row.email }),
      t("users.kick.title"),
      {
        type: "warning",
        confirmButtonText: t("users.kick.ok"),
        cancelButtonText: t("common.cancel"),
      },
    );
  } catch {
    return;
  }
  try {
    const data = await api.killSessions(row.id);
    ElMessage.success(t("users.kicked", { count: data.killed }));
    load();
  } catch (error) {
    ElMessage.error(error.message || t("users.action.failed"));
  }
};

const toggleRole = async (row) => {
  const next = row.role === "admin" ? "user" : "admin";
  try {
    await ElMessageBox.confirm(
      t(next === "admin" ? "users.promote.confirm" : "users.demote.confirm", {
        email: row.email,
      }),
      t(next === "admin" ? "users.promote.title" : "users.demote.title"),
      {
        type: "warning",
        confirmButtonText: t("users.role.ok"),
        cancelButtonText: t("common.cancel"),
      },
    );
  } catch {
    return;
  }
  try {
    await api.setRole(row.id, next);
    ElMessage.success(next === "admin" ? t("users.promoted") : t("users.demoted"));
    load();
  } catch (error) {
    ElMessage.error(error.message || t("users.action.failed"));
  }
};

const remove = async (row) => {
  try {
    await ElMessageBox.confirm(
      t("users.delete.confirm", { email: row.email, docs: row.docs }),
      t("users.delete.title"),
      {
        type: "error",
        confirmButtonText: t("users.delete"),
        cancelButtonText: t("common.cancel"),
      },
    );
  } catch {
    return;
  }
  try {
    await api.deleteUser(row.id);
    ElMessage.success(t("users.deleted"));
    load();
  } catch (error) {
    ElMessage.error(error.message || t("users.delete.failed"));
  }
};

const copyPassword = async () => {
  try {
    await navigator.clipboard.writeText(passwordDialog.password);
    ElMessage.success(t("users.copied"));
  } catch {
    ElMessage.warning(t("users.copy.manual"));
  }
};

onMounted(load);
</script>

<template>
  <div class="card">
    <div class="toolbar">
      <el-input
        v-model="query.q"
        :placeholder="t('users.searchPlaceholder')"
        clearable
        style="width: 240px"
        @keyup.enter="search"
        @clear="search"
      />
      <el-button type="primary" @click="search">{{ t("common.search") }}</el-button>
      <div class="spacer" />
      <span class="muted">{{ t("users.total", { total }) }}</span>
    </div>

    <el-table v-loading="loading" :data="rows" size="small" :empty-text="t('users.empty')">
      <el-table-column prop="email" :label="t('users.col.email')" min-width="170" show-overflow-tooltip />
      <el-table-column :label="t('users.col.role')" width="92">
        <template #default="{ row }">
          <el-tag :type="row.role === 'admin' ? 'warning' : 'info'" size="small">
            {{ row.role === "admin" ? t("users.role.admin") : t("users.role.user") }}
          </el-tag>
        </template>
      </el-table-column>
      <el-table-column prop="docs" :label="t('users.col.docs')" width="64" align="center" />
      <el-table-column prop="sessions" :label="t('users.col.sessions')" width="72" align="center" />
      <el-table-column :label="t('users.col.lastSeen')" width="150" show-overflow-tooltip>
        <template #default="{ row }">{{ formatTime(row.lastSeen, t("users.never")) }}</template>
      </el-table-column>
      <el-table-column :label="t('users.col.actions')" min-width="280" fixed="right">
        <template #default="{ row }">
          <div class="row-actions">
            <el-button text size="small" @click="resetPassword(row)">{{ t("users.reset") }}</el-button>
            <el-button text size="small" @click="killSessions(row)">{{ t("users.kick") }}</el-button>
            <el-button text size="small" @click="toggleRole(row)">
              {{ row.role === "admin" ? t("users.demote") : t("users.promote") }}
            </el-button>
            <el-button text size="small" type="danger" @click="remove(row)">{{ t("users.delete") }}</el-button>
          </div>
        </template>
      </el-table-column>
    </el-table>

    <el-pagination
      v-model:current-page="query.page"
      :page-size="query.size"
      :total="total"
      layout="prev, pager, next"
      style="margin-top: 12px; justify-content: flex-end"
      @current-change="load"
    />
  </div>

  <el-dialog v-model="passwordDialog.open" :title="t('users.reset.done')" width="420px">
    <p class="muted">{{ t("users.reset.hint") }}</p>
    <p class="mono" style="font-size: 16px; user-select: all">{{ passwordDialog.password }}</p>
    <template #footer>
      <el-button @click="passwordDialog.open = false">{{ t("users.close") }}</el-button>
      <el-button type="primary" @click="copyPassword">{{ t("users.copy") }}</el-button>
    </template>
  </el-dialog>
</template>
