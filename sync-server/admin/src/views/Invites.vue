<script setup>
import { computed, onMounted, reactive, ref } from "vue";

import { api } from "../api";
import { formatTime, t } from "../i18n";

const rows = ref([]);
const total = ref(0);
const active = ref(0);
const loading = ref(false);
const query = reactive({ page: 1, size: 20, status: "" });

const createDialog = reactive({
  open: false,
  note: "",
  maxUses: 1,
  expiresInDays: 0,
  busy: false,
});
const created = reactive({ open: false, code: "", link: "" });

const statusOptions = computed(() =>
  ["active", "used", "expired", "revoked"].map((value) => ({
    value,
    label: t(`invites.status.${value}`),
  })),
);

const statusType = (status) =>
  ({ active: "success", used: "info", expired: "warning", revoked: "danger" }[
    status
  ] || "info");

const load = async () => {
  loading.value = true;
  try {
    const data = await api.invites(query);
    rows.value = data.items;
    total.value = data.total;
    active.value = data.active;
  } catch (error) {
    ElMessage.error(error.message || t("common.loadFailed"));
  } finally {
    loading.value = false;
  }
};

const filter = () => {
  query.page = 1;
  load();
};

const openCreate = () => {
  createDialog.note = "";
  createDialog.maxUses = 1;
  createDialog.expiresInDays = 0;
  createDialog.busy = false;
  createDialog.open = true;
};

const submitCreate = async () => {
  createDialog.busy = true;
  try {
    const data = await api.createInvite({
      note: createDialog.note,
      maxUses: createDialog.maxUses,
      expiresInDays: createDialog.expiresInDays || 0,
    });
    createDialog.open = false;
    created.code = data.invite.display;
    created.link = data.invite.link;
    created.open = true;
    active.value = data.active;
    query.page = 1;
    load();
  } catch (error) {
    ElMessage.error(error.message || t("invites.create.failed"));
  } finally {
    createDialog.busy = false;
  }
};

const copy = async (text, okKey) => {
  try {
    await navigator.clipboard.writeText(text);
    ElMessage.success(t(okKey));
  } catch {
    ElMessage.warning(t("invites.copy.manual"));
  }
};

const copyCode = (row) => copy(row.display, "invites.copied.code");

const copyLink = (row) => {
  if (!row.link) {
    ElMessage.warning(t("invites.linkMissing"));
    return;
  }
  copy(row.link, "invites.copied.link");
};

const revoke = async (row) => {
  try {
    await ElMessageBox.confirm(
      t("invites.revoke.confirm", { code: row.display }),
      t("invites.revoke.title"),
      {
        type: "warning",
        confirmButtonText: t("invites.revoke"),
        cancelButtonText: t("common.cancel"),
      },
    );
  } catch {
    return;
  }
  try {
    await api.revokeInvite(row.code);
    ElMessage.success(t("invites.revoked"));
    load();
  } catch (error) {
    ElMessage.error(error.message || t("invites.revoke.failed"));
  }
};

onMounted(load);
</script>

<template>
  <div class="card">
    <div class="toolbar">
      <el-select
        v-model="query.status"
        :placeholder="t('invites.status.all')"
        clearable
        style="width: 160px"
        @change="filter"
      >
        <el-option
          v-for="option in statusOptions"
          :key="option.value"
          :value="option.value"
          :label="option.label"
        />
      </el-select>
      <el-button type="primary" @click="openCreate">{{ t("invites.create") }}</el-button>
      <div class="spacer" />
      <span class="muted">{{ t("invites.active", { count: active }) }}</span>
      <span class="muted">{{ t("invites.total", { total }) }}</span>
    </div>

    <el-table v-loading="loading" :data="rows" size="small" :empty-text="t('invites.empty')">
      <el-table-column :label="t('invites.col.code')" width="168">
        <template #default="{ row }">
          <span class="mono">{{ row.display }}</span>
        </template>
      </el-table-column>
      <el-table-column :label="t('invites.col.status')" width="96">
        <template #default="{ row }">
          <el-tag :type="statusType(row.status)" size="small">
            {{ t(`invites.status.${row.status}`) }}
          </el-tag>
        </template>
      </el-table-column>
      <el-table-column :label="t('invites.col.uses')" width="76" align="center">
        <template #default="{ row }">{{ row.used }} / {{ row.maxUses }}</template>
      </el-table-column>
      <el-table-column :label="t('invites.col.note')" min-width="150" show-overflow-tooltip>
        <template #default="{ row }">{{ row.note || t("invites.unused") }}</template>
      </el-table-column>
      <el-table-column :label="t('invites.col.createdAt')" width="150" show-overflow-tooltip>
        <template #default="{ row }">{{ formatTime(row.createdAt) }}</template>
      </el-table-column>
      <el-table-column :label="t('invites.col.expiresAt')" width="150" show-overflow-tooltip>
        <template #default="{ row }">
          {{ formatTime(row.expiresAt, t("invites.never")) }}
        </template>
      </el-table-column>
      <el-table-column :label="t('invites.col.lastUsedBy')" min-width="170" show-overflow-tooltip>
        <template #default="{ row }">
          {{ row.lastUsedBy || t("invites.unused") }}
        </template>
      </el-table-column>
      <el-table-column :label="t('invites.col.actions')" min-width="260" fixed="right">
        <template #default="{ row }">
          <div class="row-actions">
            <el-button text size="small" @click="copyCode(row)">{{ t("invites.copyCode") }}</el-button>
            <el-button text size="small" @click="copyLink(row)">{{ t("invites.copyLink") }}</el-button>
            <el-button
              v-if="row.status === 'active'"
              text
              size="small"
              type="danger"
              @click="revoke(row)"
            >
              {{ t("invites.revoke") }}
            </el-button>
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

  <el-dialog v-model="createDialog.open" :title="t('invites.create.title')" width="440px">
    <el-form label-position="top">
      <el-form-item :label="t('invites.field.note')">
        <el-input
          v-model="createDialog.note"
          :placeholder="t('invites.field.note.placeholder')"
          maxlength="200"
        />
      </el-form-item>
      <el-form-item :label="t('invites.field.maxUses')">
        <el-input-number v-model="createDialog.maxUses" :min="1" :max="1000" />
        <p class="muted" style="margin: 4px 0 0">{{ t("invites.field.maxUses.hint") }}</p>
      </el-form-item>
      <el-form-item :label="t('invites.field.expiresInDays')">
        <el-input-number v-model="createDialog.expiresInDays" :min="0" :max="3650" />
        <p class="muted" style="margin: 4px 0 0">{{ t("invites.field.expiresInDays.hint") }}</p>
      </el-form-item>
    </el-form>
    <template #footer>
      <el-button @click="createDialog.open = false">{{ t("common.cancel") }}</el-button>
      <el-button type="primary" :loading="createDialog.busy" @click="submitCreate">
        {{ t("invites.create.submit") }}
      </el-button>
    </template>
  </el-dialog>

  <el-dialog v-model="created.open" :title="t('invites.create.done')" width="480px">
    <p class="muted">{{ t("invites.create.done.hint") }}</p>
    <p class="mono" style="font-size: 18px; user-select: all">{{ created.code }}</p>
    <p v-if="created.link" class="mono" style="user-select: all; word-break: break-all">
      {{ created.link }}
    </p>
    <p v-else class="muted">{{ t("invites.linkMissing") }}</p>
    <template #footer>
      <el-button @click="created.open = false">{{ t("invites.close") }}</el-button>
      <el-button @click="copy(created.code, 'invites.copied.code')">
        {{ t("invites.copyCode") }}
      </el-button>
      <el-button type="primary" @click="copy(created.link, 'invites.copied.link')">
        {{ t("invites.copyLink") }}
      </el-button>
    </template>
  </el-dialog>
</template>
