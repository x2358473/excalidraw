import { DefaultSidebar, Sidebar } from "@excalidraw/excalidraw";
import {
  messageCircleIcon,
  presentationIcon,
} from "@excalidraw/excalidraw/components/icons";
import { useI18n } from "@excalidraw/excalidraw/i18n";

import { syncString } from "../data/sync/strings";

import "./AppSidebar.scss";

export const AppSidebar = () => {
  const { langCode } = useI18n();

  return (
    <DefaultSidebar>
      <DefaultSidebar.TabTriggers>
        <Sidebar.TabTrigger tab="comments">
          {messageCircleIcon}
        </Sidebar.TabTrigger>
        <Sidebar.TabTrigger tab="presentation">
          {presentationIcon}
        </Sidebar.TabTrigger>
      </DefaultSidebar.TabTriggers>
      <Sidebar.Tab tab="comments">
        <div className="app-sidebar-empty">
          {syncString(langCode, "sidebarCommentsEmpty")}
        </div>
      </Sidebar.Tab>
      <Sidebar.Tab tab="presentation" className="px-3">
        <div className="app-sidebar-empty">
          {syncString(langCode, "sidebarPresentationEmpty")}
        </div>
      </Sidebar.Tab>
    </DefaultSidebar>
  );
};
