import { createApp } from "vue";

import App from "./App.vue";
import "./styles.css";

// Element Plus components (and the ElMessage/ElMessageBox APIs) are resolved on
// demand by unplugin-vue-components / unplugin-auto-import — see vite.config.mjs.
createApp(App).mount("#app");
