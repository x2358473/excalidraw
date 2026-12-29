<script setup>
import { onMounted, reactive, ref } from "vue";

import { api } from "../api";
import { bytes } from "../format";
import { formatTime, t } from "../i18n";

const props = defineProps({
  session: { type: Object, default: () => ({}) },
});

const rows = ref([]);
const total = ref(0);
const loading = ref(false);
const appUrl = ref("");
const previewDoc = ref(null);
const query = reactive({ q: "", page: 1, size: 20 });

const canOpen = (row) => !!appUrl.value && row.owner === props.session?.actor;

const load = async () => {
  loading.value = true;
  try {
    const data = await api.docs(query);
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

const open = (row) => {
  if (!appUrl.value) {
    ElMessage.warning(t("docs.open.appUrlMissing"));
    return;
  }
  window.open(`${appUrl.value.replace(/\/$/, "")}/?doc=${encodeURIComponent(row.id)}`, "_blank");
};

const preview = (row) => {
  previewDoc.value = row;
};

const remove = async (row) => {
  try {
    await ElMessageBox.confirm(
      t("docs.delete.confirm", { name: row.name || row.id }),
      t("docs.delete.title"),
      {
        type: "error",
        confirmButtonText: t("docs.delete"),
        cancelButtonText: t("common.cancel"),
      },
    );
  } catch {
    return;
  }
  try {
    await api.deleteDoc(row.id);
    ElMessage.success(t("docs.deleted"));
    load();
  } catch (error) {
    ElMessage.error(error.message || t("docs.delete.failed"));
  }
};

onMounted(async () => {
  await load();
  try {
    const overview = await api.overview();
    appUrl.value = overview.appUrl || "";
  } catch {
    appUrl.value = "";
  }
});
</script>

<template>
  <div class="card">
    <div class="toolbar">
      <el-input
        v-model="query.q"
        :placeholder="t('docs.searchPlaceholder')"
        clearable
        style="width: 260px"
        @keyup.enter="search"
        @clear="search"
      />
      <el-button type="primary" @click="search">{{ t("common.search") }}</el-button>
      <div class="spacer" />
      <span class="muted">{{ t("docs.total", { total }) }}</span>
    </div>

    <el-table v-loading="loading" :data="rows" size="small" :empty-text="t('docs.empty')">
      <el-table-column :label="t('docs.col.name')" min-width="200" show-overflow-tooltip>
        <template #default="{ row }">{{ row.name || t("docs.untitled") }}</template>
      </el-table-column>
      <el-table-column prop="owner" :label="t('docs.col.owner')" min-width="200" show-overflow-tooltip />
      <el-table-column prop="rev" :label="t('docs.col.rev')" width="80" align="right" />
      <el-table-column prop="elements" :label="t('docs.col.elements')" width="80" align="right" />
      <el-table-column :label="t('docs.col.images')" width="90" align="right">
        <template #default="{ row }">{{ bytes(row.bytes) }}</template>
      </el-table-column>
      <el-table-column :label="t('docs.col.updatedAt')" width="180">
        <template #default="{ row }">{{ formatTime(row.updatedAt) }}</template>
      </el-table-column>
      <el-table-column :label="t('docs.col.actions')" width="210" fixed="right">
        <template #default="{ row }">
          <div class="row-actions">
            <el-button text size="small" @click="preview(row)">{{ t("docs.preview") }}</el-button>
            <el-button
              text
              size="small"
              :disabled="!canOpen(row)"
              :title="!appUrl ? t('docs.open.appUrlMissing') : !canOpen(row) ? t('docs.open.otherOwner') : ''"
              @click="open(row)"
            >
              {{ t("docs.open") }}
            </el-button>
            <el-button text size="small" type="danger" @click="remove(row)">{{ t("docs.delete") }}</el-button>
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

  <el-dialog
    :model-value="!!previewDoc"
    :title="previewDoc ? `${t('docs.preview.title')} · ${previewDoc.name || t('docs.untitled')}` : t('docs.preview.title')"
    width="560px"
    @close="previewDoc = null"
  >
    <template v-if="previewDoc">
      <div class="preview-box">
        <img
          v-if="previewDoc.hasThumb"
          :src="api.docThumbUrl(previewDoc.id)"
          :alt="previewDoc.name || previewDoc.id"
        />
        <span v-else class="muted">{{ t("docs.preview.noThumb") }}</span>
      </div>
      <div class="preview-meta">
        <span>{{ t("docs.col.owner") }}: {{ previewDoc.owner }}</span>
        <span>{{ t("docs.col.rev") }}: {{ previewDoc.rev }}</span>
        <span>{{ t("docs.col.elements") }}: {{ previewDoc.elements }}</span>
        <span>{{ t("docs.col.images") }}: {{ bytes(previewDoc.bytes) }}</span>
        <span>{{ formatTime(previewDoc.updatedAt) }}</span>
      </div>
    </template>
  </el-dialog>
</template>
