<script setup>
import { onBeforeUnmount, onMounted, ref, shallowRef, watch } from "vue";
import * as echarts from "echarts/core";
import { LineChart } from "echarts/charts";
import { GridComponent, LegendComponent, TooltipComponent } from "echarts/components";
import { CanvasRenderer } from "echarts/renderers";

import { api } from "../api";
import { bytes } from "../format";
import { formatTime, locale, t } from "../i18n";

echarts.use([LineChart, GridComponent, LegendComponent, TooltipComponent, CanvasRenderer]);

const data = ref(null);
const days = ref(30);
const loading = ref(true);
const chartEl = ref(null);
const chart = shallowRef(null);
const points = ref([]);

const draw = (series) => {
  points.value = series;
  if (!chart.value) {
    return;
  }
  chart.value.setOption(
    {
      grid: { left: 40, right: 16, top: 32, bottom: 28 },
      tooltip: { trigger: "axis" },
      legend: { top: 0, right: 0, itemWidth: 10, itemHeight: 10, textStyle: { fontSize: 11 } },
      xAxis: {
        type: "category",
        data: series.map((point) => point.date.slice(5)),
        axisLine: { lineStyle: { color: "#e4e7ed" } },
        axisLabel: { color: "#8b95a7", fontSize: 11 },
      },
      yAxis: {
        type: "value",
        minInterval: 1,
        splitLine: { lineStyle: { color: "#f0f2f5" } },
        axisLabel: { color: "#8b95a7", fontSize: 11 },
      },
      series: [
        {
          name: t("overview.series.users"),
          type: "line",
          smooth: true,
          symbol: "none",
          data: series.map((p) => p.users),
        },
        {
          name: t("overview.series.docs"),
          type: "line",
          smooth: true,
          symbol: "none",
          data: series.map((p) => p.docs),
        },
        {
          name: t("overview.series.edits"),
          type: "line",
          smooth: true,
          symbol: "none",
          data: series.map((p) => p.edits),
        },
        {
          name: t("overview.series.sessions"),
          type: "line",
          smooth: true,
          symbol: "none",
          data: series.map((p) => p.sessions),
        },
      ],
    },
    { notMerge: true },
  );
};

const load = async () => {
  loading.value = true;
  try {
    const [overview, stats] = await Promise.all([api.overview(), api.stats(days.value)]);
    data.value = overview;
    draw(stats.points);
  } catch (error) {
    ElMessage.error(error.message || t("common.loadFailed"));
  } finally {
    loading.value = false;
  }
};

const changeRange = async (value) => {
  days.value = value;
  try {
    const stats = await api.stats(value);
    draw(stats.points);
  } catch (error) {
    ElMessage.error(error.message || t("common.loadFailed"));
  }
};

const resize = () => chart.value?.resize();

// the legend text is baked into the chart options, so a language switch redraws it
watch(locale, () => draw(points.value));

onMounted(async () => {
  chart.value = echarts.init(chartEl.value);
  window.addEventListener("resize", resize);
  await load();
});

onBeforeUnmount(() => {
  window.removeEventListener("resize", resize);
  chart.value?.dispose();
});
</script>

<template>
  <div v-loading="loading">
    <div v-if="data" class="stat-grid">
      <div class="stat">
        <div class="stat-label">{{ t("overview.users") }}</div>
        <div class="stat-value">{{ data.users }}</div>
        <div class="stat-hint">
          {{ data.registration ? t("overview.registration.open") : t("overview.registration.admin") }}
        </div>
      </div>
      <div class="stat">
        <div class="stat-label">{{ t("overview.docs") }}</div>
        <div class="stat-value">{{ data.docs }}</div>
        <div class="stat-hint">{{ t("overview.elements", { count: data.elements }) }}</div>
      </div>
      <div class="stat">
        <div class="stat-label">{{ t("overview.files") }}</div>
        <div class="stat-value">{{ data.files }}</div>
        <div class="stat-hint">{{ t("overview.disk", { size: bytes(data.bytes.files) }) }}</div>
      </div>
      <div class="stat">
        <div class="stat-label">{{ t("overview.sessions") }}</div>
        <div class="stat-value">{{ data.sessions }}</div>
        <div class="stat-hint">
          {{ data.atRest ? t("overview.atRest.on") : t("overview.atRest.off") }}
        </div>
      </div>
    </div>

    <div class="card" style="margin-top: 16px">
      <div class="toolbar">
        <p class="card-title" style="margin: 0">{{ t("overview.range", { days: days }) }}</p>
        <div class="spacer" />
        <el-radio-group :model-value="days" size="small" @change="changeRange">
          <el-radio-button :value="7">{{ t("overview.days", { days: 7 }) }}</el-radio-button>
          <el-radio-button :value="30">{{ t("overview.days", { days: 30 }) }}</el-radio-button>
          <el-radio-button :value="90">{{ t("overview.days", { days: 90 }) }}</el-radio-button>
        </el-radio-group>
        <el-button size="small" @click="load">{{ t("overview.refresh") }}</el-button>
      </div>
      <div ref="chartEl" class="chart" />
    </div>

    <div class="card">
      <p class="card-title">{{ t("overview.storage") }}</p>
      <el-descriptions v-if="data" :column="2" size="small" border>
        <el-descriptions-item :label="t('overview.storage.elements')">
          {{ bytes(data.bytes.elements) }}
        </el-descriptions-item>
        <el-descriptions-item :label="t('overview.storage.snapshots')">
          {{ bytes(data.bytes.snapshots) }}
        </el-descriptions-item>
        <el-descriptions-item :label="t('overview.storage.files')">
          {{ bytes(data.bytes.files) }}
        </el-descriptions-item>
        <el-descriptions-item :label="t('overview.storage.database')">
          {{ bytes(data.bytes.database) }}
        </el-descriptions-item>
        <el-descriptions-item :label="t('overview.storage.dataDir')" :span="2">
          <span class="mono">{{ data.dataDir }}</span>
        </el-descriptions-item>
        <el-descriptions-item :label="t('overview.storage.maxRevs')">{{ data.maxRevs }}</el-descriptions-item>
        <el-descriptions-item :label="t('overview.storage.appUrl')">
          <span class="mono">{{ data.appUrl || t("common.appUrlMissing") }}</span>
        </el-descriptions-item>
      </el-descriptions>
    </div>

    <div class="card">
      <p class="card-title">{{ t("overview.recent") }}</p>
      <el-table v-if="data" :data="data.recentDocs" size="small" :empty-text="t('overview.recent.empty')">
        <el-table-column prop="name" :label="t('overview.col.name')" min-width="180" show-overflow-tooltip />
        <el-table-column prop="owner" :label="t('overview.col.owner')" min-width="180" />
        <el-table-column :label="t('overview.col.updatedAt')" width="180">
          <template #default="{ row }">{{ formatTime(row.updatedAt) }}</template>
        </el-table-column>
      </el-table>
    </div>
  </div>
</template>
