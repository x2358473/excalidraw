<script setup>
import { onMounted, reactive, ref } from "vue";

import { api } from "../api";
import { actionLabel, actionOptions, formatDetail } from "../format";
import { formatTime, t } from "../i18n";

const rows = ref([]);
const total = ref(0);
const loading = ref(false);
const query = reactive({ action: "", page: 1, size: 25 });

const load = async () => {
  loading.value = true;
  try {
    const data = await api.audit(query);
    rows.value = data.items;
    total.value = data.total;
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

onMounted(load);
</script>

<template>
  <div class="card">
    <div class="toolbar">
      <el-select
        v-model="query.action"
        :placeholder="t('audit.all')"
        clearable
        style="width: 200px"
        @change="filter"
      >
        <el-option
          v-for="item in actionOptions()"
          :key="item.value"
          :label="item.label"
          :value="item.value"
        />
      </el-select>
      <el-button @click="filter">{{ t("audit.refresh") }}</el-button>
      <div class="spacer" />
      <span class="muted">{{ t("audit.total", { total }) }}</span>
    </div>

    <el-table v-loading="loading" :data="rows" size="small" :empty-text="t('audit.empty')">
      <el-table-column :label="t('audit.col.time')" width="180">
        <template #default="{ row }">{{ formatTime(row.at) }}</template>
      </el-table-column>
      <el-table-column prop="actor" :label="t('audit.col.actor')" min-width="180" show-overflow-tooltip />
      <el-table-column :label="t('audit.col.action')" width="140">
        <template #default="{ row }">{{ actionLabel(row.action) }}</template>
      </el-table-column>
      <el-table-column :label="t('audit.col.target')" min-width="200" show-overflow-tooltip>
        <template #default="{ row }">
          <span :class="{ mono: !row.targetEmail && !row.targetDoc }">
            {{ row.targetEmail || row.targetDoc || row.target || "—" }}
          </span>
        </template>
      </el-table-column>
      <el-table-column :label="t('audit.col.detail')" min-width="200" show-overflow-tooltip>
        <template #default="{ row }">
          <span class="mono">{{ formatDetail(row.detail) }}</span>
        </template>
      </el-table-column>
      <el-table-column prop="ip" :label="t('audit.col.ip')" width="150">
        <template #default="{ row }">
          <span class="mono">{{ row.ip || "—" }}</span>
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
</template>
